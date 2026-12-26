// No Windows, não abre console em builds de release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::TcpListener;
#[cfg(not(target_os = "windows"))]
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, State};

mod api;
mod catalog;
mod desktop;
mod eq;
#[cfg(target_os = "windows")]
mod loopback;
mod native;

fn url_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;

    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = &input[i + 1..i + 3];
                match u8::from_str_radix(hex, 16) {
                    Ok(value) => {
                        out.push(value);
                        i += 3;
                    }
                    Err(_) => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            byte => {
                out.push(byte);
                i += 1;
            }
        }
    }

    String::from_utf8_lossy(&out).into_owned()
}

/// Abre uma URL no navegador padrão do sistema.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    open::that(url).map_err(|e| e.to_string())
}

/// Espera o redirect do login do Spotify em http://127.0.0.1:{port}{expected_path}
/// e devolve o `code` do OAuth. O login em si acontece no navegador do usuário.
#[tauri::command]
async fn spotify_callback(
    port: u16,
    expected_state: String,
    expected_path: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let expected_path = expected_path.unwrap_or_else(|| "/callback".to_string());
        let listener = TcpListener::bind(("127.0.0.1", port))
            .map_err(|e| format!("Não consegui abrir a porta {port}: {e}"))?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let deadline = Instant::now() + Duration::from_secs(300);

        loop {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let mut buf = [0u8; 8192];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let request = String::from_utf8_lossy(&buf[..n]).to_string();
                    let path = request
                        .lines()
                        .next()
                        .and_then(|line| line.split_whitespace().nth(1))
                        .unwrap_or("")
                        .to_string();

                    // navegador costuma pedir /favicon.ico; ignora
                    if !path.starts_with(&expected_path) {
                        let _ = stream.write_all(
                            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                        );
                        let _ = stream.flush();
                        continue;
                    }

                    let query = path.split_once('?').map(|(_, q)| q).unwrap_or("");
                    let mut code = None;
                    let mut state = None;
                    let mut error = None;

                    for pair in query.split('&') {
                        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
                        let value = url_decode(value);
                        match key {
                            "code" => code = Some(value),
                            "state" => state = Some(value),
                            "error" => error = Some(value),
                            _ => {}
                        }
                    }

                    let (message, ok) = if let Some(err) = &error {
                        (
                            format!("O Spotify recusou a autorização ({err}). Pode fechar esta aba."),
                            false,
                        )
                    } else if code.is_some() && state.as_deref() == Some(expected_state.as_str())
                    {
                        let message = if expected_path == "/login" {
                            "Reprodução no Sonora autorizada! Pode fechar esta aba e voltar para o Sonora."
                        } else {
                            "Spotify conectado! Pode fechar esta aba e voltar para o Sonora."
                        };
                        (message.to_string(), true)
                    } else {
                        (
                            "Não recebi um código válido do Spotify. Tente novamente pelo app."
                                .to_string(),
                            false,
                        )
                    };

                    let html = format!(
                        "<!doctype html><html lang=\"pt-BR\"><head><meta charset=\"utf-8\"><title>Sonora</title></head>\
                         <body style=\"margin:0;height:100vh;display:grid;place-items:center;background:#0b0a10;color:#f1eefb;font-family:system-ui,sans-serif;text-align:center\">\
                         <div><div style=\"width:48px;height:48px;margin:0 auto 18px;border-radius:14px;background:linear-gradient(135deg,#8b5cf6,#22d3ee)\"></div>\
                         <h2 style=\"margin:0 0 8px\">Sonora</h2><p style=\"margin:0;color:#928da8\">{message}</p></div></body></html>"
                    );
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        html.len(),
                        html
                    );
                    let _ = stream.write_all(response.as_bytes());
                    let _ = stream.flush();

                    if let Some(err) = error {
                        return Err(format!("Spotify recusou: {err}"));
                    }
                    if !ok {
                        return Err("Autorização inválida".to_string());
                    }
                    return Ok(code.unwrap_or_default());
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    if Instant::now() > deadline {
                        return Err("Tempo esgotado aguardando o login no Spotify".to_string());
                    }
                    std::thread::sleep(Duration::from_millis(120));
                }
                Err(e) => return Err(e.to_string()),
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}


/* ---------- espectro de áudio (captura o monitor do sistema) ---------- */

/// O que mantém a captura viva: o processo (Linux) ou a flag de parada (Windows).
#[cfg(not(target_os = "windows"))]
type Capture = Child;
#[cfg(target_os = "windows")]
type Capture = std::sync::Arc<std::sync::atomic::AtomicBool>;

struct SpectrumState {
    child: Mutex<Option<Capture>>,
}

const FFT_N: usize = 4096;
const BANDS: usize = 32;

