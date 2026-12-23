import { invoke } from "@tauri-apps/api/core";
import { NATIVE_DEVICE_NAME } from "../lib/native-player";
import { create } from "zustand";
import { audio } from "../lib/audio";
import * as spotifyPlayer from "../lib/spotify-player";
import type { Track } from "../types";
import { useSettings } from "./settings";

export type RepeatMode = "off" | "all" | "one";

const FAV_KEY = "sonora:favorites";
const SPOTIFY_QUEUE_LIMIT = 100;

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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isSpotify(track: Track | undefined): boolean {
  return track?.source === "spotify";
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
  /** O que o Spotify diz estar curtido, por URI. */
  liked: Record<string, boolean>;
  error: string | null;
  notice: string | null;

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
  setError(error: string | null): void;
  setNotice(notice: string | null): void;
  toggleFavorite(track: Track): void;
  loadLiked(tracks: Track[]): void;
  clearFavorites(): void;
}

/* ---------- sincronização com o Spotify Connect ---------- */

let spotifyPoll: number | null = null;
// URIs já perguntadas ao Spotify (evita repetir a chamada a cada render).
const likedAsked = new Set<string>();
let lastRecordedUri: string | null = null;

function recordRecent(track: Track | undefined) {
  if (!track || track.source !== "spotify" || !track.uri) return;
  if (lastRecordedUri === track.uri) return;
  lastRecordedUri = track.uri;
  queueMicrotask(() => {
    useSettings.getState().pushRecent(track);
    useSettings.getState().recordPlay(track);
  });
}

/** Quem está tocando é o player interno? (atualizado pelo poll) */
let nativeActive = false;
let pendingVolume: number | null = null;
let sendingVolume = false;

/**
 * Manda o volume enquanto o controle é arrastado: um pedido por vez e só o valor
 * mais recente. No player interno vai direto, sem a Web API.
 */
async function pushSpotifyVolume(volume: number) {
  pendingVolume = volume;
  if (sendingVolume) return;
  sendingVolume = true;
  while (pendingVolume !== null) {
    const next: number = pendingVolume;
    pendingVolume = null;
    const viaWeb = () => spotifyPlayer.setSpotifyVolume(next * 100);
    await (nativeActive
      ? invoke("native_set_volume", { volume: next }).catch(viaWeb)
      : viaWeb()
    ).catch(() => undefined);
  }
  sendingVolume = false;
}

function stopSpotifyPoll() {
  if (spotifyPoll !== null) {
    window.clearInterval(spotifyPoll);
    spotifyPoll = null;
  }
}

async function syncSpotify() {
  const state = usePlayer.getState();
  if (!isSpotify(state.current())) {
    stopSpotifyPoll();
    return;
  }

  try {
    const playback = await spotifyPlayer.getPlaybackState();

    if (!playback) {
      // 204: nenhum dispositivo ativo
      usePlayer.setState({ playing: false, buffering: false });
      return;
    }

    nativeActive = playback.device?.name.startsWith(NATIVE_DEVICE_NAME) ?? false;

    const uri = playback.item?.uri;
    let index = state.index;
    if (uri) {
      const found = state.queue.findIndex((track) => track.uri === uri);
      if (found >= 0) index = found;
    }

    if (playback.is_playing || index >= 0) {
      recordRecent(state.queue[index]);
    }

    usePlayer.setState({
      index,
      playing: playback.is_playing,
      position: (playback.progress_ms ?? 0) / 1000,
      duration: playback.item?.duration_ms
        ? playback.item.duration_ms / 1000
        : state.duration,
      buffering: false,
      shuffle: playback.shuffle_state ?? state.shuffle,
      repeat:
        playback.repeat_state === "track"
          ? "one"
          : playback.repeat_state === "context"
            ? "all"
            : playback.repeat_state
              ? "off"
              : state.repeat,
    });
  } catch {
    /* erro transitório: tenta de novo no próximo tick */
  }
}

function startSpotifyPoll() {
  stopSpotifyPoll();
  spotifyPoll = window.setInterval(() => void syncSpotify(), 1500);
}

function syncSoon() {
  window.setTimeout(() => void syncSpotify(), 450);
}

