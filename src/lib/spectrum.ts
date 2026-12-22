import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { create } from "zustand";

export const BANDS = 32;

let bands: number[] = new Array(BANDS).fill(0);
let users = 0;
let unlisten: Array<() => void> = [];

export const useSpectrumStatus = create<{ error: string | null }>(() => ({ error: null }));

/** Últimas bandas recebidas do Rust (0..1). Lido a cada quadro pelos desenhos. */
export function getBands(): number[] {
  return bands;
}

function isTauri(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

async function begin() {
  useSpectrumStatus.setState({ error: null });
  const handlers = await Promise.all([
    listen<number[]>("spectrum", (event) => {
      bands = event.payload;
    }),
    listen<string>("spectrum-status", (event) => {
      useSpectrumStatus.setState({ error: event.payload });
    }),
  ]);
  if (users === 0) {
    handlers.forEach((fn) => fn());
    return;
  }
  unlisten = handlers;
  try {
    await invoke("start_spectrum");
  } catch (err) {
    useSpectrumStatus.setState({ error: err instanceof Error ? err.message : String(err) });
  }
}

function end() {
  unlisten.forEach((fn) => fn());
  unlisten = [];
  bands = new Array(BANDS).fill(0);
  void invoke("stop_spectrum").catch(() => undefined);
}

/**
 * Liga a captura do áudio enquanto `active`. Vários componentes podem pedir ao mesmo
 * tempo (barra do player e tela de reprodução): a captura é uma só.
 */
export function useSpectrumCapture(active: boolean) {
  useEffect(() => {
    if (!active) return;
    if (!isTauri()) {
      useSpectrumStatus.setState({ error: "O espectro funciona no app desktop." });
      return;
    }
    users += 1;
    if (users === 1) void begin();
    return () => {
      users -= 1;
      if (users === 0) end();
    };
  }, [active]);
}
