import { create } from "zustand";
import type { Track } from "../types";

export const THEME_MODES = [
  "system",
  "dark",
  "light",
  "black",
  "tokyo",
  "mocha",
  "rose",
  "gruvbox",
  "nord",
  "dracula",
  "forest",
] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
export type TopRange = "short_term" | "medium_term" | "long_term";

const STORAGE_KEY = "sonora:settings";
const HISTORY_LIMIT = 8;
const RECENT_LIMIT = 30;

export interface PlayedEntry {
  track: Track;
  count: number;
  lastPlayed: number;
}

export const ACCENT_PRESETS: { name: string; value: string }[] = [
  { name: "Âmbar", value: "#e5a23c" },
  { name: "Roxo", value: "#8b5cf6" },
  { name: "Spotify", value: "#1db954" },
  { name: "Ciano", value: "#22d3ee" },
  { name: "Rosa", value: "#ec4899" },
  { name: "Laranja", value: "#f97316" },
  { name: "Vermelho", value: "#ef4444" },
];

interface PersistedSettings {
  theme: ThemeMode;
  accent: string;
  accentFromArt: boolean;
  transparent: boolean;
  /** quanto o fundo aparece no modo transparente, em % */
  transparency: number;
  compactRows: boolean;
  closeToTray: boolean;
  keepAwake: boolean;
  audioDevice: string | null;
  startHidden: boolean;
  spectrumBar: boolean;
  preferredDeviceId: string | null;
  nativePlayback: boolean;
  topRange: TopRange;
  lyricsOpen: boolean;
  queueOpen: boolean;
  searchHistory: string[];
  recent: Track[];
  plays: PlayedEntry[];
}

const DEFAULTS: PersistedSettings = {
  theme: "system",
  accent: "#e5a23c",
  accentFromArt: false,
  transparent: false,
  transparency: 35,
  compactRows: false,
  closeToTray: true,
  keepAwake: true,
  audioDevice: null,
  startHidden: true,
  spectrumBar: true,
  preferredDeviceId: null,
  nativePlayback: false,
  topRange: "short_term",
  lyricsOpen: false,
  queueOpen: false,
  searchHistory: [],
  recent: [],
  plays: [],
};

// troca uma única vez o roxo que era o padrão antigo; quem escolher roxo depois continua com ele
function migrateAccent(saved: unknown): string {
  const done = window.localStorage.getItem("sonora:paleta-3");
  window.localStorage.setItem("sonora:paleta-3", "1");
  if (typeof saved !== "string") return DEFAULTS.accent;
  if (done || saved !== "#8b5cf6") return saved;
  // grava já a troca, senão o roxo volta na próxima abertura
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (raw) {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...JSON.parse(raw), accent: DEFAULTS.accent }),
    );
  }
  return DEFAULTS.accent;
}

