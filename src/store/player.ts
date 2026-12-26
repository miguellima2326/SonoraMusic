import { invoke } from "@tauri-apps/api/core";
import { NATIVE_DEVICE_NAME } from "../lib/native-player";
import { create } from "zustand";
import { audio } from "../lib/audio";
import { spotifyBlockedUntil } from "../lib/spotify-auth";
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

/** Intervalo normal entre consultas: cada uma gasta o limite de pedidos do app. */
const SYNC_REGULAR = 15_000;
/** Com o player interno tocando, os eventos dele avisam tudo: isto é só garantia. */
const SYNC_NATIVE = 60_000;
/** Logo depois de um comando, para confirmar o resultado. */
const SYNC_FAST = 3_000;
const FAST_WINDOW = 10_000;
/** Quanto esperar o aviso do player interno depois de um comando. */
const NATIVE_SETTLE = 8_000;
/** Passo do relógio local, que faz a barra andar entre as consultas. */
const TICK = 500;

let polling = false;
let spotifyPoll: number | null = null;
let ticker: number | null = null;
let lastTick = 0;
let fastUntil = 0;
/** Muda a cada comando ou evento: uma consulta que saiu antes disso já está velha. */
let changeSeq = 0;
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

/** Quem está tocando é o player interno? (pelos eventos dele e pelas consultas) */
let nativeActive = false;
/** A lista acabou no player interno: "continuar" não faz nada, tem que tocar de novo. */
let nativeEnded = false;
let settleTimer: number | null = null;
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
    // a pausa evita dezenas de pedidos num arraste só
    const viaWeb = () =>
      spotifyPlayer
        .setSpotifyVolume(next * 100)
        .finally(() => new Promise((resolve) => window.setTimeout(resolve, 300)));
    await (nativeActive
      ? invoke("native_set_volume", { volume: next }).catch(viaWeb)
      : viaWeb()
    ).catch(() => undefined);
  }
  sendingVolume = false;
}

function stopSpotifyPoll() {
  polling = false;
  if (spotifyPoll !== null) window.clearTimeout(spotifyPoll);
  if (ticker !== null) window.clearInterval(ticker);
  spotifyPoll = null;
  ticker = null;
}

async function syncSpotify() {
  const state = usePlayer.getState();
  if (!isSpotify(state.current())) {
    stopSpotifyPoll();
    return;
  }

  const seq = changeSeq;
  try {
    const playback = await spotifyPlayer.getPlaybackState();
    if (seq !== changeSeq || !polling) return;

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

function nextSyncDelay(): number {
  const now = Date.now();
  const regular = nativeActive ? SYNC_NATIVE : now < fastUntil ? SYNC_FAST : SYNC_REGULAR;
  // bloqueado pelo Spotify: só volta a perguntar quando o prazo acabar
  return Math.max(regular, spotifyBlockedUntil() - now + 500);
}

function scheduleSync(delay: number) {
  if (!polling) return;
  if (spotifyPoll !== null) window.clearTimeout(spotifyPoll);
  spotifyPoll = window.setTimeout(() => {
    spotifyPoll = null;
    void syncSpotify().finally(() => {
      // um comando pode ter marcado outra consulta enquanto esta respondia
      if (spotifyPoll === null) scheduleSync(nextSyncDelay());
    });
  }, Math.max(delay, spotifyBlockedUntil() - Date.now() + 500));
}

/** Faz a barra andar entre as consultas e percebe o fim da música. */
function advancePosition() {
  const now = Date.now();
  const elapsed = (now - lastTick) / 1000;
  lastTick = now;

  const state = usePlayer.getState();
  if (!isSpotify(state.current())) {
    stopSpotifyPoll();
    return;
  }
  if (!state.playing || state.buffering) return;

  const { position, duration } = state;
  const next = position + elapsed;
  if (duration <= 0 || next < duration) {
    usePlayer.setState({ position: next });
  } else if (position < duration) {
    usePlayer.setState({ position: duration });
    if (!nativeActive) syncSoon(); // qual é a próxima?
  }
}

function startSpotifyPoll() {
  stopSpotifyPoll();
  changeSeq += 1;
  polling = true;
  lastTick = Date.now();
  ticker = window.setInterval(advancePosition, TICK);
  scheduleSync(SYNC_FAST);
}

/** Depois de um comando: confirma logo e segue de perto por alguns segundos. */
function syncSoon() {
  changeSeq += 1;
  fastUntil = Date.now() + FAST_WINDOW;
  scheduleSync(nativeActive ? SYNC_FAST : 450);
}

/** Depois de um comando pela Web API confirma o resultado; o player interno avisa sozinho. */
function confirmCommand(native: boolean) {
  if (!native) syncSoon();
}

/** O player interno avisa quando a música começa. Se não avisar, pergunta ao Spotify. */
function awaitNativeEvent() {
  if (settleTimer !== null) window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    settleTimer = null;
    if (!polling || !usePlayer.getState().buffering) return;
    usePlayer.setState({ buffering: false });
    syncSoon();
  }, NATIVE_SETTLE);
}

