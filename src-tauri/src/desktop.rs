//! Integração com o desktop: ícone na bandeja, teclas de mídia (MPRIS no Linux, SMTC no
//! Windows, Centro de Controle no macOS) e comandos de terminal.
//! Os dois mandam o evento "media-key" para a interface, que controla o player.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, State, Window, WindowEvent};

#[derive(Default)]
pub struct DesktopState {
    close_to_tray: AtomicBool,
    has_tray: AtomicBool,
    awake: std::sync::Mutex<Option<keepawake::KeepAwake>>,
    media: std::sync::Mutex<Option<Media>>,
}

pub struct Media {
    controls: souvlaki::MediaControls,
    metadata: (String, String, Option<String>),
}

pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn send(app: &AppHandle, key: &str) {
    let _ = app.emit("media-key", key);
}

pub fn setup(app: &AppHandle) {
    match build_tray(app) {
        Ok(()) => app
            .state::<DesktopState>()
            .has_tray
            .store(true, Ordering::Relaxed),
        Err(err) => eprintln!("Sem ícone na bandeja: {err}"),
    }

    // Aberto pelo "iniciar com o computador" em modo bandeja: esconde a janela.
    if std::env::args().any(|arg| arg == "--minimizado")
        && app.state::<DesktopState>().has_tray.load(Ordering::Relaxed)
    {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.hide();
        }
    }

    match build_media(app) {
        Ok(media) => *app.state::<DesktopState>().media.lock().unwrap() = Some(media),
        Err(err) => eprintln!("Sem teclas de mídia: {err}"),
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let show = item("show", "Mostrar o Sonora")?;
    let toggle = item("toggle", "Tocar / pausar")?;
    let next = item("next", "Próxima")?;
    let prev = item("prev", "Anterior")?;
    let quit = item("quit", "Sair")?;
    let menu = Menu::with_items(app, &[&show, &toggle, &next, &prev, &quit])?;

    let mut tray = TrayIconBuilder::new()
        .tooltip("Sonora")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_window(app),
            "quit" => app.exit(0),
            key => send(app, key),
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Fechar a janela só a esconde, se o usuário quiser e houver bandeja.
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        let state = window.state::<DesktopState>();
        if state.close_to_tray.load(Ordering::Relaxed) && state.has_tray.load(Ordering::Relaxed) {
            api.prevent_close();
            let _ = window.hide();
        }
    }
}

fn build_media(app: &AppHandle) -> Result<Media, String> {
    use souvlaki::{MediaControlEvent, MediaControls, PlatformConfig};

    // No Windows os controles de mídia precisam do HWND da janela principal.
    #[cfg(target_os = "windows")]
    let hwnd = {
        let window = app
            .get_webview_window("main")
            .ok_or("janela principal não encontrada")?;
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        Some(hwnd.0 as isize as *mut std::ffi::c_void)
    };
    #[cfg(not(target_os = "windows"))]
    let hwnd = None;

    let mut controls = MediaControls::new(PlatformConfig {
        dbus_name: "sonora",
        display_name: "Sonora",
        hwnd,
    })
    .map_err(|e| format!("{e:?}"))?;

    let handle = app.clone();
    controls
        .attach(move |event| match event {
            MediaControlEvent::Play => send(&handle, "play"),
            MediaControlEvent::Pause | MediaControlEvent::Stop => send(&handle, "pause"),
            MediaControlEvent::Toggle => send(&handle, "toggle"),
            MediaControlEvent::Next => send(&handle, "next"),
            MediaControlEvent::Previous => send(&handle, "prev"),
            MediaControlEvent::Raise => show_window(&handle),
            MediaControlEvent::Quit => handle.exit(0),
            _ => {}
        })
        .map_err(|e| format!("{e:?}"))?;

    Ok(Media {
        controls,
        metadata: Default::default(),
    })
}

#[tauri::command]
pub fn set_close_to_tray(enabled: bool, state: State<DesktopState>) {
    state.close_to_tray.store(enabled, Ordering::Relaxed);
}

