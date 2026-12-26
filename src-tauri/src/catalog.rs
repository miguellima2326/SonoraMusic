//! Leituras do catálogo pela sessão do player interno (librespot).
//!
//! É o protocolo dos apps do próprio Spotify, que não gasta o limite de pedidos
//! do Client ID como a Web API. As respostas saem no formato da Web API, para a
//! tela tratar as duas do mesmo jeito e poder cair de uma para a outra.
//!
//! Baseado em `src/session_reads.rs` do Spotifast (licença MIT, Copyright (c)
//! 2026 Carmine Paolino); o texto da licença está em `LICENCAS-DE-TERCEIROS.md`.

use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use librespot::core::{Session, SpotifyId};
use librespot::protocol::extended_metadata::{BatchedEntityRequest, EntityRequest, ExtensionQuery};
use librespot::protocol::extension_kind::ExtensionKind;
use librespot::protocol::metadata::{image::Size, Album, Artist, Image, Track};
use librespot::protocol::playlist4_external::{ListAttributes, SelectedListContent};
use protobuf::{EnumOrUnknown, Message};
use serde_json::{json, Value};
use tauri::State;

use crate::native::NativeState;

const IMAGE_HOST: &str = "https://i.scdn.co/image/";
/// Passou disso, a tela tenta pela Web API.
const READ_TIMEOUT: Duration = Duration::from_secs(20);
/// Linhas por pedido, nas playlists e na lista de playlists.
const PAGE: usize = 500;
/// Teto de linhas de uma playlist (o mesmo da leitura pela Web API).
const MAX_ROWS: usize = 500;
const MAX_LIBRARY: usize = 5_000;
/// Músicas por pedido de detalhes.
const BATCH: usize = 100;
/// Quanto a lista espera pelos nomes dos donos antes de mostrar os ids.
const NAMES_TIMEOUT: Duration = Duration::from_secs(4);
const NAMES_AT_ONCE: usize = 4;
const NAMES_MAX: usize = 60;

/// `kind`: `me`, `library`, `playlist`, `playlist_tracks`, `album` ou `track`.
#[tauri::command]
pub async fn native_read(
    state: State<'_, NativeState>,
    kind: String,
    id: Option<String>,
) -> Result<Value, String> {
    let session = state
        .session()
        .ok_or_else(|| "O player interno não está ligado.".to_string())?;
    let id = id.unwrap_or_default();

    let read = async {
        match kind.as_str() {
            "me" => me(&session),
            "library" => library(&session).await,
            "playlist" => playlist(&session, &id).await,
            "playlist_tracks" => playlist_tracks(&session, &id).await,
            "album" => album(&session, &id).await,
            "track" => track(&session, &id).await,
            _ => Err(format!("Leitura desconhecida: {kind}")),
        }
    };
    tokio::time::timeout(READ_TIMEOUT, read)
        .await
        .map_err(|_| "O Spotify demorou para responder.".to_string())?
}

/* ---------- leituras ---------- */

fn me(session: &Session) -> Result<Value, String> {
    let id = session.username();
    if id.is_empty() {
        return Err("A sessão ainda não sabe de quem é a conta.".to_string());
    }
    Ok(json!({ "id": id }))
}

/// As playlists da conta (criadas e seguidas), na ordem do Spotify.
async fn library(session: &Session) -> Result<Value, String> {
    let user = path_segment(&session.username());
    let mut playlists = Vec::new();
    let mut from = 0;

    while from < MAX_LIBRARY {
        let list = read_list(
            session,
            &format!(
                "/playlist/v2/user/{user}/rootlist?decorate=revision,attributes,length,owner,capabilities,status_code&from={from}&length={PAGE}"
            ),
        )
        .await?;
        let items = &list.contents.items;
        let details = &list.contents.meta_items;
        if items.len() != details.len() {
            return Err("A lista de playlists veio sem os detalhes.".to_string());
        }
        for (item, meta) in items.iter().zip(details) {
            // As pastas também são linhas desta lista; e há playlists que sumiram.
            let Some(id) = item.uri().strip_prefix("spotify:playlist:") else {
                continue;
            };
            if !matches!(meta.status_code(), 0 | 200) || meta.attributes.name().is_empty() {
                continue;
            }
            playlists.push(playlist_json(
                id,
                &meta.attributes,
                meta.owner_username(),
                meta.length(),
            ));
        }
        from += items.len();
        if items.is_empty() || !list.contents.truncated() {
            break;
        }
    }

    name_owners(session, &mut playlists).await;
    Ok(json!({ "items": playlists }))
}

