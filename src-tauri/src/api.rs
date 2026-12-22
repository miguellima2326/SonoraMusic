//! Chamadas à Web API do Spotify feitas pelo Rust. O fetch do WebKitGTK chegou a
//! entregar respostas cortadas em 64 KB (playlists e mais ouvidas).

#[derive(serde::Serialize)]
pub struct ApiResponse {
    status: u16,
    body: String,
}

/// Só fala com a Web API do Spotify: o endereço base é fixo.
#[tauri::command]
pub async fn spotify_api(
    method: String,
    path: String,
    token: String,
    body: Option<String>,
) -> Result<ApiResponse, String> {
    if !path.starts_with('/') {
        return Err("Caminho inválido.".into());
    }
    let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    let mut request = client
        .request(method.clone(), format!("https://api.spotify.com/v1{path}"))
        .bearer_auth(token)
        .header("Accept", "application/json");
    request = match body {
        Some(body) => request.header("Content-Type", "application/json").body(body),
        // PUT/POST sem corpo precisam declarar tamanho zero (senão: HTTP 411).
        None if method != reqwest::Method::GET => request.header("Content-Length", "0"),
        None => request,
    };

    let response = request.send().await.map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    let body = response.text().await.map_err(|e| e.to_string())?;
    Ok(ApiResponse { status, body })
}
