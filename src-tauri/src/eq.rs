//! Equalizador de 10 bandas do player interno.
//!
//! Cada banda é um filtro "peaking" de segunda ordem (biquad). As bandas e o
//! pré-amp vão de -12 a +12 dB. O frontend grava os ajustes num mutex global e o
//! áudio lê uma vez por pacote, refazendo os filtros só quando algo mudou.

use std::f64::consts::PI;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use librespot::playback::{
    audio_backend::{Sink, SinkBuilder, SinkResult},
    config::AudioFormat,
    convert::Converter,
    decoder::AudioPacket,
    NUM_CHANNELS, SAMPLE_RATE,
};

/// Frequências centrais (as mesmas do Winamp), em Hz.
pub const BANDS: [f64; 10] = [
    60.0, 170.0, 310.0, 600.0, 1000.0, 3000.0, 6000.0, 12000.0, 14000.0, 16000.0,
];
const RANGE_DB: f64 = 12.0;
const Q: f64 = 1.4;

#[derive(Clone, Copy, Debug)]
pub struct EqSettings {
    pub on: bool,
    pub preamp_db: f64,
    pub bands_db: [f64; 10],
}

impl Default for EqSettings {
    fn default() -> Self {
        Self {
            on: false,
            preamp_db: 0.0,
            bands_db: [0.0; 10],
        }
    }
}

static SETTINGS: Mutex<EqSettings> = Mutex::new(EqSettings {
    on: false,
    preamp_db: 0.0,
    bands_db: [0.0; 10],
});
static VERSION: AtomicU64 = AtomicU64::new(0);
static INNER: OnceLock<SinkBuilder> = OnceLock::new();

#[derive(Clone, Copy, Default)]
struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    /// Filtro "peaking EQ" (cookbook do Robert Bristow-Johnson).
    fn peaking(freq: f64, gain_db: f64) -> Self {
        let a = 10f64.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * freq / SAMPLE_RATE as f64;
        let alpha = w0.sin() / (2.0 * Q);
        let cos = w0.cos();
        let a0 = 1.0 + alpha / a;
        Self {
            b0: (1.0 + alpha * a) / a0,
            b1: (-2.0 * cos) / a0,
            b2: (1.0 - alpha * a) / a0,
            a1: (-2.0 * cos) / a0,
            a2: (1.0 - alpha / a) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    fn run(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

/// Atualiza os ajustes (chamado pela interface).
pub fn set(on: bool, preamp_db: f64, bands: &[f64]) {
    let mut s = EqSettings {
        on,
        preamp_db: preamp_db.clamp(-RANGE_DB, RANGE_DB),
        bands_db: [0.0; 10],
    };
    for (slot, value) in s.bands_db.iter_mut().zip(bands) {
        *slot = value.clamp(-RANGE_DB, RANGE_DB);
    }
    *SETTINGS.lock().unwrap() = s;
    VERSION.fetch_add(1, Ordering::Release);
}

/// Sink que passa o áudio pelo equalizador antes de entregar ao backend real.
struct EqSink {
    inner: Box<dyn Sink>,
    version: u64,
    on: bool,
    preamp: f64,
    // um conjunto de filtros por canal
    filters: Vec<Vec<Biquad>>,
}

impl EqSink {
    fn refresh(&mut self) {
        let version = VERSION.load(Ordering::Acquire);
        if version == self.version {
            return;
        }
        self.version = version;
        let s = *SETTINGS.lock().unwrap();
        self.on = s.on;
        self.preamp = 10f64.powf(s.preamp_db / 20.0);
        self.filters = (0..NUM_CHANNELS as usize)
            .map(|_| {
                BANDS
                    .iter()
                    .zip(s.bands_db)
                    .filter(|(_, gain)| gain.abs() > 0.05)
                    .map(|(freq, gain)| Biquad::peaking(*freq, gain))
                    .collect()
            })
            .collect();
    }
}

impl Sink for EqSink {
    fn start(&mut self) -> SinkResult<()> {
        self.inner.start()
    }

    fn stop(&mut self) -> SinkResult<()> {
        self.inner.stop()
    }

    fn write(&mut self, packet: AudioPacket, converter: &mut Converter) -> SinkResult<()> {
        self.refresh();
        if !self.on {
            return self.inner.write(packet, converter);
        }
        match packet {
            AudioPacket::Samples(mut samples) => {
                let channels = NUM_CHANNELS as usize;
                for (i, sample) in samples.iter_mut().enumerate() {
                    let mut x = *sample * self.preamp;
                    for filter in &mut self.filters[i % channels] {
                        x = filter.run(x);
                    }
                    // sem isso, picos acima de 0 dBFS dão estalo na conversão
                    *sample = x.clamp(-1.0, 1.0);
                }
                self.inner.write(AudioPacket::Samples(samples), converter)
            }
            other => self.inner.write(other, converter),
        }
    }
}

fn build(device: Option<String>, format: AudioFormat) -> Box<dyn Sink> {
    let inner = (INNER.get().expect("backend de áudio não definido"))(device, format);
    Box::new(EqSink {
        inner,
        version: u64::MAX,
        on: false,
        preamp: 1.0,
        filters: Vec::new(),
    })
}

/// Devolve o construtor de sink que passa pelo equalizador.
pub fn wrap(inner: SinkBuilder) -> SinkBuilder {
    let _ = INNER.set(inner);
    build
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Ganho medido (em dB) de um filtro numa senoide da frequência dada.
    fn measured_db(filter: &mut Biquad, freq: f64) -> f64 {
        let n = SAMPLE_RATE as usize;
        let mut peak = 0.0f64;
        for i in 0..n {
            let x = (2.0 * PI * freq * i as f64 / SAMPLE_RATE as f64).sin();
            let y = filter.run(x);
            if i > n / 2 {
                peak = peak.max(y.abs());
            }
        }
        20.0 * peak.log10()
    }

    #[test]
    fn reforco_na_frequencia_central() {
        let mut f = Biquad::peaking(1000.0, 9.0);
        let db = measured_db(&mut f, 1000.0);
        assert!((db - 9.0).abs() < 0.3, "medido {db} dB");
    }

    #[test]
    fn corte_na_frequencia_central() {
        let mut f = Biquad::peaking(170.0, -8.0);
        let db = measured_db(&mut f, 170.0);
        assert!((db + 8.0).abs() < 0.3, "medido {db} dB");
    }

    #[test]
    fn longe_da_banda_quase_nao_muda() {
        let mut f = Biquad::peaking(1000.0, 12.0);
        let db = measured_db(&mut f, 60.0);
        assert!(db.abs() < 1.0, "medido {db} dB");
    }
}
