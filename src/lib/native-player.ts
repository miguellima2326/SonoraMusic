import { invoke } from "@tauri-apps/api/core";
import { getPlaybackToken, hasPlaybackAuth, loginPlayback } from "./playback-auth";
import { nativePlayerGone, usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import { setNativeRunning, startOnce } from "./native-session";
import { spotifyBlockedUntil } from "./spotify-auth";
import { getDevices } from "./spotify-player";

/** Nome do dispositivo Spotify Connect criado pelo player interno. */
export const NATIVE_DEVICE_NAME = "Sonora";

export function markNativeStopped() {
  setNativeRunning(false);
  nativePlayerGone();
}

async function waitForDevice(timeoutMs = 8000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const devices = await getDevices();
      if (devices.some((device) => device.id && device.name.startsWith(NATIVE_DEVICE_NAME))) {
        return true;
      }
    } catch {
      /* ainda propagando no Connect: tenta de novo */
    }
    // Pedidos bloqueados: não dá para confirmar, mas o player já conectou e toca direto.
    if (spotifyBlockedUntil() > Date.now()) return true;
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
  }
  return false;
}

/** O player interno liga já com o volume do controle (o padrão dele é 50%). */
function startPlayer(accessToken: string): Promise<string> {
  const { volume, muted } = usePlayer.getState();
  return invoke<string>("start_native_player", {
    accessToken,
    device: useSettings.getState().audioDevice,
    volume: muted ? 0 : volume,
  });
}

/** Autoriza (se preciso) e inicia o player interno; espera aparecer no Connect. */
export async function enableNativePlayback(): Promise<string> {
  if (!hasPlaybackAuth()) await loginPlayback();
  const token = await getPlaybackToken();
  const name = await startPlayer(token);
  setNativeRunning(true);
  const ready = await waitForDevice();
  if (!ready) {
    await disableNativePlayback();
    throw new Error(
      "O player interno iniciou, mas o dispositivo “Sonora” ainda não apareceu no Spotify Connect. Verifique a internet e tente tocar de novo.",
    );
  }
  return name;
}

/** Inicia o player interno com o token de reprodução já autorizado. */
export function ensureNativeStarted(): Promise<void> {
  return startOnce(async () => {
    const token = await getPlaybackToken();
    await startPlayer(token);
  });
}

export async function disableNativePlayback(): Promise<void> {
  try {
    await invoke("stop_native_player");
  } catch {
    /* player já parado */
  } finally {
    markNativeStopped();
  }
}

/** Reinicia o player interno (por exemplo, ao trocar a saída de áudio). */
export async function restartNativePlayback(): Promise<void> {
  await disableNativePlayback();
  await ensureNativeStarted();
}
