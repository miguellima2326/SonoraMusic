import { create } from "zustand";
import { audio } from "../lib/audio";
import type { Track } from "../types";

export type RepeatMode = "off" | "all" | "one";

const FAV_KEY = "sonora:favorites";

function loadFavorites(): Track[] {
  try {
    const raw = window.localStorage.getItem(FAV_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Track[]) : [];
  } catch {
    return [];
  }
}

function saveFavorites(favorites: Track[]) {
  try {
    window.localStorage.setItem(FAV_KEY, JSON.stringify(favorites));
  } catch {
    /* armazenamento indisponível: segue sem persistir */
  }
}

function updateMediaSession(track: Track) {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      artwork: track.artwork ? [{ src: track.artwork }] : [],
    });
  } catch {
    /* WebView sem suporte a Media Session */
  }
}

interface PlayerState {
  queue: Track[];
  index: number;
  playing: boolean;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  position: number;
  duration: number;
  buffering: boolean;
  favorites: Track[];

  current(): Track | undefined;
  playQueue(tracks: Track[], startIndex?: number): void;
  toggle(): void;
  next(auto?: boolean): void;
  prev(): void;
  seek(seconds: number): void;
  setVolume(volume: number): void;
  toggleMute(): void;
  toggleShuffle(): void;
  cycleRepeat(): void;
  setPosition(position: number): void;
  setDuration(duration: number): void;
  setBuffering(buffering: boolean): void;
  setPlaying(playing: boolean): void;
  toggleFavorite(track: Track): void;
  isFavorite(id: string): boolean;
}

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [],
  index: -1,
  playing: false,
  volume: 0.9,
  muted: false,
  shuffle: false,
  repeat: "off",
  position: 0,
  duration: 0,
  buffering: false,
  favorites: loadFavorites(),

  current() {
    const { queue, index } = get();
    return index >= 0 && index < queue.length ? queue[index] : undefined;
  },

  playQueue(tracks, startIndex = 0) {
    const track = tracks[startIndex];
    if (!track) return;

    set({
      queue: tracks,
      index: startIndex,
      playing: true,
      position: 0,
      duration: track.duration ?? 0,
      buffering: true,
    });

    audio.src = track.streamUrl;
    audio.volume = get().muted ? 0 : get().volume;
    updateMediaSession(track);

    void audio.play().catch(() => {
      // autoplay bloqueado ou stream fora do ar
      set({ playing: false, buffering: false });
    });
  },

  toggle() {
    const { playing, index } = get();
    if (index < 0) return;

    if (playing) {
      audio.pause();
      set({ playing: false });
      return;
    }

    void audio
      .play()
      .then(() => set({ playing: true }))
      .catch(() => set({ playing: false }));
  },

  next(auto = false) {
    const { queue, index, shuffle, repeat } = get();
    if (queue.length === 0 || index < 0) return;

    if (auto && repeat === "one") {
      audio.currentTime = 0;
      void audio.play();
      return;
    }

    if (shuffle && queue.length > 1) {
      let candidate = index;
      while (candidate === index) {
        candidate = Math.floor(Math.random() * queue.length);
      }
      get().playQueue(queue, candidate);
      return;
    }

    const nextIndex = index + 1;
    if (nextIndex >= queue.length) {
      if (repeat === "all") {
        get().playQueue(queue, 0);
      } else {
        audio.pause();
        set({ playing: false, position: 0 });
      }
      return;
    }

    get().playQueue(queue, nextIndex);
  },

  prev() {
    const { queue, index, position } = get();
    if (queue.length === 0 || index < 0) return;

    if (position > 3) {
      get().seek(0);
      return;
    }

    get().playQueue(queue, index - 1 < 0 ? queue.length - 1 : index - 1);
  },

  seek(seconds) {
    if (get().index < 0) return;
    const limit = audio.duration;
    const target = Number.isFinite(limit) && limit > 0 ? Math.min(seconds, limit) : seconds;
    try {
      audio.currentTime = target;
      set({ position: target });
    } catch {
      /* elemento ainda sem metadados */
    }
  },

  setVolume(volume) {
    const next = Math.min(1, Math.max(0, volume));
    audio.volume = next;
    audio.muted = false;
    set({ volume: next, muted: false });
  },

  toggleMute() {
    const muted = !get().muted;
    audio.muted = muted;
    set({ muted });
  },

  toggleShuffle() {
    set({ shuffle: !get().shuffle });
  },

  cycleRepeat() {
    const order: RepeatMode[] = ["off", "all", "one"];
    const nextMode = order[(order.indexOf(get().repeat) + 1) % order.length];
    set({ repeat: nextMode });
  },

  setPosition(position) {
    set({ position });
  },

  setDuration(duration) {
    if (Number.isFinite(duration) && duration > 0) set({ duration });
  },

  setBuffering(buffering) {
    set({ buffering });
  },

  setPlaying(playing) {
    set({ playing });
  },

  toggleFavorite(track) {
    const exists = get().favorites.some((item) => item.id === track.id);
    const favorites = exists
      ? get().favorites.filter((item) => item.id !== track.id)
      : [track, ...get().favorites];
    saveFavorites(favorites);
    set({ favorites });
  },

  isFavorite(id) {
    return get().favorites.some((item) => item.id === id);
  },
}));
