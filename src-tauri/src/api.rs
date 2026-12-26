//! Chamadas à Web API do Spotify feitas pelo Rust. O fetch do WebKitGTK chegou a
//! entregar respostas cortadas em 64 KB (playlists e mais ouvidas).
//!
//! Todas passam por aqui, então é aqui que o limite do Spotify é respeitado: no
//! máximo `MAX_IN_FLIGHT` pedidos por vez e, depois de um HTTP 429, nenhum pedido
//! sai até o prazo do `Retry-After` acabar.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::State;

const MAX_IN_FLIGHT: usize = 6;
/// Bloqueio curto: o pedido espera aqui. Mais longo que isso, a tela é avisada.
const MAX_HOLD: Duration = Duration::from_secs(3);
/// Quando o 429 vem sem `Retry-After`.
const DEFAULT_WAIT_SECS: u64 = 5;
/// Teto só para um cabeçalho absurdo não estourar a conta do relógio.
const MAX_WAIT_SECS: u64 = 7 * 24 * 60 * 60;

pub struct ApiState {
    client: Result<reqwest::Client, String>,
    limiter: tokio::sync::Semaphore,
    /// Fim do bloqueio de cada Client ID (o limite do Spotify é por app).
    blocked_until: Mutex<HashMap<String, Instant>>,
}

impl ApiState {
    pub fn new() -> Self {
        Self {
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(20))
                .build()
                .map_err(|e| e.to_string()),
            limiter: tokio::sync::Semaphore::new(MAX_IN_FLIGHT),
            blocked_until: Mutex::new(HashMap::new()),
        }
    }

    /// Quanto falta para o Spotify aceitar pedidos deste Client ID.
    fn remaining(&self, client_id: &str) -> Duration {
        self.blocked_until
            .lock()
            .ok()
            .and_then(|map| map.get(client_id).copied())
            .map(|until| until.saturating_duration_since(Instant::now()))
            .unwrap_or_default()
    }

    fn block(&self, client_id: &str, wait: Duration) {
        let until = Instant::now() + wait;
        if let Ok(mut map) = self.blocked_until.lock() {
            let entry = map.entry(client_id.to_string()).or_insert(until);
            *entry = (*entry).max(until);
        }
    }
}

#[derive(serde::Serialize)]
pub struct ApiResponse {
    status: u16,
    body: String,
    /// Segundos até poder pedir de novo (só no 429).
    retry_after: Option<u64>,
}

impl ApiResponse {
    fn blocked(wait: Duration) -> Self {
        Self {
            status: 429,
            body: String::new(),
            retry_after: Some(wait.as_secs() + 1),
        }
    }
}

/// Só fala com a Web API do Spotify: o endereço base é fixo.
#[tauri::command]
pub async fn spotify_api(
    state: State<'_, ApiState>,
    method: String,
    path: String,
    token: String,
    client_id: String,
    body: Option<String>,
) -> Result<ApiResponse, String> {
    if !path.starts_with('/') {
        return Err("Caminho inválido.".into());
    }
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let client = state.client.clone()?;

    let mut retried = false;
    loop {
        let permit = state.limiter.acquire().await.map_err(|e| e.to_string())?;

        // Confere depois da vaga: outro pedido pode ter levado um 429 enquanto
        // este esperava na fila.
        loop {
            let wait = state.remaining(&client_id);
            if wait.is_zero() {
                break;
            }
            if wait > MAX_HOLD {
                return Ok(ApiResponse::blocked(wait));
            }
            tokio::time::sleep(wait).await;
        }

        let request = client
            .request(method.clone(), format!("https://api.spotify.com/v1{path}"))
            .bearer_auth(&token)
            .header("Accept", "application/json");
        let request = match &body {
            Some(body) => request
                .header("Content-Type", "application/json")
                .body(body.clone()),
            // PUT/POST sem corpo precisam declarar tamanho zero (senão: HTTP 411).
            None if method != reqwest::Method::GET => request.header("Content-Length", "0"),
            None => request,
        };

        let response = request.send().await.map_err(|e| e.to_string())?;
        let status = response.status().as_u16();

        if status == 429 {
            let secs = response
                .headers()
                .get("retry-after")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.trim().parse::<u64>().ok())
                .unwrap_or(DEFAULT_WAIT_SECS)
                .clamp(1, MAX_WAIT_SECS);
            let wait = Duration::from_secs(secs);
            state.block(&client_id, wait);
            drop(permit);

            // O Spotify não executou o pedido: repetir uma vez é seguro.
            if !retried && wait <= MAX_HOLD {
                retried = true;
                continue;
            }
            return Ok(ApiResponse::blocked(wait));
        }

        let body = response.text().await.map_err(|e| e.to_string())?;
        return Ok(ApiResponse {
            status,
            body,
            retry_after: None,
        });
    }
}