/** Coração aceso: o Spotify manda; sem resposta dele, vale a lista local. */
export function isLiked(
  state: Pick<PlayerState, "favorites" | "liked">,
  track: Track,
): boolean {
  const remote = track.uri ? state.liked[track.uri] : undefined;
  return remote ?? state.favorites.some((item) => item.id === track.id);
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
  liked: {},
  error: null,
  notice: null,

  current() {
    const { queue, index } = get();
    return index >= 0 && index < queue.length ? queue[index] : undefined;
  },

  playQueue(tracks, startIndex = 0) {
    const track = tracks[startIndex];
    if (!track) return;

    updateMediaSession(track);

    if (isSpotify(track)) {
      audio.pause();

      const uris = tracks
        .slice(0, SPOTIFY_QUEUE_LIMIT)
        .map((item) => item.uri)
        .filter((uri): uri is string => Boolean(uri));

      set({
        queue: tracks,
        index: startIndex,
        playing: true,
        position: 0,
        duration: track.duration ?? 0,
        buffering: true,
        error: null,
      });

      recordRecent(track);
      startSpotifyPoll();

      void spotifyPlayer
        .playUris(uris, Math.min(startIndex, uris.length - 1))
        .then(() => {
          set({ buffering: false });
          syncSoon();
        })
        .catch((error: unknown) => {
          stopSpotifyPoll();
          set({ playing: false, buffering: false, error: messageOf(error) });
        });
      return;
    }

    // tocando algo local/Audius/rádio: para o Spotify se estava mandando nele
    const wasSpotify = isSpotify(get().current());
    stopSpotifyPoll();
    if (wasSpotify) void spotifyPlayer.pausePlayback().catch(() => undefined);

    set({
      queue: tracks,
      index: startIndex,
      playing: true,
      position: 0,
      duration: track.duration ?? 0,
      buffering: true,
      error: null,
    });

    audio.src = track.streamUrl;
    audio.volume = get().muted ? 0 : get().volume;

    void audio.play().catch(() => {
      // autoplay bloqueado ou stream fora do ar
      set({ playing: false, buffering: false });
    });
  },

  toggle() {
    const state = get();
    const track = state.current();
    if (!track) return;

    if (isSpotify(track)) {
      const next = !state.playing;
      set({ playing: next });
      const call = next ? spotifyPlayer.resumePlayback() : spotifyPlayer.pausePlayback();
      void call.catch((error: unknown) => {
        set({ playing: !next, error: messageOf(error) });
      });
      return;
    }

    if (state.playing) {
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
    const state = get();
    const { queue, index, shuffle, repeat } = state;
    if (queue.length === 0 || index < 0) return;

    if (isSpotify(state.current())) {
      if (auto && repeat === "one") {
        get().seek(0);
        return;
      }
      set({ buffering: true });
      void spotifyPlayer
        .nextTrack()
        .then(syncSoon)
        .catch((error: unknown) => set({ buffering: false, error: messageOf(error) }));
      return;
    }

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
    const state = get();
    const { queue, index, position } = state;
    if (queue.length === 0 || index < 0) return;

    if (isSpotify(state.current())) {
      if (position > 3) {
        get().seek(0);
        return;
      }
      set({ buffering: true });
      void spotifyPlayer
        .prevTrack()
        .then(syncSoon)
        .catch((error: unknown) => set({ buffering: false, error: messageOf(error) }));
      return;
    }

    if (position > 3) {
      get().seek(0);
      return;
    }

    get().playQueue(queue, index - 1 < 0 ? queue.length - 1 : index - 1);
  },

  seek(seconds) {
    const state = get();
    if (state.index < 0) return;

    if (isSpotify(state.current())) {
      set({ position: seconds });
      void spotifyPlayer
        .seekTo(seconds * 1000)
        .catch((error: unknown) => set({ error: messageOf(error) }));
      return;
    }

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

    if (isSpotify(get().current())) {
      set({ volume: next, muted: false });
      void pushSpotifyVolume(next);
      return;
    }

    audio.volume = next;
    audio.muted = false;
    set({ volume: next, muted: false });
  },

  toggleMute() {
    const state = get();
    const muted = !state.muted;

    if (isSpotify(state.current())) {
      set({ muted });
      void pushSpotifyVolume(muted ? 0 : state.volume);
      return;
    }

    audio.muted = muted;
    set({ muted });
  },

  toggleShuffle() {
    const state = get();
    const shuffle = !state.shuffle;
    set({ shuffle });

    if (isSpotify(state.current())) {
      void spotifyPlayer.setSpotifyShuffle(shuffle).catch((error: unknown) => {
        set({ shuffle: !shuffle, error: messageOf(error) });
      });
    }
  },

  cycleRepeat() {
    const order: RepeatMode[] = ["off", "all", "one"];
    const repeat = order[(order.indexOf(get().repeat) + 1) % order.length];
    set({ repeat });

    if (isSpotify(get().current())) {
      const apiState = repeat === "one" ? "track" : repeat === "all" ? "context" : "off";
      void spotifyPlayer.setSpotifyRepeat(apiState).catch(() => undefined);
    }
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

  setError(error) {
    set({ error });
  },

  setNotice(notice) {
    set({ notice });
  },

  toggleFavorite(track) {
    const liked = !isLiked(get(), track);

    const apply = (value: boolean) => {
      const others = get().favorites.filter((item) => item.id !== track.id);
      const favorites = value ? [track, ...others] : others;
      saveFavorites(favorites);
      set({ favorites });
      if (track.uri) set({ liked: { ...get().liked, [track.uri]: value } });
    };

    apply(liked);

    if (isSpotify(track) && track.uri) {
      // Se o Spotify recusar, a favorita local fica e o erro aparece na tela.
      void spotifyPlayer.setLiked(track.uri, liked).catch((error: unknown) => {
        set({ error: messageOf(error) });
      });
    }
  },

  loadLiked(tracks) {
    const known = get().liked;
    const uris = tracks
      .filter((track) => isSpotify(track))
      .map((track) => track.uri)
      .filter((uri): uri is string => Boolean(uri) && !(uri! in known) && !likedAsked.has(uri!));
    if (uris.length === 0) return;

    for (const uri of uris) likedAsked.add(uri);
    void spotifyPlayer
      .likedState(uris)
      .then((result) => set({ liked: { ...get().liked, ...result } }))
      .catch(() => undefined);
  },

  clearFavorites() {
    saveFavorites([]);
    set({ favorites: [] });
  },
}));
