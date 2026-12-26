//! Player de áudio embutido (librespot) — faz o Sonora aparecer como um
//! dispositivo Spotify Connect e tocar o som no próprio app, como o Spotifast.
//!
//! Usa o protocolo não oficial do Spotify (librespot), diferente da Web API
//! oficial usada para catálogo/biblioteca. Exige Spotify Premium.

use std::sync::atomic::{AtomicU64, Ordering};

use librespot::connect::{
    ConnectConfig, LoadContextOptions, LoadRequest, LoadRequestOptions, Options, PlayingTrack, Spirc,
};
use librespot::core::{
    authentication::Credentials,
    config::{DeviceType, SessionConfig},
    session::Session,
};
use librespot::playback::{
    audio_backend,
    config::{AudioFormat, Bitrate, PlayerConfig},
    mixer::{self, Mixer, MixerConfig},
    player::{Player, PlayerEvent},
};
use tauri::{AppHandle, Emitter, Manager, State};

/// Nome exibido no Spotify Connect (e usado pelo frontend para escolher o
/// dispositivo quando a reprodução interna está ativa).
pub const DEVICE_NAME: &str = "Sonora";

/// UUID fixo para o dispositivo Connect não mudar de id a cada reinício.
const DEVICE_ID: &str = "736f6e6f-7261-4d75-7369-630000000001";

/// O player em execução.
struct Running {
    generation: u64,
    spirc: Spirc,
    /// A mesma sessão do player, para ler o catálogo (ver catalog.rs).
    session: Session,
}

pub struct NativeState {
    current: std::sync::Mutex<Option<Running>>,
    /// Mixer do player em execução, para mudar o volume na hora.
    mixer: std::sync::Mutex<Option<std::sync::Arc<dyn Mixer>>>,
    /// Conta as mudanças de volume, para só a última ir ao Spotify.
    volume_seq: AtomicU64,
    next_gen: AtomicU64,
    lifecycle: tokio::sync::Mutex<()>,
}

impl NativeState {
    pub fn new() -> Self {
        Self {
            current: std::sync::Mutex::new(None),
            mixer: std::sync::Mutex::new(None),
            volume_seq: AtomicU64::new(0),
            next_gen: AtomicU64::new(1),
            lifecycle: tokio::sync::Mutex::new(()),
        }
    }

    fn stop_locked(&self) {
        // invalida a geração atual para que o fim da task antiga não seja
        // confundido com uma queda inesperada do player
        self.next_gen.fetch_add(1, Ordering::SeqCst);
        let running = self.current.lock().ok().and_then(|mut guard| guard.take());
        if let Some(running) = running {
            let _ = running.spirc.shutdown();
        }
    }

    /// A sessão do player em execução, se ainda estiver valendo.
    pub fn session(&self) -> Option<Session> {
        let guard = self.current.lock().ok()?;
        let running = guard.as_ref()?;
        (!running.session.is_invalid()).then(|| running.session.clone())
    }

    /// Usa o Spirc do player em execução.
    fn with_spirc<T>(&self, run: impl FnOnce(&Spirc) -> Result<T, String>) -> Result<T, String> {
        let guard = self
            .current
            .lock()
            .map_err(|_| "Estado do player interno indisponível.".to_string())?;
        let running = guard
            .as_ref()
            .ok_or_else(|| "O player interno não está ligado.".to_string())?;
        run(&running.spirc)
    }

    pub fn stop(&self) {
        self.stop_locked();
    }
}

/// O que o player interno está fazendo, para a tela não precisar perguntar ao Spotify.
#[derive(Clone, serde::Serialize)]
struct NativePlayerEvent {
    kind: &'static str,
    uri: String,
    position_ms: u32,
}

fn describe_event(event: PlayerEvent) -> Option<NativePlayerEvent> {
    let (kind, track, position_ms) = match event {
        PlayerEvent::Loading { track_id, position_ms, .. } => ("loading", track_id, position_ms),
        PlayerEvent::Playing { track_id, position_ms, .. } => ("playing", track_id, position_ms),
        PlayerEvent::Paused { track_id, position_ms, .. } => ("paused", track_id, position_ms),
        PlayerEvent::Seeked { track_id, position_ms, .. }
        | PlayerEvent::PositionCorrection { track_id, position_ms, .. } => {
            ("position", track_id, position_ms)
        }
        PlayerEvent::Stopped { track_id, .. } => ("stopped", track_id, 0),
        _ => return None,
    };
    Some(NativePlayerEvent {
        kind,
        uri: track.to_uri().ok()?,
        position_ms,
    })
}

/// Volume da interface (0 a 1) na escala do librespot.
fn to_mixer_volume(volume: f64) -> u16 {
    (volume.clamp(0.0, 1.0) * f64::from(u16::MAX)).round() as u16
}

/// Próximo evento que interessa à tela (`None` quando o player acabou).
async fn next_player_event(
    events: &mut librespot::playback::player::PlayerEventChannel,
) -> Option<NativePlayerEvent> {
    loop {
        if let Some(event) = describe_event(events.recv().await?) {
            return Some(event);
        }
    }
}

