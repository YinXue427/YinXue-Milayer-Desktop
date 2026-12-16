//! 10 段参量均衡 + 预增益 + 软限幅。
//! 曲线频率、Q 值与前端 WebAudio 版保持一致（31.5Hz ~ 16kHz，Q=1.0）。

use serde::{Deserialize, Serialize};

pub const EQ_FREQS: [f32; 10] = [
    31.5, 63.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];

#[derive(Clone, Serialize, Deserialize)]
pub struct EqConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub bands: Vec<f32>,
    #[serde(default)]
    pub preamp: f32,
    #[serde(default = "default_true")]
    pub limiter: bool,
}

fn default_true() -> bool { true }

impl Default for EqConfig {
    fn default() -> Self {
        Self { enabled: false, bands: vec![0.0; 10], preamp: 0.0, limiter: true }
    }
}

#[derive(Clone, Copy, Default)]
struct Biquad {
    b0: f32, b1: f32, b2: f32, a1: f32, a2: f32,
    z1: f32, z2: f32,
}

impl Biquad {
    fn peaking(freq: f32, gain_db: f32, q: f32, sample_rate: f32) -> Self {
        let a = 10f32.powf(gain_db / 40.0);
        let w0 = 2.0 * std::f32::consts::PI * freq / sample_rate.max(1.0);
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q);
        let a0 = 1.0 + alpha / a;
        Self {
            b0: (1.0 + alpha * a) / a0,
            b1: (-2.0 * cos_w0) / a0,
            b2: (1.0 - alpha * a) / a0,
            a1: (-2.0 * cos_w0) / a0,
            a2: (1.0 - alpha / a) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        // Transposed Direct Form II
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

pub struct EqChain {
    enabled: bool,
    sample_rate: f32,
    left: Vec<Biquad>,
    right: Vec<Biquad>,
    preamp_gain: f32,
    limiter: bool,
    // 限幅器状态
    env_gain: f32,
    attack: f32,
    release: f32,
    threshold: f32,
    ratio: f32,
}

impl EqChain {
    pub fn new(cfg: &EqConfig, sample_rate: u32) -> Self {
        let sr = sample_rate.max(8000) as f32;
        let mut chain = Self {
            enabled: cfg.enabled,
            sample_rate: sr,
            left: Vec::new(),
            right: Vec::new(),
            preamp_gain: 10f32.powf(cfg.preamp.clamp(-24.0, 24.0) / 20.0),
            limiter: cfg.limiter,
            env_gain: 1.0,
            attack: (-1.0 / (0.004 * sr)).exp(),
            release: (-1.0 / (0.28 * sr)).exp(),
            threshold: 10f32.powf(-6.0 / 20.0),
            ratio: 12.0,
        };
        let bands = Self::normalize_bands(&cfg.bands);
        chain.left = (0..EQ_FREQS.len())
            .map(|i| Biquad::peaking(EQ_FREQS[i], bands[i], 1.0, sr))
            .collect();
        chain.right = chain.left.clone();
        chain
    }

    fn normalize_bands(bands: &[f32]) -> [f32; 10] {
        let mut out = [0.0f32; 10];
        for i in 0..10 {
            out[i] = bands.get(i).copied().unwrap_or(0.0).clamp(-15.0, 15.0);
        }
        out
    }

    pub fn update(&mut self, cfg: &EqConfig) {
        *self = Self::new(cfg, self.sample_rate as u32);
    }

    #[inline]
    pub fn process(&mut self, mut left: f32, mut right: f32) -> (f32, f32) {
        if self.enabled {
            for f in self.left.iter_mut() { left = f.process(left); }
            for f in self.right.iter_mut() { right = f.process(right); }
            left *= self.preamp_gain;
            right *= self.preamp_gain;
        }
        if self.enabled && self.limiter {
            let peak = left.abs().max(right.abs());
            let desired = if peak > self.threshold {
                (self.threshold + (peak - self.threshold) / self.ratio) / peak
            } else {
                1.0
            };
            let coef = if desired < self.env_gain { self.attack } else { self.release };
            self.env_gain = desired + coef * (self.env_gain - desired);
            left *= self.env_gain;
            right *= self.env_gain;
        }
        (left.clamp(-1.0, 1.0), right.clamp(-1.0, 1.0))
    }
}
