// No Windows, não abre console em builds de release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};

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

/// Espera o redirect do login do Spotify em http://127.0.0.1:{port}/callback
/// e devolve o `code` do OAuth. O login em si acontece no navegador do usuário.
#[tauri::command]
async fn spotify_callback(port: u16, expected_state: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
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
                    if !path.starts_with("/callback") {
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
                        (
                            "Spotify conectado! Pode fechar esta aba e voltar para o Sonora."
                                .to_string(),
                            true,
                        )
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

fn main() {
    // WebKitGTK 2.4x tem problemas com o renderizador DMABUF em várias GPUs/drivers
    // (janela preta ou "Error 71 (Protocol error) dispatching to Wayland display").
    // Desligá-lo é o workaround recomendado. Dá para reativar com
    // WEBKIT_DISABLE_DMABUF_RENDERER=0 no ambiente.
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![open_url, spotify_callback])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Sonora");
}