#[tauri::command]
pub async fn start_native_player(
    app: AppHandle,
    state: State<'_, NativeState>,
    access_token: String,
    device: Option<String>,
    volume: f64,
) -> Result<String, String> {
    let _guard = state.lifecycle.lock().await;
    state.stop_locked();

    let mut session_config = SessionConfig::default();
    session_config.device_id = DEVICE_ID.to_string();

    let mut player_config = PlayerConfig::default();
    player_config.bitrate = Bitrate::Bitrate320;

    let connect_config = ConnectConfig {
        name: DEVICE_NAME.to_string(),
        device_type: DeviceType::Computer,
        initial_volume: to_mixer_volume(volume),
        ..Default::default()
    };

    let sink_builder = audio_backend::find(None)
        .ok_or_else(|| "Backend de áudio do player interno não encontrado.".to_string())?;
    let mixer_builder = mixer::find(None)
        .ok_or_else(|| "Mixer de áudio do player interno não encontrado.".to_string())?;
    let sink_builder = crate::eq::wrap(sink_builder);
    let mixer = mixer_builder(MixerConfig::default())
        .map_err(|e| format!("Não consegui abrir o mixer de áudio: {e}"))?;

    *state
        .mixer
        .lock()
        .map_err(|_| "Estado do player interno indisponível.".to_string())? = Some(mixer.clone());

    let session = Session::new(session_config, None);
    let player = Player::new(
        player_config,
        session.clone(),
        mixer.get_soft_volume(),
        move || sink_builder(device, AudioFormat::default()),
    );

    let mut events = player.get_player_event_channel();

    let credentials = Credentials::with_access_token(access_token);
    let (spirc, spirc_task) =
        Spirc::new(connect_config, session.clone(), credentials, player, mixer)
            .await
            .map_err(|e| format!("Não consegui conectar o player interno ao Spotify: {e}"))?;

    let generation = state.next_gen.fetch_add(1, Ordering::SeqCst);
    *state
        .current
        .lock()
        .map_err(|_| "Estado do player interno indisponível.".to_string())? =
        Some(Running {
            generation,
            spirc,
            session,
        });

    // termina sozinho quando o player é descartado (o canal fecha)
    let events_app = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = next_player_event(&mut events).await {
            let is_current = events_app
                .state::<NativeState>()
                .current
                .lock()
                .map(|guard| guard.as_ref().map(|running| running.generation) == Some(generation))
                .unwrap_or(false);
            if !is_current {
                break;
            }
            let _ = events_app.emit("native-player-event", event);
        }
    });

    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        spirc_task.await;

        // só avisa "stopped" se esta ainda for a instância atual
        let state = app_handle.state::<NativeState>();
        let is_current = match state.current.lock() {
            Ok(mut guard) => {
                if guard.as_ref().map(|running| running.generation) == Some(generation) {
                    guard.take();
                    true
                } else {
                    false
                }
            }
            Err(_) => false,
        };
        if is_current {
            let _ = app_handle.emit("native-player-status", "stopped");
        }
    });

    let _ = app.emit("native-player-status", "started");
    Ok(DEVICE_NAME.to_string())
}

#[tauri::command]
pub async fn stop_native_player(state: State<'_, NativeState>) -> Result<(), String> {
    let _guard = state.lifecycle.lock().await;
    state.stop_locked();
    Ok(())
}

/// Manda o player interno tocar a lista direto (como o Spotifast), sem passar
/// pela Web API: um dispositivo recém-registrado no Connect recusa comandos dela
/// ("Restriction violated") até ser ativado.
#[tauri::command]
pub fn native_play(
    state: State<'_, NativeState>,
    uris: Vec<String>,
    index: u32,
    shuffle: bool,
    repeat: u32,
) -> Result<(), String> {
    if uris.is_empty() {
        return Err("Nada para tocar.".to_string());
    }
    let options = LoadRequestOptions {
        start_playing: true,
        seek_to: 0,
        // sem isto, cada lista nova desliga o aleatório e o repetir
        context_options: Some(LoadContextOptions::Options(Options {
            shuffle,
            repeat: repeat == REPEAT_LIST,
            repeat_track: repeat == REPEAT_TRACK,
        })),
        playing_track: Some(PlayingTrack::Index(index)),
    };
    state.with_spirc(|spirc| {
        spirc
            .activate()
            .map_err(|e| format!("Não consegui ativar o player interno: {e}"))?;
        spirc
            .load(LoadRequest::from_tracks(uris, options))
            .map_err(|e| format!("O player interno não conseguiu tocar: {e}"))
    })
}

/// Valores de "repetir" que a tela manda (0 é desligado).
const REPEAT_LIST: u32 = 1;
const REPEAT_TRACK: u32 = 2;