/// FFT radix-2 iterativa (Cooley-Tukey), sem dependências externas.
fn fft(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();

    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }

    let mut len = 2usize;
    while len <= n {
        let ang = -2.0 * std::f32::consts::PI / len as f32;
        let (wlen_im, wlen_re) = ang.sin_cos();

        let mut i = 0usize;
        while i < n {
            let mut cur_re = 1.0f32;
            let mut cur_im = 0.0f32;
            for k in 0..len / 2 {
                let u_re = re[i + k];
                let u_im = im[i + k];
                let v_re =
                    re[i + k + len / 2] * cur_re - im[i + k + len / 2] * cur_im;
                let v_im =
                    re[i + k + len / 2] * cur_im + im[i + k + len / 2] * cur_re;
                re[i + k] = u_re + v_re;
                im[i + k] = u_im + v_im;
                re[i + k + len / 2] = u_re - v_re;
                im[i + k + len / 2] = u_im - v_im;

                let next_re = cur_re * wlen_re - cur_im * wlen_im;
                cur_im = cur_re * wlen_im + cur_im * wlen_re;
                cur_re = next_re;
            }
            i += len;
        }
        len <<= 1;
    }
}

/// 32 bandas logarítmicas (35 Hz a 16 kHz) com decaimento suave.
fn compute_bands(
    samples: &[f32],
    prev: &mut [f32],
    re: &mut [f32],
    im: &mut [f32],
    sample_rate: f32,
) -> Vec<f32> {
    let n = FFT_N;
    for i in 0..n {
        let w = 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / (n - 1) as f32).cos();
        re[i] = samples[i] * w;
        im[i] = 0.0;
    }
    fft(re, im);

    let mut out = vec![0.0f32; BANDS];
    let min_f = 35.0f32;
    let max_f = 16000.0f32;
    let ratio = max_f / min_f;

    for b in 0..BANDS {
        let f0 = min_f * ratio.powf(b as f32 / BANDS as f32);
        let f1 = min_f * ratio.powf((b + 1) as f32 / BANDS as f32);

        let df = sample_rate / n as f32;
        let bin_mag = |k: usize| -> f32 { (re[k] * re[k] + im[k] * im[k]).sqrt() };
        let interp = |freq: f32| -> f32 {
            let x = (freq / df).clamp(1.0, (n / 2 - 1) as f32);
            let i0 = x.floor() as usize;
            let frac = x - i0 as f32;
            bin_mag(i0) + (bin_mag(i0 + 1) - bin_mag(i0)) * frac
        };

        let k_start = ((f0 / df).ceil() as usize).max(1);
        let k_end = ((f1 / df).floor() as usize).min(n / 2 - 1);

        // bandas graves mais estreitas que um bin: interpola no centro da banda
        let peak = if k_start <= k_end {
            let mut max = 0.0f32;
            for k in k_start..=k_end {
                let mag = bin_mag(k);
                if mag > max {
                    max = mag;
                }
            }
            max
        } else {
            interp((f0 * f1).sqrt())
        };

        // janela de Hann: seno de amplitude A gera pico ~ A * N / 4
        let mag = peak / (n as f32 * 0.25);
        let db = 20.0 * (mag + 1e-6).log10();
        let mut v = ((db + 62.0) / 57.0).clamp(0.0, 1.0);
        let tilt = 1.0 + 0.35 * (b as f32 / BANDS as f32);
        v = (v * tilt).min(1.0);

        let decayed = prev[b] * 0.82;
        let smoothed = if v > decayed {
            decayed * 0.4 + v * 0.6
        } else {
            decayed
        };
        prev[b] = smoothed;
        out[b] = smoothed;
    }

    out
}

/// Devolve a função que recebe blocos de 1024 amostras mono e emite as bandas.
/// Retorna `false` quando o app não recebe mais eventos.
fn analyzer(app: AppHandle, sample_rate: f32) -> impl FnMut(&[f32]) -> bool {
    let mut window = vec![0.0f32; FFT_N];
    let mut prev = vec![0.0f32; BANDS];
    let mut re = vec![0.0f32; FFT_N];
    let mut im = vec![0.0f32; FFT_N];

    move |chunk: &[f32]| {
        // desliza a janela: descarta as mais antigas e anexa as novas
        window.copy_within(chunk.len().., 0);
        window[FFT_N - chunk.len()..].copy_from_slice(chunk);

        let bands = compute_bands(&window, &mut prev, &mut re, &mut im, sample_rate);
        app.emit("spectrum", bands).is_ok()
    }
}