function load(): PersistedSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
    return {
      theme:
        THEME_MODES.includes(parsed.theme as ThemeMode)
          ? (parsed.theme as ThemeMode)
          : DEFAULTS.theme,
      accent: migrateAccent(parsed.accent),
      accentFromArt: Boolean(parsed.accentFromArt),
      transparent: Boolean(parsed.transparent),
      transparency:
        typeof parsed.transparency === "number"
          ? Math.min(80, Math.max(5, parsed.transparency))
          : DEFAULTS.transparency,
      compactRows: Boolean(parsed.compactRows),
      closeToTray: parsed.closeToTray !== false,
      keepAwake: parsed.keepAwake !== false,
      audioDevice: typeof parsed.audioDevice === "string" ? parsed.audioDevice : null,
      startHidden: parsed.startHidden !== false,
      spectrumBar: parsed.spectrumBar !== false,
      preferredDeviceId:
        typeof parsed.preferredDeviceId === "string" ? parsed.preferredDeviceId : null,
      nativePlayback: Boolean(parsed.nativePlayback),
      topRange:
        parsed.topRange === "short_term" ||
        parsed.topRange === "medium_term" ||
        parsed.topRange === "long_term"
          ? parsed.topRange
          : DEFAULTS.topRange,
      lyricsOpen: Boolean(parsed.lyricsOpen),
      queueOpen: Boolean(parsed.queueOpen),
      searchHistory: Array.isArray(parsed.searchHistory)
        ? parsed.searchHistory.filter((item): item is string => typeof item === "string")
        : [],
      recent: Array.isArray(parsed.recent) ? (parsed.recent as Track[]) : [],
      plays: Array.isArray(parsed.plays) ? (parsed.plays as PlayedEntry[]) : [],
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function persist(state: PersistedSettings) {
  try {
    const snapshot: PersistedSettings = {
      theme: state.theme,
      accent: state.accent,
      accentFromArt: state.accentFromArt,
      transparent: state.transparent,
      transparency: state.transparency,
      compactRows: state.compactRows,
      closeToTray: state.closeToTray,
      keepAwake: state.keepAwake,
      audioDevice: state.audioDevice,
      startHidden: state.startHidden,
      spectrumBar: state.spectrumBar,
      preferredDeviceId: state.preferredDeviceId,
      nativePlayback: state.nativePlayback,
      topRange: state.topRange,
      lyricsOpen: state.lyricsOpen,
      queueOpen: state.queueOpen,
      searchHistory: state.searchHistory,
      recent: state.recent,
      plays: state.plays,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    /* sem armazenamento disponível */
  }
}

interface SettingsState extends PersistedSettings {
  nowPlayingOpen: boolean;
  panelTab: "queue" | "recent";
  lyricsFull: boolean;
  sleepTimerEndsAt: number | null;

  setTheme(theme: ThemeMode): void;
  setAccent(accent: string): void;
  setAccentFromArt(value: boolean): void;
  setTransparent(value: boolean): void;
  setTransparency(value: number): void;
  setSpectrumBar(value: boolean): void;
  setAudioDevice(value: string | null): void;
  setKeepAwake(value: boolean): void;
  setStartHidden(value: boolean): void;
  setCloseToTray(value: boolean): void;
  setCompactRows(value: boolean): void;
  setPreferredDevice(id: string | null): void;
  setNativePlayback(value: boolean): void;
  setTopRange(range: TopRange): void;
  toggleNowPlaying(): void;
  closeNowPlaying(): void;
  setSleepTimer(minutes: number | null): void;
  toggleLyrics(): void;
  setPanelTab(tab: "queue" | "recent" | "lyrics"): void;
  toggleLyricsFull(force?: boolean): void;
  toggleQueue(): void;
  closePanels(): void;
  addSearchHistory(term: string): void;
  removeSearchHistory(term: string): void;
  clearSearchHistory(): void;
  pushRecent(track: Track): void;
  clearRecent(): void;
  recordPlay(track: Track): void;
  clearPlays(): void;
}

export const useSettings = create<SettingsState>((set, get) => {
  const update = (patch: Partial<PersistedSettings>) => {
    set(patch);
    persist({ ...get(), ...patch });
  };

  return {
    ...load(),
    nowPlayingOpen: false,
    panelTab: "queue",
    lyricsFull: false,
    sleepTimerEndsAt: null,

    setTheme(theme) {
      update({ theme });
    },

    setAccent(accent) {
      update({ accent });
    },

    setTransparent(value) {
      update({ transparent: value });
    },

    setTransparency(value) {
      update({ transparency: value });
    },

    setAccentFromArt(value) {
      update({ accentFromArt: value });
    },

    setSpectrumBar(spectrumBar) {
      update({ spectrumBar });
    },

    setAudioDevice(audioDevice) {
      update({ audioDevice });
    },

    setKeepAwake(keepAwake) {
      update({ keepAwake });
    },

    setStartHidden(startHidden) {
      update({ startHidden });
    },

    setCloseToTray(closeToTray) {
      update({ closeToTray });
    },

    setCompactRows(value) {
      update({ compactRows: value });
    },

    setPreferredDevice(preferredDeviceId) {
      update({ preferredDeviceId });
    },

    setNativePlayback(nativePlayback) {
      update({ nativePlayback });
    },

    setTopRange(topRange) {
      update({ topRange });
    },

    toggleNowPlaying() {
      set({ nowPlayingOpen: !get().nowPlayingOpen });
    },

    closeNowPlaying() {
      set({ nowPlayingOpen: false });
    },

    setSleepTimer(minutes) {
      set({
        sleepTimerEndsAt: minutes === null ? null : Date.now() + minutes * 60_000,
      });
    },

    toggleLyrics() {
      const open = !get().lyricsOpen;
      update({ lyricsOpen: open, queueOpen: false });
    },

    toggleQueue() {
      const open = !get().queueOpen;
      update({ queueOpen: open, lyricsOpen: false });
    },

    setPanelTab(tab) {
      if (tab === "lyrics") update({ lyricsOpen: true, queueOpen: false });
      else {
        set({ panelTab: tab });
        update({ queueOpen: true, lyricsOpen: false });
      }
    },

    toggleLyricsFull(force) {
      set({ lyricsFull: force ?? !get().lyricsFull });
    },

    closePanels() {
      update({ lyricsOpen: false, queueOpen: false });
    },

    addSearchHistory(term) {
      const clean = term.trim();
      if (clean.length < 2) return;
      const rest = get().searchHistory.filter(
        (item) => item.toLowerCase() !== clean.toLowerCase(),
      );
      update({ searchHistory: [clean, ...rest].slice(0, HISTORY_LIMIT) });
    },

    removeSearchHistory(term) {
      update({ searchHistory: get().searchHistory.filter((item) => item !== term) });
    },

    clearSearchHistory() {
      update({ searchHistory: [] });
    },

    pushRecent(track) {
      const rest = get().recent.filter((item) => item.id !== track.id);
      update({ recent: [track, ...rest].slice(0, RECENT_LIMIT) });
    },

    clearRecent() {
      update({ recent: [] });
    },

    recordPlay(track) {
      const now = Date.now();
      const plays = get().plays;
      const existing = plays.find((entry) => entry.track.id === track.id);
      const next: PlayedEntry[] = existing
        ? plays.map((entry) =>
            entry.track.id === track.id
              ? { ...entry, track, count: entry.count + 1, lastPlayed: now }
              : entry,
          )
        : [{ track, count: 1, lastPlayed: now }, ...plays].slice(0, 200);
      update({ plays: next });
    },

    clearPlays() {
      update({ plays: [] });
    },
  };
});
