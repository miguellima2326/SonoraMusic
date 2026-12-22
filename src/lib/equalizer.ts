import { invoke } from "@tauri-apps/api/core";

export const EQ_BANDS = ["60", "170", "310", "600", "1k", "3k", "6k", "12k", "14k", "16k"];

export interface EqState {
  on: boolean;
  preamp: number;
  bands: number[];
}

export const EQ_PRESETS: Record<string, number[]> = {
  Plano: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "Mais graves": [6, 5, 3, 1, 0, 0, 0, 0, 0, 0],
  "Mais agudos": [0, 0, 0, 0, 0, 1, 3, 5, 6, 6],
  Vocal: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
  Rock: [5, 3, -1, -2, -1, 2, 4, 5, 5, 5],
  Eletrônica: [6, 5, 1, 0, -2, 2, 1, 1, 5, 6],
  Acústico: [4, 4, 3, 1, 1, 1, 3, 3, 3, 2],
};

const KEY = "sonora:eq";
const FLAT: EqState = { on: false, preamp: 0, bands: Array(10).fill(0) };

export function loadEq(): EqState {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<EqState> | null;
    if (parsed && Array.isArray(parsed.bands) && parsed.bands.length === 10) {
      return {
        on: Boolean(parsed.on),
        preamp: Number(parsed.preamp) || 0,
        bands: parsed.bands.map((n) => Number(n) || 0),
      };
    }
  } catch {
    /* usa o padrão */
  }
  return { ...FLAT, bands: [...FLAT.bands] };
}

/** Salva e manda os ajustes para o player interno. */
export function applyEq(state: EqState): void {
  localStorage.setItem(KEY, JSON.stringify(state));
  if (!("__TAURI_INTERNALS__" in window)) return;
  void invoke("set_equalizer", { on: state.on, preamp: state.preamp, bands: state.bands }).catch(
    () => undefined,
  );
}
