//! 单曲解码 Deck：Symphonia 解码 -> f32 立体声 -> Hermite 三次插值重采样到输出采样率。
//! 支持 MP3 / AAC / M4A(MP4) / FLAC / OGG Vorbis / WAV / ALAC / PCM。

use std::collections::VecDeque;
use std::fs::File;
use std::path::{Path, PathBuf};

use symphonia::core::audio::{SampleBuffer, SignalSpec};
use symphonia::core::codecs::{Decoder, DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::Time;

pub struct Deck {
    pub path: PathBuf,
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    sample_buf: Option<SampleBuffer<f32>>,
    buf_capacity_frames: u64,
    channels: usize,
    src_rate: u32,
    ratio: f64,
    queue: VecDeque<[f32; 2]>,
    prev_frame: Option<[f32; 2]>,
    resample_pos: f64,
    pub position: f64,
    pub duration: f64,
    pub eof: bool,
    pub ended: bool,
}

impl Deck {
    pub fn open(path: &Path, duration_hint: f64) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("打开音频文件失败: {e}"))?;
        let mss = MediaSourceStream::new(Box::new(file), Default::default());
        let mut hint = Hint::new();
        if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
            hint.with_extension(ext);
        }
        let fmt_opts = FormatOptions { enable_gapless: true, ..Default::default() };
        let meta_opts = MetadataOptions::default();
        let probed = symphonia::default::get_probe()
            .format(&hint, mss, &fmt_opts, &meta_opts)
            .map_err(|e| format!("无法识别音频格式: {e}"))?;
        let format = probed.format;
        let track = format
            .default_track()
            .or_else(|| format.tracks().iter().find(|t| t.codec_params.codec != CODEC_TYPE_NULL))
            .ok_or_else(|| "没有可解码的音轨".to_string())?
            .clone();
        let track_id = track.id;
        let params = track.codec_params.clone();
        let decoder = symphonia::default::get_codecs()
            .make(&params, &DecoderOptions::default())
            .map_err(|e| format!("初始化解码器失败: {e}"))?;
        let src_rate = params.sample_rate.unwrap_or(44_100).max(8_000);
        let channels = params
            .channels
            .map(|c| c.count())
            .unwrap_or(2)
            .clamp(1, 8);
        let mut duration = 0.0;
        if let Some(n) = params.n_frames {
            duration = n as f64 / src_rate as f64;
        }
        if !(duration.is_finite() && duration > 0.0) {
            duration = duration_hint.max(0.0);
        }
        Ok(Self {
            path: path.to_path_buf(),
            format,
            decoder,
            track_id,
            sample_buf: None,
            buf_capacity_frames: 0,
            channels,
            src_rate,
            ratio: src_rate as f64 / 48_000.0,
            queue: VecDeque::with_capacity(4096),
            prev_frame: None,
            resample_pos: 0.0,
            position: 0.0,
            duration,
            eof: false,
            ended: false,
        })
    }

    pub fn sample_rate(&self) -> u32 { self.src_rate }

    /// 预填充少量 PCM，使首帧输出前已有插值所需的采样点。
    pub fn prime(&mut self, out_rate: u32) {
        self.ratio = self.src_rate as f64 / out_rate.max(1) as f64;
        while self.queue.len() < 4 && !self.eof {
            self.decode_packet();
        }
    }

    pub fn seek(&mut self, secs: f64, out_rate: u32) -> Result<(), String> {
        let secs = secs.max(0.0);
        let target = SeekTo::Time {
            time: Time::new(secs.floor() as u64, secs - secs.floor()),
            track_id: Some(self.track_id),
        };
        self.format
            .seek(SeekMode::Accurate, target)
            .map_err(|e| format!("跳转失败: {e}"))?;
        self.decoder.reset();
        self.sample_buf = None;
        self.buf_capacity_frames = 0;
        self.queue.clear();
        self.prev_frame = None;
        self.resample_pos = 0.0;
        self.eof = false;
        self.ended = false;
        self.position = secs;
        self.prime(out_rate);
        Ok(())
    }

    fn decode_packet(&mut self) {
        if self.eof { return; }
        loop {
            let packet = match self.format.next_packet() {
                Ok(p) => p,
                Err(SymError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                    self.eof = true;
                    return;
                }
                Err(_) => {
                    self.eof = true;
                    return;
                }
            };
            if packet.track_id() != self.track_id {
                continue;
            }
            let decoded = match self.decoder.decode(&packet) {
                Ok(d) => d,
                Err(SymError::DecodeError(_)) => continue,
                Err(SymError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                    self.eof = true;
                    return;
                }
                Err(_) => {
                    self.eof = true;
                    return;
                }
            };
            let spec: SignalSpec = *decoded.spec();
            let frames = decoded.frames();
            if frames == 0 { continue; }
            let actual_ch = spec.channels.count().max(1);
            if self.channels != actual_ch {
                self.channels = actual_ch;
            }
            let need_cap = decoded.capacity().max(frames) as u64;
            if self.sample_buf.is_none() || self.buf_capacity_frames < need_cap {
                self.sample_buf = Some(SampleBuffer::<f32>::new(need_cap, spec));
                self.buf_capacity_frames = need_cap;
            }
            let sb = self.sample_buf.as_mut().unwrap();
            sb.copy_interleaved_ref(decoded);
            let samples = sb.samples();
            let ch = self.channels;
            for frame in samples.chunks(ch) {
                if ch == 1 {
                    let v = frame[0];
                    self.queue.push_back([v, v]);
                } else {
                    self.queue.push_back([frame[0], frame[1]]);
                }
            }
            return;
        }
    }

    /// 输出一帧立体声（已重采样到 out_rate）。没有更多数据时返回 None 并标记 ended。
    pub fn next_frame(&mut self, out_rate: u32) -> Option<[f32; 2]> {
        if self.ended { return None; }
        self.ratio = self.src_rate as f64 / out_rate.max(1) as f64;
        while self.queue.len() < 4 && !self.eof {
            self.decode_packet();
        }
        if self.queue.is_empty() {
            self.ended = true;
            return None;
        }
        let len = self.queue.len();
        let pos = self.resample_pos;
        let i = pos.floor() as usize;
        if i >= len {
            if self.eof {
                self.ended = true;
                return None;
            }
            return Some([0.0, 0.0]);
        }
        let t = (pos - i as f64) as f32;
        let p1 = self.queue[i];
        let p0 = if i > 0 { self.queue[i - 1] } else { self.prev_frame.unwrap_or(p1) };
        let p2 = self.queue[(i + 1).min(len - 1)];
        let p3 = self.queue[(i + 2).min(len - 1)];

        let t2 = t * t;
        let t3 = t2 * t;
        let h00 = 2.0 * t3 - 3.0 * t2 + 1.0;
        let h10 = t3 - 2.0 * t2 + t;
        let h01 = -2.0 * t3 + 3.0 * t2;
        let h11 = t3 - t2;
        let out = [
            h00 * p1[0] + h10 * 0.5 * (p2[0] - p0[0]) + h01 * p2[0] + h11 * 0.5 * (p3[0] - p1[0]),
            h00 * p1[1] + h10 * 0.5 * (p2[1] - p0[1]) + h01 * p2[1] + h11 * 0.5 * (p3[1] - p1[1]),
        ];

        self.position += 1.0 / out_rate.max(1) as f64;
        self.resample_pos += self.ratio;
        while self.resample_pos >= 1.0 {
            match self.queue.pop_front() {
                Some(f) => {
                    self.prev_frame = Some(f);
                    self.resample_pos -= 1.0;
                }
                None => {
                    self.resample_pos = 0.0;
                    break;
                }
            }
        }
        if self.queue.is_empty() && self.eof {
            // 最后一帧已输出，下一次调用结束
        }
        Some(out)
    }
}
