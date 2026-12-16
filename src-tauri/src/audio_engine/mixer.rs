//! 输出混音器：运行在音频输出回调线程内，负责无缝切歌、等功率交叉淡化、音量与 EQ。
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use super::deck::Deck;
use super::eq::{EqChain, EqConfig};
use super::EngineStatus;

pub enum AudioCmd {
    Load { path: PathBuf, index: i32, start_at: f64, playing: bool, duration_hint: f64 },
    PreloadNext { path: PathBuf, index: i32, duration_hint: f64, loop_current: bool },
    ClearNext,
    SetCurrentIndex(i32),
    Play,
    Pause,
    Seek(f64),
    Stop,
    SetVolume(f64),
    SetCrossfade(f64),
    SetEq(EqConfig),
}

struct Preloaded {
    deck: Deck,
    index: i32,
}

pub struct Mixer {
    out_rate: u32,
    status: Arc<Mutex<EngineStatus>>,
    active: Option<Deck>,
    incoming: Option<Deck>,
    preloaded: Option<Preloaded>,
    incoming_index: i32,
    next_index: i32,
    cross_total: f64,
    cross_pos: f64,
    pub crossfade_sec: f64,
    pub volume: f64,
    eq: EqChain,
    pub playing: bool,
    pub ended: bool,
    current_index: i32,
    repeat_one: bool,
    last_publish: Instant,
}

impl Mixer {
    pub fn new(out_rate: u32, status: Arc<Mutex<EngineStatus>>) -> Self {
        let initial = status.lock().map(|s| (s.volume, s.crossfade)).unwrap_or((0.8, 0.0));
        Self {
            out_rate: out_rate.max(8_000),
            status,
            active: None,
            incoming: None,
            preloaded: None,
            incoming_index: -1,
            next_index: -1,
            cross_total: 0.0,
            cross_pos: 0.0,
            crossfade_sec: initial.1.max(0.0),
            volume: initial.0.clamp(0.0, 1.0),
            eq: EqChain::new(&EqConfig::default(), out_rate),
            playing: false,
            ended: false,
            current_index: -1,
            repeat_one: false,
            last_publish: Instant::now() - Duration::from_secs(1),
        }
    }

    pub fn handle_cmd(&mut self, cmd: AudioCmd) {
        match cmd {
            AudioCmd::Load { path, index, start_at, playing, duration_hint } => {
                match Deck::open(&path, duration_hint) {
                    Ok(mut deck) => {
                        deck.prime(self.out_rate);
                        if start_at > 0.0 {
                            let _ = deck.seek(start_at, self.out_rate);
                        }
                        self.active = Some(deck);
                        self.incoming = None;
                        self.preloaded = None;
                        self.current_index = index;
                        self.next_index = -1;
                        self.incoming_index = -1;
                        self.cross_total = 0.0;
                        self.cross_pos = 0.0;
                        self.repeat_one = false;
                        self.ended = false;
                        self.playing = playing;
                        if let Ok(mut st) = self.status.lock() {
                            st.ready = true;
                            st.error.clear();
                            st.position = start_at.max(0.0);
                            if let Some(d) = &self.active {
                                st.duration = d.duration;
                            }
                            st.current = index;
                        }
                    }
                    Err(e) => {
                        if let Ok(mut st) = self.status.lock() {
                            st.error = e;
                            st.playing = false;
                            st.ready = false;
                        }
                    }
                }
            }
            AudioCmd::PreloadNext { path, index, duration_hint, loop_current } => {
                if loop_current {
                    self.repeat_one = true;
                    self.preloaded = None;
                    self.next_index = index;
                } else {
                    match Deck::open(&path, duration_hint) {
                        Ok(mut deck) => {
                            deck.prime(self.out_rate);
                            self.preloaded = Some(Preloaded { deck, index });
                            self.repeat_one = false;
                            self.next_index = index;
                        }
                        Err(_) => {
                            self.preloaded = None;
                            self.next_index = -1;
                        }
                    }
                }
            }
            AudioCmd::ClearNext => {
                self.preloaded = None;
                self.repeat_one = false;
                self.next_index = -1;
            }
            AudioCmd::SetCurrentIndex(idx) => {
                if self.active.is_some() {
                    self.current_index = idx;
                }
            }
            AudioCmd::Play => {
                if self.active.is_some() {
                    if self.ended {
                        if let Some(a) = self.active.as_mut() {
                            let _ = a.seek(0.0, self.out_rate);
                        }
                        self.ended = false;
                    }
                    self.playing = true;
                } else {
                    self.playing = true;
                    self.ended = false;
                }
            }
            AudioCmd::Pause => self.playing = false,
            AudioCmd::Seek(secs) => {
                if let Some(a) = self.active.as_mut() {
                    if a.seek(secs, self.out_rate).is_ok() {
                        self.ended = false;
                        if let Ok(mut st) = self.status.lock() {
                            st.position = secs.max(0.0);
                        }
                    }
                }
            }
            AudioCmd::Stop => {
                self.active = None;
                self.incoming = None;
                self.preloaded = None;
                self.playing = false;
                self.ended = false;
                self.current_index = -1;
                self.next_index = -1;
                self.incoming_index = -1;
                self.repeat_one = false;
                self.cross_pos = 0.0;
                self.cross_total = 0.0;
                if let Ok(mut st) = self.status.lock() {
                    st.ready = false;
                    st.playing = false;
                    st.buffering = false;
                    st.position = 0.0;
                    st.current = -1;
                    st.next = -1;
                    st.ended = false;
                }
            }
            AudioCmd::SetVolume(v) => self.volume = v.clamp(0.0, 1.0),
            AudioCmd::SetCrossfade(sec) => self.crossfade_sec = sec.clamp(0.0, 30.0),
            AudioCmd::SetEq(cfg) => {
                let sr = self.out_rate;
                self.eq = EqChain::new(&cfg, sr);
            }
        }
        self.publish(true);
    }