/// Informa ao sistema o que está tocando. Só tem efeito no Linux (MPRIS).
#[tauri::command]
pub fn media_update(
    title: String,
    artist: String,
    artwork: Option<String>,
    duration: f64,
    position: f64,
    playing: bool,
    state: State<DesktopState>,
) {
    {
        use souvlaki::{MediaMetadata, MediaPlayback, MediaPosition};
        use std::time::Duration;

        let Ok(mut guard) = state.media.lock() else {
            return;
        };
        let Some(media) = guard.as_mut() else {
            return;
        };

        let metadata = (title, artist, artwork);
        if media.metadata != metadata {
            let _ = media.controls.set_metadata(MediaMetadata {
                title: Some(&metadata.0),
                artist: Some(&metadata.1),
                cover_url: metadata.2.as_deref(),
                duration: Some(Duration::from_secs_f64(duration.max(0.0))),
                album: None,
            });
            media.metadata = metadata;
        }

        let progress = Some(MediaPosition(Duration::from_secs_f64(position.max(0.0))));
        let _ = media.controls.set_playback(if playing {
            MediaPlayback::Playing { progress }
        } else {
            MediaPlayback::Paused { progress }
        });
    }
}

/// Liga/desliga o bloqueio de suspensão do computador (enquanto toca música).
#[tauri::command]
pub fn set_keep_awake(enabled: bool, state: State<DesktopState>) -> Result<(), String> {
    let mut guard = state.awake.lock().map_err(|_| "Estado indisponível.".to_string())?;
    if !enabled {
        *guard = None;
        return Ok(());
    }
    if guard.is_none() {
        let awake = keepawake::Builder::default()
            .idle(true)
            .sleep(true)
            .reason("Tocando música")
            .app_name("Sonora")
            .app_reverse_domain("app.sonora.desktop")
            .create()
            .map_err(|e| e.to_string())?;
        *guard = Some(awake);
    }
    Ok(())
}

fn launcher(hidden: bool) -> Result<auto_launch::AutoLaunch, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let path = exe.to_str().ok_or("Caminho do app inválido.")?;
    let mut builder = auto_launch::AutoLaunchBuilder::new();
    builder.set_app_name("Sonora").set_app_path(path);
    if hidden {
        builder.set_args(&["--minimizado"]);
    }
    builder.build().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn autostart_enabled() -> bool {
    launcher(false)
        .and_then(|l| l.is_enabled().map_err(|e| e.to_string()))
        .unwrap_or(false)
}

/// Liga ou desliga "iniciar com o computador" (`hidden`: abrir direto na bandeja).
#[tauri::command]
pub fn autostart_set(enabled: bool, hidden: bool) -> Result<(), String> {
    let launcher = launcher(hidden)?;
    if enabled {
        launcher.enable().map_err(|e| e.to_string())
    } else {
        launcher.disable().map_err(|e| e.to_string())
    }
}

/// Comando de terminal (`sonora play-pause`, `sonora volume 40`...) em formato simples.
fn cli_command(argv: &[String]) -> Option<String> {
    let mut args = argv.iter().skip(1).map(String::as_str);
    let verb = args.next()?;
    let amount = |value: Option<&str>, default: u8| {
        value.and_then(|v| v.parse::<u8>().ok()).unwrap_or(default).min(100)
    };
    match verb {
        "play" | "pause" | "play-pause" | "toggle" | "next" | "prev" | "previous" | "mute"
        | "like" | "shuffle" | "repeat" => Some(verb.to_string()),
        "radio" => Some(match args.next() {
            Some(uri) if uri.starts_with("spotify:") => format!("radio:{uri}"),
            _ => "radio".to_string(),
        }),
        "volume" => args
            .next()
            .and_then(|v| v.parse::<u8>().ok())
            .map(|v| format!("volume:{}", v.min(100))),
        "volume-up" | "volume-down" => Some(format!("{verb}:{}", amount(args.next(), 5))),
        _ => None,
    }
}

/// Chamado quando o Sonora é aberto de novo com ele já rodando. Um comando de
/// terminal controla o app aberto; sem comando, só traz a janela de volta.
pub fn on_second_instance(app: &AppHandle, argv: &[String]) {
    if let Some(command) = cli_command(argv) {
        let _ = app.emit("cli-command", command);
    } else if !argv.iter().any(|arg| arg == "--minimizado") {
        show_window(app);
    }
}