/// Nome, capa, dono e tamanho de uma playlist.
async fn playlist(session: &Session, id: &str) -> Result<Value, String> {
    let list = playlist_page(session, id, 0, 1).await?;
    if list.attributes.name().is_empty() {
        return Err("A playlist veio sem os detalhes.".to_string());
    }
    let mut found = vec![playlist_json(
        id,
        &list.attributes,
        list.owner_username(),
        list.length(),
    )];
    name_owners(session, &mut found).await;
    Ok(found.remove(0))
}

async fn playlist_tracks(session: &Session, id: &str) -> Result<Value, String> {
    let mut rows: Vec<String> = Vec::new();
    let mut total;
    loop {
        let list = playlist_page(session, id, rows.len(), PAGE).await?;
        total = usize::try_from(list.length()).unwrap_or_default();
        // O Spotify pode mandar a lista desde o começo em vez da página pedida.
        let start = usize::try_from(list.contents.pos()).unwrap_or_default();
        let known = rows.len().saturating_sub(start);
        let before = rows.len();
        rows.extend(
            list.contents
                .items
                .iter()
                .skip(known)
                .map(|item| item.uri().to_string()),
        );
        if rows.len() == before || rows.len() >= total.min(MAX_ROWS) {
            break;
        }
    }
    if rows.len() < total.min(MAX_ROWS) {
        return Err(format!("Vieram {} de {total} músicas.", rows.len()));
    }
    rows.truncate(MAX_ROWS);

    let tracks = track_details(session, &rows).await?;
    let items: Vec<Value> = rows
        .iter()
        .filter_map(|uri| tracks.get(uri).cloned().or_else(|| local_track(uri)))
        .map(|track| json!({ "item": track }))
        .collect();
    Ok(json!({ "items": items }))
}

async fn album(session: &Session, id: &str) -> Result<Value, String> {
    let uri = format!("spotify:album:{}", checked(id)?);
    let bytes = details(session, ExtensionKind::ALBUM_V4, std::slice::from_ref(&uri))
        .await?
        .remove(&uri)
        .ok_or_else(|| "Álbum não encontrado.".to_string())?;
    let album = Album::parse_from_bytes(&bytes).map_err(|e| e.to_string())?;

    // As faixas do álbum vêm só com o id: os detalhes são outro pedido.
    let uris: Vec<String> = album
        .disc
        .iter()
        .flat_map(|disc| disc.track.iter())
        .filter_map(|track| base62(track.gid()))
        .map(|id| format!("spotify:track:{id}"))
        .collect();
    let tracks = track_details(session, &uris).await?;
    let items: Vec<Value> = uris
        .iter()
        .filter_map(|uri| tracks.get(uri).cloned())
        .collect();

    let mut found = album_json(&album);
    found["total_tracks"] = json!(items.len());
    found["tracks"] = json!({ "items": items });
    Ok(found)
}

async fn track(session: &Session, id: &str) -> Result<Value, String> {
    let uri = format!("spotify:track:{}", checked(id)?);
    track_details(session, std::slice::from_ref(&uri))
        .await?
        .remove(&uri)
        .ok_or_else(|| "Faixa não encontrada.".to_string())
}

/* ---------- pedidos ---------- */

/// Só aceita um id de verdade: ele vai parar no endereço do pedido.
fn checked(id: &str) -> Result<&str, String> {
    SpotifyId::from_base62(id)
        .map(|_| id)
        .map_err(|_| "Id do Spotify inválido.".to_string())
}

async fn read_list(session: &Session, endpoint: &str) -> Result<SelectedListContent, String> {
    let bytes = session
        .spclient()
        .request(&reqwest::Method::GET, endpoint, None, None)
        .await
        .map_err(|e| e.to_string())?;
    SelectedListContent::parse_from_bytes(&bytes).map_err(|e| e.to_string())
}

async fn playlist_page(
    session: &Session,
    id: &str,
    from: usize,
    length: usize,
) -> Result<SelectedListContent, String> {
    let id = checked(id)?;
    read_list(
        session,
        &format!(
            "/playlist/v2/playlist/{id}?decorate=revision,attributes,length,owner,capabilities,status_code&from={from}&length={length}"
        ),
    )
    .await
}

