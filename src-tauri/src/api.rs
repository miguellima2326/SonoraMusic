//! Chamadas à Web API do Spotify feitas pelo Rust. O fetch do WebKitGTK chegou a
//! entregar respostas cortadas em 64 KB (playlists e mais ouvidas).
//!
//! Todas passam por aqui, então é aqui que o limite do Spotify é respeitado: no
//! máximo `MAX_IN_FLIGHT` pedidos por vez e, depois de um HTTP 429, nenhum pedido
//! sai até o prazo do `Retry-After` acabar. O prazo fica em disco: fechar e abrir
//! o app não pode voltar a pedir no meio do bloqueio.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, State};

const MAX_IN_FLIGHT: usize = 6;
/// Bloqueio curto: o pedido espera aqui. Mais longo que isso, a tela é avisada.
const MAX_HOLD: Duration = Duration::from_secs(3);
/// Quando o 429 vem sem `Retry-After`.
const DEFAULT_WAIT_SECS: u64 = 5;
/// Teto só para um cabeçalho absurdo não estourar a conta do relógio.
const MAX_WAIT_SECS: u64 = 7 * 24 * 60 * 60;
const BLOCKS_FILE: &str = "limite-spotify.json";

/// Fim do bloqueio de cada Client ID (o limite do Spotify é por app), em
/// milissegundos do relógio do sistema.
#[derive(Default)]
struct Blocks {
    until: HashMap<String, u64>,
    file: Option<PathBuf>,
    loaded: bool,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or_default()
}

pub struct ApiState {
    client: Result<reqwest::Client, String>,
    limiter: tokio::sync::Semaphore,
    blocks: Mutex<Blocks>,
}

impl ApiState {
    pub fn new() -> Self {
        Self {
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(20))
                .build()
                .map_err(|e| e.to_string()),
            limiter: tokio::sync::Semaphore::new(MAX_IN_FLIGHT),
            blocks: Mutex::new(Blocks::default()),
        }
    }

    /// Quanto falta para o Spotify aceitar pedidos deste Client ID.
    fn remaining(&self, app: &AppHandle, client_id: &str) -> Duration {
        let until = self.blocks(app).until.get(client_id).copied();
        let wait = until.unwrap_or_default().saturating_sub(now_ms());
        // o teto vale também se o relógio do computador for atrasado
        Duration::from_millis(wait.min(MAX_WAIT_SECS * 1000))
    }

    fn block(&self, app: &AppHandle, client_id: &str, wait: Duration) {
        let now = now_ms();
        let until = now + wait.as_millis() as u64;
        let mut blocks = self.blocks(app);
        let entry = blocks.until.entry(client_id.to_string()).or_insert(until);
        *entry = (*entry).max(until);

        // bloqueio curto acaba antes de o app reabrir: não vale gravar
        if wait <= MAX_HOLD {
            return;
        }
        blocks.until.retain(|_, until| *until > now);
        if let (Some(file), Ok(text)) = (&blocks.file, serde_json::to_string(&blocks.until)) {
            if let Some(folder) = file.parent() {
                let _ = std::fs::create_dir_all(folder);
            }
            let _ = std::fs::write(file, text);
        }
    }

    /// Os bloqueios, já com os que ficaram gravados da última vez.
    fn blocks(&self, app: &AppHandle) -> MutexGuard<'_, Blocks> {
        let mut blocks = self.blocks.lock().unwrap_or_else(PoisonError::into_inner);
        if !blocks.loaded {
            blocks.loaded = true;
            blocks.file = app
                .path()
                .app_data_dir()
                .ok()
                .map(|folder| folder.join(BLOCKS_FILE));
            let saved = blocks
                .file
                .as_ref()
                .and_then(|file| std::fs::read_to_string(file).ok())
                .and_then(|text| serde_json::from_str(&text).ok());
            blocks.until = saved.unwrap_or_default();
        }
        blocks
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
    app: AppHandle,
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
            let wait = state.remaining(&app, &client_id);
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
            state.block(&app, &client_id, wait);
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