#[cfg(not(target_os = "windows"))]
fn read_pcm_spectrum(mut reader: ChildStdout, app: AppHandle) {
    let mut buf = [0u8; 2048];
    let mut chunk = [0.0f32; 1024];
    let mut analyze = analyzer(app, 44100.0);

    while reader.read_exact(&mut buf).is_ok() {
        for (sample, bytes) in chunk.iter_mut().zip(buf.chunks_exact(2)) {
            *sample = i16::from_le_bytes([bytes[0], bytes[1]]) as f32 / 32768.0;
        }
        if !analyze(&chunk) {
            break;
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn spawn_capture() -> Result<(Child, ChildStdout), String> {
    let attempts: [(&str, Vec<&str>); 2] = [
        (
            "pw-cat",
            vec![
                // Sem isso o pw-cat grava a entrada padrão (microfone), não o que toca.
                "-r",
                "-P",
                "stream.capture.sink=true",
                "--format=s16",
                "--rate=44100",
                "--channels=1",
                "-",
            ],
        ),
        (
            "parec",
            vec![
                "--device=@DEFAULT_MONITOR@",
                "--format=s16le",
                "--rate=44100",
                "--channels=1",
                "--raw",
            ],
        ),
    ];

    for (program, args) in attempts {
        if let Ok(mut child) = Command::new(program)
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
        {
            if let Some(stdout) = child.stdout.take() {
                return Ok((child, stdout));
            }
            let _ = child.kill();
        }
    }

    Err(
        "Não consegui capturar o áudio do sistema. O visualizador precisa de PipeWire (pw-cat) ou PulseAudio (parec)."
            .to_string(),
    )
}

#[cfg(not(target_os = "windows"))]
fn stop_capture(state: &State<SpectrumState>) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[cfg(not(target_os = "windows"))]
#[tauri::command]
fn start_spectrum(app: AppHandle, state: State<SpectrumState>) -> Result<(), String> {
    stop_capture(&state);
    match spawn_capture() {
        Ok((child, stdout)) => {
            *state.child.lock().unwrap() = Some(child);
            std::thread::spawn(move || read_pcm_spectrum(stdout, app));
            Ok(())
        }
        Err(message) => {
            let _ = app.emit("spectrum-status", message.clone());
            Err(message)
        }
    }
}

#[cfg(target_os = "windows")]
fn stop_capture(state: &State<SpectrumState>) {
    if let Ok(mut guard) = state.child.lock() {
        if let Some(stop) = guard.take() {
            stop.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }
}

#[cfg(target_os = "windows")]
#[tauri::command]
fn start_spectrum(app: AppHandle, state: State<SpectrumState>) -> Result<(), String> {
    stop_capture(&state);
    let events = app.clone();
    match loopback::start(move |rate| analyzer(events, rate)) {
        Ok(stop) => {
            *state.child.lock().unwrap() = Some(stop);
            Ok(())
        }
        Err(message) => {
            let _ = app.emit("spectrum-status", message.clone());
            Err(message)
        }
    }
}

#[tauri::command]
fn stop_spectrum(state: State<SpectrumState>) {
    stop_capture(&state);
}

fn main() {
    // WebKitGTK 2.4x tem problemas com o renderizador DMABUF em várias GPUs/drivers
    // (janela preta ou "Error 71 (Protocol error) dispatching to Wayland display").
    // Desligá-lo é o workaround recomendado. Dá para reativar com
    // WEBKIT_DISABLE_DMABUF_RENDERER=0 no ambiente.
    // Com NVIDIA, a janela transparente fica sem conteúdo quando o DMABUF está desligado.
    // Ali o DMABUF fica ligado, com a sincronização explícita desativada (evita o "Error 71").
    let nvidia = std::path::Path::new("/proc/driver/nvidia").exists();
    if nvidia && std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none() {
        std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
    }
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", if nvidia { "0" } else { "1" });
    }

    let app = tauri::Builder::default()
        // Precisa ser o primeiro plugin: abrir de novo só traz a janela escondida.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _| {
            desktop::on_second_instance(app, &argv)
        }))
        .manage(desktop::DesktopState::default())
        .setup(|app| {
            desktop::setup(app.handle());
            Ok(())
        })
        .on_window_event(desktop::on_window_event)
        .manage(SpectrumState {
            child: Mutex::new(None),
        })
        .manage(native::NativeState::new())
        .manage(api::ApiState::new())
        .invoke_handler(tauri::generate_handler![
            open_url,
            spotify_callback,
            start_spectrum,
            stop_spectrum,
            native::start_native_player,
            native::stop_native_player,
            native::native_play,
            native::native_control,
            catalog::native_read,
            native::native_set_volume,
            native::list_audio_outputs,
            native::set_equalizer,
            native::native_radio,
            desktop::set_close_to_tray,
            desktop::media_update,
            desktop::set_keep_awake,
            desktop::autostart_enabled,
            desktop::autostart_set,
            api::spotify_api
        ])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Sonora");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            stop_capture(&app_handle.state::<SpectrumState>());

            let native = app_handle.state::<native::NativeState>();
            native.stop();
        }
    });
}
