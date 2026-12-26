import { invoke } from "@tauri-apps/api/core";

/**
 * Leituras pela sessão do player interno (ver catalog.rs): não gastam o limite de
 * pedidos do app no Spotify, então funcionam até com a Web API bloqueada.
 */

/** Quanto uma leitura espera o player interno, que liga junto com o app. */
const START_WAIT = 10_000;

let running = false;
let starting: Promise<void> | null = null;

export function isNativeRunning(): boolean {
  return running;
}

export function setNativeRunning(value: boolean) {
  running = value;
}

/** Liga o player uma vez só, mesmo que peçam de novo enquanto ele ainda está ligando. */
export function startOnce(start: () => Promise<void>): Promise<void> {
  if (running) return Promise.resolve();
  if (!starting) {
    starting = start()
      .then(() => {
        running = true;
      })
      .finally(() => {
        starting = null;
      });
  }
  return starting;
}

type SessionRead = "me" | "library" | "playlist" | "playlist_tracks" | "album" | "track";

/** `null` quando a sessão não responde: quem chamou segue pela Web API. */
export async function sessionRead<T>(kind: SessionRead, id?: string): Promise<T | null> {
  if (starting) {
    await Promise.race([
      starting.catch(() => undefined),
      new Promise((resolve) => window.setTimeout(resolve, START_WAIT)),
    ]);
  }
  if (!running) return null;
  try {
    return await invoke<T>("native_read", { kind, id: id ?? null });
  } catch (err) {
    console.warn(`Leitura "${kind}" pela sessão falhou; tentando pela Web API.`, err);
    return null;
  }
}