/// Detalhes crus de cada URI. O que o Spotify diz não ter mais fica de fora.
async fn details(
    session: &Session,
    kind: ExtensionKind,
    uris: &[String],
) -> Result<HashMap<String, Vec<u8>>, String> {
    let mut found = HashMap::new();
    for chunk in uris.chunks(BATCH) {
        let request = BatchedEntityRequest {
            entity_request: chunk
                .iter()
                .map(|uri| EntityRequest {
                    entity_uri: uri.clone(),
                    query: vec![ExtensionQuery {
                        extension_kind: EnumOrUnknown::new(kind),
                        ..Default::default()
                    }],
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        };
        let response = session
            .spclient()
            .get_extended_metadata(request)
            .await
            .map_err(|e| e.to_string())?;
        for data in response
            .extended_metadata
            .into_iter()
            .flat_map(|array| array.extension_data)
        {
            match data.header.status_code {
                0 | 200 => {}
                404 | 451 => continue,
                code => return Err(format!("O Spotify respondeu {code} para uma música.")),
            }
            if let Some(content) = data.extension_data.into_option() {
                found.insert(data.entity_uri, content.value);
            }
        }
    }
    Ok(found)
}

/// As músicas da lista, por URI, no formato da Web API.
async fn track_details(
    session: &Session,
    uris: &[String],
) -> Result<HashMap<String, Value>, String> {
    let mut seen = HashSet::new();
    let wanted: Vec<String> = uris
        .iter()
        .filter(|uri| uri.starts_with("spotify:track:") && seen.insert(uri.as_str()))
        .cloned()
        .collect();
    let found: HashMap<String, Value> = details(session, ExtensionKind::TRACK_V4, &wanted)
        .await?
        .into_iter()
        .filter_map(|(uri, bytes)| {
            let track = Track::parse_from_bytes(&bytes).ok()?;
            let json = track_json(&uri, &track)?;
            Some((uri, json))
        })
        .collect();
    if found.is_empty() && !wanted.is_empty() {
        return Err("Os detalhes das músicas não vieram.".to_string());
    }
    Ok(found)
}

/// Troca o id do dono pelo nome que aparece no perfil. Os já vistos ficam guardados.
async fn name_owners(session: &Session, playlists: &mut [Value]) {
    static KNOWN: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    let known = KNOWN.get_or_init(|| Mutex::new(HashMap::new()));

    let mut names = known.lock().map(|map| map.clone()).unwrap_or_default();
    names.insert("spotify".to_string(), "Spotify".to_string());
    let missing: HashSet<String> = playlists
        .iter()
        .filter_map(|playlist| playlist["owner"]["id"].as_str())
        .filter(|owner| !owner.is_empty() && !names.contains_key(*owner))
        .take(NAMES_MAX)
        .map(str::to_string)
        .collect();

    if !missing.is_empty() {
        let slots = Arc::new(tokio::sync::Semaphore::new(NAMES_AT_ONCE));
        let mut reads = tokio::task::JoinSet::new();
        for owner in missing {
            let session = session.clone();
            let slots = slots.clone();
            reads.spawn(async move {
                let _slot = slots.acquire_owned().await.ok()?;
                let bytes = session
                    .spclient()
                    .get_user_profile(&path_segment(&owner), Some(0), Some(0))
                    .await
                    .ok()?;
                let profile: Value = serde_json::from_slice(&bytes).ok()?;
                let name = profile["name"].as_str()?.to_string();
                Some((owner, name))
            });
        }
        let _ = tokio::time::timeout(NAMES_TIMEOUT, async {
            while let Some(read) = reads.join_next().await {
                if let Ok(Some((owner, name))) = read {
                    names.insert(owner, name);
                }
            }
        })
        .await;
        if let Ok(mut map) = known.lock() {
            map.extend(names.clone());
        }
    }

    for playlist in playlists {
        let name = playlist["owner"]["id"]
            .as_str()
            .and_then(|owner| names.get(owner))
            .cloned();
        if let Some(name) = name {
            playlist["owner"]["display_name"] = json!(name);
        }
    }
}

/* ---------- formato da Web API ---------- */

fn track_json(uri: &str, track: &Track) -> Option<Value> {
    let id = uri.strip_prefix("spotify:track:")?;
    Some(json!({
        "id": id,
        "uri": uri,
        "type": "track",
        "name": track.name(),
        "duration_ms": track.duration(),
        "artists": artists_json(&track.artist),
        "album": album_json(&track.album),
        "external_urls": { "spotify": format!("https://open.spotify.com/track/{id}") },
    }))
}

fn album_json(album: &Album) -> Value {
    json!({
        "id": base62(album.gid()),
        "name": album.name(),
        "artists": artists_json(&album.artist),
        "images": cover_json(album),
        "release_date": release_date(album),
    })
}

fn artists_json(artists: &[Artist]) -> Vec<Value> {
    artists
        .iter()
        .map(|artist| json!({ "id": base62(artist.gid()), "name": artist.name() }))
        .collect()
}

/// `AAAA-MM-DD`, ou só até onde o Spotify sabe.
fn release_date(album: &Album) -> Option<String> {
    let date = &album.date;
    match (date.year(), date.month(), date.day()) {
        (0, _, _) => None,
        (year, 0, _) => Some(format!("{year:04}")),
        (year, month, 0) => Some(format!("{year:04}-{month:02}")),
        (year, month, day) => Some(format!("{year:04}-{month:02}-{day:02}")),
    }
}

/// A capa em todos os tamanhos, da maior para a menor (como na Web API).
fn cover_json(album: &Album) -> Vec<Value> {
    let group = &album.cover_group.image;
    let covers = if group.is_empty() { &album.cover } else { group };
    let mut covers: Vec<&Image> = covers.iter().collect();
    covers.sort_by_key(|image| {
        let rank = match image.size() {
            Size::SMALL => 0,
            Size::DEFAULT => 1,
            Size::LARGE => 2,
            Size::XLARGE => 3,
        };
        Reverse((image.width(), rank))
    });
    covers
        .into_iter()
        .map(|image| {
            json!({
                "url": format!("{IMAGE_HOST}{}", hex(image.file_id())),
                "width": image.width(),
                "height": image.height(),
            })
        })
        .collect()
}

fn playlist_json(id: &str, attributes: &ListAttributes, owner: &str, total: i32) -> Value {
    json!({
        "id": id,
        "name": attributes.name(),
        "images": playlist_images(attributes),
        "owner": { "id": owner, "display_name": owner },
        "collaborative": attributes.collaborative(),
        "items": { "total": total.max(0) },
    })
}

fn playlist_images(attributes: &ListAttributes) -> Vec<Value> {
    let mut sized: Vec<(u8, String)> = attributes
        .picture_size
        .iter()
        .filter_map(|picture| {
            let rank = match picture.target_name() {
                "large" => 0,
                "default" => 1,
                _ => 2,
            };
            Some((rank, image_url(picture.url())?))
        })
        .collect();
    sized.sort_by_key(|(rank, _)| *rank);
    if sized.is_empty() && !attributes.picture().is_empty() {
        sized.push((0, format!("{IMAGE_HOST}{}", hex(attributes.picture()))));
    }
    sized
        .into_iter()
        .map(|(_, url)| json!({ "url": url }))
        .collect()
}

/// A lista dá a capa como endereço, como `spotify:image:` ou só como o id.
fn image_url(reference: &str) -> Option<String> {
    if reference.starts_with("https://") {
        return Some(reference.to_string());
    }
    let id = reference.strip_prefix("spotify:image:").unwrap_or(reference);
    let valid = !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_hexdigit());
    valid.then(|| format!("{IMAGE_HOST}{id}"))
}

/// Arquivo local dentro de uma playlist: o que se sabe dele está na própria URI
/// (`spotify:local:artista:álbum:título:segundos`).
fn local_track(uri: &str) -> Option<Value> {
    let parts: Vec<&str> = uri.strip_prefix("spotify:local:")?.split(':').collect();
    let [artist, album, title, seconds] = parts[..] else {
        return None;
    };
    let text = |part: &str| {
        if part.is_ascii() {
            crate::url_decode(part)
        } else {
            part.to_string()
        }
    };
    Some(json!({
        "id": uri,
        "uri": uri,
        "type": "track",
        "name": text(title),
        "duration_ms": seconds.parse::<u64>().unwrap_or_default() * 1000,
        "artists": [{ "name": text(artist) }],
        "album": { "name": text(album) },
    }))
}

fn base62(gid: &[u8]) -> Option<String> {
    SpotifyId::from_raw(gid).ok()?.to_base62().ok()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// O nome da conta pode ter acento ou espaço, que o endereço não aceita.
fn path_segment(text: &str) -> String {
    text.bytes()
        .map(|byte| match byte {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                char::from(byte).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}
