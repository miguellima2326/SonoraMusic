import { invoke } from "@tauri-apps/api/core";

/** Abre uma URL no navegador do sistema (ou em nova aba fora do Tauri). */
export async function openExternal(url: string): Promise<void> {
  try {
    await invoke("open_url", { url });
  } catch {
    window.open(url, "_blank", "noopener");
  }
}
