// No Windows, não abre console em builds de release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // WebKitGTK 2.4x tem problemas com o renderizador DMABUF em várias GPUs/drivers
    // (janela preta ou "Error 71 (Protocol error) dispatching to Wayland display").
    // Desligá-lo é o workaround recomendado. Dá para reativar com
    // WEBKIT_DISABLE_DMABUF_RENDERER=0 no ambiente.
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Sonora");
}
