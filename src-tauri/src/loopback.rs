//! Captura do que está tocando no Windows (WASAPI loopback, via cpal).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Arc;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

const CHUNK: usize = 1024;

/// Liga a captura numa thread própria (o stream do cpal não pode mudar de thread).
/// `make` recebe a taxa de amostragem e devolve quem consome os blocos mono.
/// Para desligar, marque a flag devolvida.
///
/// ponytail: segue o dispositivo de saída escolhido ao ligar; se o usuário trocar de
/// saída, só volta quando a captura reiniciar.
pub fn start<F, C>(make: F) -> Result<Arc<AtomicBool>, String>
where
    F: FnOnce(f32) -> C + Send + 'static,
    C: FnMut(&[f32]) -> bool,
{
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let (ready_tx, ready_rx) = mpsc::channel();

    std::thread::spawn(move || {
        let (tx, rx) = mpsc::channel::<Vec<f32>>();
        let (stream, rate) = match open(tx) {
            Ok(opened) => opened,
            Err(e) => {
                let _ = ready_tx.send(Err(e));
                return;
            }
        };
        let _ = ready_tx.send(Ok(()));

        let mut consume = make(rate);
        let mut pending: Vec<f32> = Vec::new();
        while !flag.load(Ordering::Relaxed) {
            match rx.recv_timeout(Duration::from_millis(50)) {
                Ok(samples) => pending.extend(samples),
                // Sem som o loopback não entrega nada: manda silêncio para as barras caírem.
                Err(RecvTimeoutError::Timeout) => pending.resize(CHUNK, 0.0),
                Err(RecvTimeoutError::Disconnected) => break,
            }
            while pending.len() >= CHUNK {
                if !consume(&pending[..CHUNK]) {
                    return;
                }
                pending.drain(..CHUNK);
            }
        }
        drop(stream);
    });

    ready_rx
        .recv()
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Não consegui capturar o áudio do sistema: {e}"))?;
    Ok(stop)
}

/// Abrir um stream de *entrada* num dispositivo de *saída* liga o loopback do WASAPI.
fn open(tx: mpsc::Sender<Vec<f32>>) -> Result<(cpal::Stream, f32), String> {
    let device = cpal::default_host()
        .default_output_device()
        .ok_or("nenhum dispositivo de saída")?;
    let supported = device.default_output_config().map_err(|e| e.to_string())?;
    let config = supported.config();
    let channels = config.channels as usize;

    // O formato de mixagem do Windows em modo compartilhado é float 32.
    let stream = device
        .build_input_stream(
            &config,
            move |data: &[f32], _: &cpal::InputCallbackInfo| {
                let mono = data
                    .chunks_exact(channels)
                    .map(|frame| frame.iter().sum::<f32>() / channels as f32)
                    .collect();
                let _ = tx.send(mono);
            },
            |_| {},
            None,
        )
        .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;

    Ok((stream, config.sample_rate.0 as f32))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Precisa de placa de som e de algo tocando: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn captura_o_que_esta_tocando() {
        let (tx, rx) = mpsc::channel();
        let stop = start(move |_| {
            move |chunk: &[f32]| tx.send(chunk.iter().fold(0.0f32, |m, s| m.max(s.abs()))).is_ok()
        })
        .unwrap();
        std::thread::sleep(Duration::from_secs(4));
        stop.store(true, Ordering::Relaxed);
        let peak = rx.try_iter().fold(0.0f32, f32::max);
        println!("pico capturado: {peak}");
        assert!(peak > 0.01, "nada capturado");
    }
}