/// Controles direto no player interno, sem gastar pedidos da Web API.
///
/// O Spirc ignora o comando, sem avisar, se o Sonora não for o dispositivo ativo:
/// a tela só chama isto quando é o player interno que está tocando.
#[tauri::command]
pub fn native_control(
    state: State<'_, NativeState>,
    action: String,
    value: Option<u32>,
) -> Result<(), String> {
    let value = value.unwrap_or_default();
    state.with_spirc(|spirc| {
        let sent = match action.as_str() {
            "play" => spirc.play(),
            "pause" => spirc.pause(),
            "next" => spirc.next(),
            "prev" => spirc.prev(),
            "seek" => spirc.set_position_ms(value),
            "shuffle" => spirc.shuffle(value == 1),
            "repeat" => spirc
                .repeat(value == REPEAT_LIST)
                .and_then(|_| spirc.repeat_track(value == REPEAT_TRACK)),
            _ => return Err(format!("Comando desconhecido: {action}")),
        };
        sent.map_err(|e| format!("O player interno recusou o comando: {e}"))
    })
}

/// Volume direto no player interno (0 a 1), sem passar pela Web API.
///
/// Vai na hora para o mixer. O Spirc só é avisado quando o controle para: ele
/// espera a resposta do servidor a cada comando, e um arraste enfileiraria dezenas.
#[tauri::command]
pub fn native_set_volume(
    app: AppHandle,
    state: State<'_, NativeState>,
    volume: f64,
) -> Result<(), String> {
    let value = to_mixer_volume(volume);
    state
        .mixer
        .lock()
        .map_err(|_| "Estado do player interno indisponível.".to_string())?
        .as_ref()
        .ok_or_else(|| "O player interno não está ligado.".to_string())?
        .set_volume(value);

    let seq = state.volume_seq.fetch_add(1, Ordering::SeqCst) + 1;
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(std::time::Duration::from_millis(400));
        let state = app.state::<NativeState>();
        if state.volume_seq.load(Ordering::SeqCst) != seq {
            return;
        }
        if let Ok(guard) = state.current.lock() {
            if let Some(running) = guard.as_ref() {
                let _ = running.spirc.set_volume(value);
            }
        };
    });
    Ok(())
}

/// Equalizador: liga/desliga, pré-amp e as 10 bandas (em dB, de -12 a +12).
#[tauri::command]
pub fn set_equalizer(on: bool, preamp: f64, bands: Vec<f64>) {
    crate::eq::set(on, preamp, &bands);
}

/// Rádio: toca uma "estação" criada a partir de uma música, artista ou álbum
/// (o mesmo recurso "iniciar rádio" do Spotify). Só no player interno.
#[tauri::command]
pub fn native_radio(state: State<'_, NativeState>, seed: String) -> Result<(), String> {
    let mut parts = seed.split(':');
    let (Some("spotify"), Some(kind), Some(id)) = (parts.next(), parts.next(), parts.next())
    else {
        return Err("Não entendi o endereço (URI) do Spotify.".to_string());
    };
    if !matches!(kind, "track" | "artist" | "album" | "playlist") {
        return Err("Só dá para iniciar rádio de música, artista, álbum ou playlist.".to_string());
    }
    let options = LoadRequestOptions {
        start_playing: true,
        seek_to: 0,
        context_options: None,
        playing_track: None,
    };
    state.with_spirc(|spirc| {
        spirc
            .activate()
            .map_err(|e| format!("Não consegui ativar o player interno: {e}"))?;
        spirc
            .load(LoadRequest::from_context_uri(
                format!("spotify:station:{kind}:{id}"),
                options,
            ))
            .map_err(|e| format!("O player interno não conseguiu abrir a rádio: {e}"))
    })
}

#[derive(serde::Serialize)]
pub struct AudioOutput {
    id: String,
    name: String,
}

/// Saídas de áudio do computador (placa de som, fone, HDMI...). O `id` é o que o
/// player interno recebe para tocar nela.
#[tauri::command]
pub fn list_audio_outputs() -> Vec<AudioOutput> {
    #[cfg(target_os = "linux")]
    {
        let Ok(out) = std::process::Command::new("pactl")
            .args(["--format=json", "list", "sinks"])
            .output()
        else {
            return Vec::new();
        };
        let Ok(sinks) = serde_json::from_slice::<serde_json::Value>(&out.stdout) else {
            return Vec::new();
        };
        sinks
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(|sink| {
                        let id = sink["name"].as_str()?.to_string();
                        let name = sink["description"].as_str().unwrap_or(&id).to_string();
                        Some(AudioOutput { id, name })
                    })
                    .collect()
            })
            .unwrap_or_default()
    }
    #[cfg(not(target_os = "linux"))]
    {
        use cpal::traits::{DeviceTrait, HostTrait};
        cpal::default_host()
            .output_devices()
            .map(|devices| {
                devices
                    .filter_map(|device| device.name().ok())
                    .map(|name| AudioOutput { id: name.clone(), name })
                    .collect()
            })
            .unwrap_or_default()
    }
}
