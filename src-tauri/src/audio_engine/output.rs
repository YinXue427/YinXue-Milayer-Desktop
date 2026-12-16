//! 原生音频输出：Windows 使用 WASAPI（通过 cpal 默认输出设备）。
//! 输出回调线程内独占 Mixer，命令经 mpsc 通道进入，不持有互斥锁做解码。

use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex};

use super::mixer::AudioCmd;
#[cfg(windows)]
use super::mixer::Mixer;
use super::EngineStatus;

#[cfg(windows)]
pub fn spawn_output(
    status: Arc<Mutex<EngineStatus>>,
    rx: Receiver<AudioCmd>,
) -> Result<(), String> {
    std::thread::Builder::new()
        .name("milayer-audio-out".into())
        .spawn(move || {
            if let Err(e) = run_windows(status.clone(), rx) {
                if let Ok(mut st) = status.lock() {
                    st.error = e;
                    st.playing = false;
                    st.ready = false;
                }
            }
        })
        .map_err(|e| format!("启动音频线程失败: {e}"))?;
    Ok(())
}

#[cfg(not(windows))]
pub fn spawn_output(
    status: Arc<Mutex<EngineStatus>>,
    _rx: Receiver<AudioCmd>,
) -> Result<(), String> {
    if let Ok(mut st) = status.lock() {
        st.error = "当前平台未启用原生音频输出".into();
    }
    Err("当前平台未启用原生音频输出".into())
}

#[cfg(windows)]
fn run_windows(
    status: Arc<Mutex<EngineStatus>>,
    rx: Receiver<AudioCmd>,
) -> Result<(), String> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    use cpal::SampleFormat;

    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or_else(|| "没有可用的音频输出设备".to_string())?;
    let supported = device
        .default_output_config()
        .map_err(|e| format!("读取默认输出设备配置失败: {e}"))?;
    let sample_format = supported.sample_format();
    let config: cpal::StreamConfig = supported.into();
    let out_rate = config.sample_rate.0;
    let channels = config.channels as usize;
    if let Ok(mut st) = status.lock() {
        st.sample_rate = out_rate;
        st.channels = channels as u16;
    }
    let mixer = Mixer::new(out_rate, status.clone());
    let stream = match sample_format {
        SampleFormat::F32 => build_stream::<f32>(&device, &config, mixer, rx, status.clone())?,
        SampleFormat::I16 => build_stream::<i16>(&device, &config, mixer, rx, status.clone())?,
        SampleFormat::U16 => build_stream::<u16>(&device, &config, mixer, rx, status.clone())?,
        SampleFormat::I32 => build_stream::<i32>(&device, &config, mixer, rx, status.clone())?,
        SampleFormat::F64 => build_stream::<f64>(&device, &config, mixer, rx, status.clone())?,
        other => return Err(format!("暂不支持的输出采样格式: {other:?}")),
    };
    stream.play().map_err(|e| format!("启动音频输出失败: {e}"))?;
    loop {
        std::thread::sleep(std::time::Duration::from_secs(3600));
    }
}

#[cfg(windows)]
fn build_stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mut mixer: Mixer,
    rx: Receiver<AudioCmd>,
    status: Arc<Mutex<EngineStatus>>,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample + cpal::FromSample<f32>,
{
    use cpal::traits::DeviceTrait;

    let channels = config.channels as usize;
    let mut scratch: Vec<f32> = Vec::new();
    let err_status = status;
    device
        .build_output_stream(
            config,
            move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
                if scratch.len() != data.len() {
                    scratch.resize(data.len(), 0.0);
                }
                mixer.fill_output(&mut scratch, channels, &rx);
                for (dst, src) in data.iter_mut().zip(scratch.iter()) {
                    *dst = T::from_sample(*src);
                }
            },
            move |err| {
                if let Ok(mut st) = err_status.lock() {
                    st.error = format!("音频输出错误: {err}");
                    st.playing = false;
                }
            },
            None,
        )
        .map_err(|e| format!("创建音频输出流失败: {e}"))
}