    fn finish_crossfade(&mut self) {
        if let Some(mut inc) = self.incoming.take() {
            inc.prime(self.out_rate);
            self.active = Some(inc);
            self.current_index = self.incoming_index;
            self.incoming_index = -1;
        }
        self.cross_pos = 0.0;
        self.cross_total = 0.0;
        self.publish(true);
    }

    fn start_crossfade_if_needed(&mut self) {
        if self.incoming.is_some() || self.repeat_one || self.crossfade_sec <= 0.001 {
            return;
        }
        if self.preloaded.is_none() {
            return;
        }
        let remaining = match &self.active {
            Some(a) if !a.ended => a.duration - a.position,
            _ => return,
        };
        if remaining <= 0.0 || remaining > self.crossfade_sec {
            return;
        }
        let mut p = self.preloaded.take().unwrap();
        p.deck.prime(self.out_rate);
        self.incoming = Some(p.deck);
        self.incoming_index = p.index;
        self.cross_total = remaining.clamp(0.02, self.crossfade_sec.max(0.02));
        self.cross_pos = 0.0;
    }

    fn swap_to_preloaded(&mut self) {
        if let Some(mut p) = self.preloaded.take() {
            p.deck.prime(self.out_rate);
            self.active = Some(p.deck);
            self.current_index = p.index;
            self.next_index = -1;
            self.incoming = None;
            self.ended = false;
            self.cross_pos = 0.0;
            self.cross_total = 0.0;
            self.publish(true);
        }
    }

    /// 输出一帧经过混合、音量与 EQ 的立体声。
    pub fn next_frame(&mut self) -> [f32; 2] {
        if !self.playing {
            return [0.0, 0.0];
        }
        if self.active.is_none() {
            self.playing = false;
            self.ended = true;
            return [0.0, 0.0];
        }

        // 结束 / 自动切歌处理
        let active_ended = self.active.as_ref().map(|a| a.ended).unwrap_or(true);
        if active_ended {
            if self.incoming.is_some() {
                // 交叉淡化进行中：即使当前曲结束也继续按计时推进入场曲，避免音量跳变
            } else if self.repeat_one {
                if let Some(a) = self.active.as_mut() {
                    if a.seek(0.0, self.out_rate).is_err() {
                        a.ended = false;
                    }
                }
            } else if self.preloaded.is_some() {
                self.swap_to_preloaded();
            } else {
                self.ended = true;
                self.playing = false;
                self.publish(true);
                return [0.0, 0.0];
            }
        }

        self.start_crossfade_if_needed();

        let raw = if self.incoming.is_some() {
            let (a, b) = {
                let active = self.active.as_mut();
                let incoming = self.incoming.as_mut();
                let a = active.and_then(|d| d.next_frame(self.out_rate));
                let b = incoming.and_then(|d| d.next_frame(self.out_rate));
                (a, b)
            };
            let p = (self.cross_pos / self.cross_total.max(0.001)).clamp(0.0, 1.0) as f32;
            let angle = p * std::f32::consts::FRAC_PI_2;
            let ga = angle.cos();
            let gb = angle.sin();
            let sa = a.unwrap_or([0.0, 0.0]);
            let sb = b.unwrap_or([0.0, 0.0]);
            self.cross_pos += 1.0 / self.out_rate as f64;
            if self.incoming.as_ref().map(|d| d.ended).unwrap_or(true)
                || self.cross_pos >= self.cross_total
            {
                self.finish_crossfade();
            }
            [sa[0] * ga + sb[0] * gb, sa[1] * ga + sb[1] * gb]
        } else {
            match self.active.as_mut().and_then(|d| d.next_frame(self.out_rate)) {
                Some(s) => s,
                None => {
                    // 当前曲目播放完毕，交给下一帧的自动切歌分支处理
                    return self.next_frame();
                }
            }
        };

        let v = self.volume as f32;
        let (l, r) = self.eq.process(raw[0] * v, raw[1] * v);
        self.publish(false);
        [l, r]
    }

    /// 解析缓冲输出的剩余帧（静音态）并写入设备缓冲。
    pub fn fill_output(&mut self, data: &mut [f32], channels: usize, rx: &std::sync::mpsc::Receiver<AudioCmd>) {
        while let Ok(cmd) = rx.try_recv() {
            self.handle_cmd(cmd);
        }
        let ch = channels.max(1);
        if ch == 2 {
            for frame in data.chunks_mut(2) {
                let [l, r] = self.next_frame();
                frame[0] = l;
                frame[1] = r;
            }
        } else {
            for frame in data.chunks_mut(ch) {
                let [l, r] = self.next_frame();
                if ch == 1 {
                    frame[0] = (l + r) * 0.5;
                } else {
                    frame[0] = l;
                    frame[1] = r;
                    for v in frame.iter_mut().skip(2) {
                        *v = 0.0;
                    }
                }
            }
        }
        self.publish(false);
    }

    pub fn publish(&mut self, force: bool) {
        let now = Instant::now();
        if !force && now.duration_since(self.last_publish) < Duration::from_millis(35) {
            return;
        }
        self.last_publish = now;
        if let Ok(mut st) = self.status.lock() {
            st.playing = self.playing && self.active.is_some() && !self.ended;
            st.ended = self.ended;
            st.current = self.current_index;
            st.next = self.next_index;
            st.volume = self.volume;
            st.crossfade = self.crossfade_sec;
            if let Some(a) = &self.active {
                st.ready = true;
                st.position = a.position;
                st.duration = a.duration;
                st.buffering = false;
            } else if !st.buffering {
                st.position = 0.0;
            }
        }
    }
}