const SPOTIFY_REPEAT: Record<RepeatMode, spotifyPlayer.SpotifyRepeat> = {
  off: "off",
  all: "context",
  one: "track",
};

export interface NativePlayerEvent {
  kind: "loading" | "playing" | "paused" | "position" | "stopped";
  uri: string;
  position_ms: number;
}

/** O player interno avisou o que está fazendo: não precisa perguntar ao Spotify. */
export function applyNativeEvent(event: NativePlayerEvent) {
  const state = usePlayer.getState();
  if (!polling || !isSpotify(state.current())) return;

  const index =
    state.queue[state.index]?.uri === event.uri
      ? state.index
      : state.queue.findIndex((track) => track.uri === event.uri);
  const known = index >= 0;

  if (event.kind === "paused" || event.kind === "stopped") {
    if (!nativeActive) return;
    nativeEnded = event.kind === "stopped";
    changeSeq += 1;
    usePlayer.setState({
      playing: false,
      buffering: false,
      ...(event.kind === "paused" ? { position: event.position_ms / 1000 } : {}),
      ...(event.kind === "paused" && known ? { index } : {}),
    });
    // Se não foi pausado por aqui, pode ter sido uma troca de dispositivo: confere.
    if (state.playing) syncSoon();
    return;
  }

  nativeActive = true;
  nativeEnded = false;
  changeSeq += 1;

  const track = known ? state.queue[index] : undefined;

  usePlayer.setState({
    position: event.position_ms / 1000,
    ...(known ? { index } : {}),
    ...(track?.duration && index !== state.index ? { duration: track.duration } : {}),
    ...(event.kind === "loading" ? { buffering: true } : {}),
    ...(event.kind === "playing" ? { playing: true, buffering: false } : {}),
  });

  if (event.kind !== "playing") return;
  if (known) {
    recordRecent(track);
    scheduleSync(SYNC_NATIVE);
  } else {
    // música fora da lista (rádio, fila do Spotify): os dados vêm da consulta
    scheduleSync(450);
  }
}

/** O player interno parou ou caiu: volta a acompanhar pela Web API. */
export function nativePlayerGone() {
  if (!nativeActive) return;
  nativeActive = false;
  nativeEnded = false;
  syncSoon();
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
        .playUris(uris, Math.min(startIndex, uris.length - 1), {
          shuffle: get().shuffle,
          repeat: SPOTIFY_REPEAT[get().repeat],
        })
        .then((native) => {
          if (native) {
            nativeActive = true;
            nativeEnded = false;
            scheduleSync(SYNC_NATIVE);
            awaitNativeEvent();
            return;
          }
          nativeActive = false; // a consulta logo abaixo diz quem está tocando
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
    if (wasSpotify) void spotifyPlayer.pausePlayback(nativeActive).catch(() => undefined);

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
      if (next && nativeActive && nativeEnded) {
        get().playQueue(state.queue, state.index);
        return;
      }
      set({ playing: next });
      const call = next
        ? spotifyPlayer.resumePlayback(nativeActive)
        : spotifyPlayer.pausePlayback(nativeActive);
      void call.then(confirmCommand).catch((error: unknown) => {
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
        .nextTrack(nativeActive)
        .then((native) => (native ? awaitNativeEvent() : syncSoon()))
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
        .prevTrack(nativeActive)
        .then((native) => (native ? awaitNativeEvent() : syncSoon()))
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
        .seekTo(seconds * 1000, nativeActive)
        .then(confirmCommand)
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
    changeSeq += 1;
    set({ shuffle });

    if (isSpotify(state.current())) {
      void spotifyPlayer.setSpotifyShuffle(shuffle, nativeActive).catch((error: unknown) => {
        set({ shuffle: !shuffle, error: messageOf(error) });
      });
    }
  },

  cycleRepeat() {
    const order: RepeatMode[] = ["off", "all", "one"];
    const repeat = order[(order.indexOf(get().repeat) + 1) % order.length];
    changeSeq += 1;
    set({ repeat });

    if (isSpotify(get().current())) {
      void spotifyPlayer.setSpotifyRepeat(SPOTIFY_REPEAT[repeat], nativeActive).catch(() => undefined);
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
      .catch(() => {
        // falhou (sem rede, bloqueio): deixa perguntar de novo depois
        for (const uri of uris) likedAsked.delete(uri);
      });
  },

  clearFavorites() {
    saveFavorites([]);
    set({ favorites: [] });
  },
}));
