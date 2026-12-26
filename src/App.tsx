import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { CardGrid } from "./components/CardGrid";
import { CoverViewer } from "./components/CoverViewer";
import { Cover } from "./components/Cover";
import {
  BackIcon,
  CloseIcon,
  ExpandIcon,
  ForwardIcon,
  GearIcon,
  PlayIcon,
  SearchIcon,
  ShuffleIcon,
  SpectrumIcon,
} from "./components/Icons";
import { HomeShelves } from "./components/HomeShelves";
import { LyricsFullscreen } from "./components/LyricsFullscreen";
import { NowPlaying } from "./components/NowPlaying";
import { PlayerBar } from "./components/PlayerBar";
import { SidePanel } from "./components/SidePanel";
import { Empty, Loader, Section } from "./components/Section";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { SpotifyView } from "./components/SpotifyView";
import { TrackList } from "./components/TrackList";
import { applyAccent, extractAccent } from "./lib/accent";
import { audio } from "./lib/audio";
import { ensureNativeStarted, markNativeStopped } from "./lib/native-player";
import {
  artistAlbums,
  type AlbumGroup,
  artistTopTracks,
  getAlbum,
  getArtist,
  getPlaylist,
  getTrack,
  playlistTracks,
  playlists as fetchPlaylists,
  savedAlbums,
  createPlaylist,
  moveInPlaylist,
  myUserId,
  removeFromPlaylist,
  setLiked,
  likedState,
  showEpisodes,
  type SpotifyShow,
  searchAll,
  topTracks,
  type SearchAllResult,
  type SpotifyAlbum,
  type SpotifyArtist,
  type SpotifyPlaylist,
} from "./lib/spotify-player";
import { spotifyConnected } from "./providers/spotify";
import { applyNativeEvent, usePlayer, type NativePlayerEvent } from "./store/player";
import { useSettings, type TopRange } from "./store/settings";
import type { Album, Track } from "./types";

export type ViewKind =
  | "home"
  | "search"
  | "favorites"
  | "album"
  | "artist"
  | "spotify"
  | "settings";

const EMPTY_RESULTS: SearchAllResult = { tracks: [], albums: [], playlists: [], artists: [], shows: [], episodes: [] };

type SearchFilter = "all" | "tracks" | "albums" | "artists" | "playlists" | "podcasts";

const SEARCH_FILTERS: { value: SearchFilter; label: string }[] = [
  { value: "all", label: "Tudo" },
  { value: "tracks", label: "Músicas" },
  { value: "albums", label: "Álbuns" },
  { value: "artists", label: "Artistas" },
  { value: "playlists", label: "Playlists" },
  { value: "podcasts", label: "Podcasts" },
];

const TOP_RANGES: { value: TopRange; label: string }[] = [
  { value: "short_term", label: "4 semanas" },
  { value: "medium_term", label: "6 meses" },
  { value: "long_term", label: "Desde sempre" },
];
const OPEN_LINK_RE =
  /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?|spotify:)(track|album|playlist)[/:]([A-Za-z0-9]+)/i;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface AlbumViewState {
  data: Album;
  kind: "album" | "playlist" | "show";
  tracks: Track[];
  loading: boolean;
}

interface ArtistViewState {
  data: SpotifyArtist;
  tracks: Track[];
  albums: SpotifyAlbum[];
  albumGroup: AlbumGroup;
  albumsTotal: number;
  albumsLoading: boolean;
  loading: boolean;
}

const ALBUM_GROUPS: { value: AlbumGroup; label: string }[] = [
  { value: "album", label: "Álbuns" },
  { value: "single", label: "Singles e EPs" },
  { value: "compilation", label: "Coletâneas" },
  { value: "appears_on", label: "Aparece em" },
];

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Boa madrugada";
  if (hour < 12) return "Bom dia";
  if (hour < 18) return "Boa tarde";
  return "Boa noite";
}

export default function App() {
  const [view, setView] = useState<ViewKind>("home");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchAllResult>(EMPTY_RESULTS);
  const [searching, setSearching] = useState(false);
  // Termo ao qual "results" se refere; só então dá para dizer que não há nada.
  const [searched, setSearched] = useState<{ term: string; failure: string | null }>({
    term: "",
    failure: null,
  });
  const [showSaved, setShowSaved] = useState(false);
  const [searchFilter, setSearchFilter] = useState<SearchFilter>("all");
  const [top, setTop] = useState<Track[]>([]);
  const [topLoading, setTopLoading] = useState(true);
  const [library, setLibrary] = useState<SpotifyPlaylist[]>([]);
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const [nativeTick, setNativeTick] = useState(0);
  const [libraryAlbums, setLibraryAlbums] = useState<SpotifyAlbum[]>([]);
  useEffect(() => {
    artistRef.current = artist;
    albumRef.current = album;
  });
  const recentTracks = useSettings((state) => state.recent);

  // Histórico de telas (botões voltar/avançar). Cada passo guarda como reabrir a tela.
  const history = useRef<{ stack: { key: string; go: () => void }[]; pos: number }>({
    stack: [],
    pos: -1,
  });
  const restoring = useRef(false);
  const [, setHistoryTick] = useState(0);
  const visit = useCallback((key: string, go: () => void) => {
    if (restoring.current) return;
    const h = history.current;
    if (h.stack[h.pos]?.key === key) return;
    h.stack = [...h.stack.slice(0, h.pos + 1), { key, go }];
    h.pos = h.stack.length - 1;
    setHistoryTick((tick) => tick + 1);
  }, []);
  const stepHistory = (delta: -1 | 1) => {
    const h = history.current;
    const target = h.stack[h.pos + delta];
    if (!target) return;
    h.pos += delta;
    restoring.current = true;
    try {
      target.go();
    } finally {
      restoring.current = false;
    }
    setError(null);
    setHistoryTick((tick) => tick + 1);
  };
  const [spotifyTick, setSpotifyTick] = useState(0);
  const [album, setAlbum] = useState<AlbumViewState | null>(null);
  const [artist, setArtist] = useState<ArtistViewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Cópias de leitura para callbacks estáveis
  const artistRef = useRef<ArtistViewState | null>(null);
  const albumRef = useRef<AlbumViewState | null>(null);

  const favorites = usePlayer((state) => state.favorites);
  const storeError = usePlayer((state) => state.error);
  const storeNotice = usePlayer((state) => state.notice);

  const theme = useSettings((state) => state.theme);
  const accent = useSettings((state) => state.accent);
  const transparent = useSettings((state) => state.transparent);
  const transparency = useSettings((state) => state.transparency);
  const accentFromArt = useSettings((state) => state.accentFromArt);
  const lyricsOpen = useSettings((state) => state.lyricsOpen);
  const lyricsFull = useSettings((state) => state.lyricsFull);
  const spectrumBar = useSettings((state) => state.spectrumBar);
  const toggleWindowFullscreen = useCallback(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
      const win = getCurrentWindow();
      await win.setFullscreen(!(await win.isFullscreen()));
    });
  }, []);
  const queueOpen = useSettings((state) => state.queueOpen);
  const nowPlayingOpen = useSettings((state) => state.nowPlayingOpen);
  const topRange = useSettings((state) => state.topRange);
  const nativePlayback = useSettings((state) => state.nativePlayback);
  const sleepTimerEndsAt = useSettings((state) => state.sleepTimerEndsAt);
  const searchHistory = useSettings((state) => state.searchHistory);
  const currentArtwork = usePlayer((state) =>
    state.index >= 0 ? state.queue[state.index]?.artwork : undefined,
  );

  const play = useCallback((tracks: Track[], index: number) => {
    usePlayer.getState().playQueue(tracks, index);
  }, []);

  const playShuffled = useCallback(
    (tracks: Track[]) => {
      if (tracks.length === 0) return;
      const copy = [...tracks];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      play(copy, 0);
    },
    [play],
  );

  // Tema claro / escuro / sistema
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const resolved = theme === "system" ? (media.matches ? "light" : "dark") : theme;
      document.documentElement.dataset.theme = resolved;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  // Transparência dos painéis, vale para qualquer tema
  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-glass", transparent);
    root.style.setProperty("--glass-a", `${100 - transparency}%`);
  }, [transparent, transparency]);

  // Cor de destaque (fixa ou extraída da capa)
  useEffect(() => {
    applyAccent(accent);
    if (!accentFromArt || !currentArtwork) return;

    let alive = true;
    void extractAccent(currentArtwork).then((hex) => {
      if (alive && hex) applyAccent(hex);
    });
    return () => {
      alive = false;
    };
  }, [accent, accentFromArt, currentArtwork]);

  // Reprodução interna (librespot): inicia ao abrir o app se estiver ativada
  useEffect(() => {
    if (!nativePlayback || !spotifyConnected()) return;
    let alive = true;
    void ensureNativeStarted().catch((err: unknown) => {
      if (!alive) return;
      useSettings.getState().setNativePlayback(false);
      usePlayer.getState().setNotice(`Reprodução interna não pôde iniciar: ${messageOf(err)}`);
    });
    return () => {
      alive = false;
    };
  }, [nativePlayback]);

  // Se o player interno cair (rede, sessão), tenta reconectar sozinho
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    let retry: number | undefined;

    void listen<string>("native-player-status", (event) => {
      if (event.payload === "started") setNativeTick((tick) => tick + 1);
      if (event.payload !== "stopped") return;
      markNativeStopped();

      if (!useSettings.getState().nativePlayback || !spotifyConnected()) return;
      if (retry !== undefined) window.clearTimeout(retry);
      retry = window.setTimeout(() => {
        if (!useSettings.getState().nativePlayback || !spotifyConnected()) return;
        usePlayer.getState().setNotice("Player interno reconectando…");
        void ensureNativeStarted().catch((err: unknown) => {
          usePlayer.getState().setNotice(`Reprodução interna parou: ${messageOf(err)}`);
        });
      }, 1500);
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (retry !== undefined) window.clearTimeout(retry);
      unlisten?.();
    };
  }, []);

  // O player interno avisa o que está tocando, sem gastar pedidos ao Spotify
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void listen<NativePlayerEvent>("native-player-event", (event) =>
      applyNativeEvent(event.payload),
    )
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Playlists da barra lateral
  useEffect(() => {
    if (!spotifyConnected()) {
      setLibrary([]);
      return;
    }
    let alive = true;
    fetchPlaylists()
      .then((items) => alive && setLibrary(items))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [spotifyTick]);

  // O player interno ligou e a lista ainda está vazia (Web API bloqueada): lê por ele
  useEffect(() => {
    if (nativeTick === 0 || libraryRef.current.length > 0 || !spotifyConnected()) return;
    let alive = true;
    fetchPlaylists()
      .then((items) => alive && setLibrary(items))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [nativeTick]);

  // Álbuns salvos, na barra lateral
  useEffect(() => {
    if (!spotifyConnected()) {
      setLibraryAlbums([]);
      return;
    }
    let alive = true;
    savedAlbums(30)
      .then((items) => alive && setLibraryAlbums(items))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [spotifyTick]);

  // Top do mês (reconsulta quando o Spotify conecta/desconecta)
  useEffect(() => {
    if (!spotifyConnected()) {
      setTop([]);
      setTopLoading(false);
      return;
    }

    let alive = true;
    setTopLoading(true);

    topTracks(30, topRange)
      .then((tracks) => {
        if (alive) setTop(tracks);
      })
      .catch((err: unknown) => {
        if (alive) setError(messageOf(err));
      })
      .finally(() => {
        if (alive) setTopLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [spotifyTick, topRange]);

  // Busca no catálogo do Spotify, com debounce
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2 || !spotifyConnected()) {
      setResults(EMPTY_RESULTS);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);

    const timer = window.setTimeout(() => {
      searchAll(term)
        .then((result) => {
          if (cancelled) return;
          setResults(result);
          setSearched({ term, failure: null });
          if (
            result.tracks.length > 0 ||
            result.albums.length > 0 ||
            result.playlists.length > 0 ||
            result.artists.length > 0
          ) {
            useSettings.getState().addSearchHistory(term);
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setResults(EMPTY_RESULTS);
          setSearched({ term, failure: messageOf(err) });
          setError(messageOf(err));
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, spotifyTick]);

  // Timer de sono: pausa a reprodução quando o tempo acabar
  useEffect(() => {
    if (!sleepTimerEndsAt) return;

    const finish = () => {
      useSettings.getState().setSleepTimer(null);
      if (usePlayer.getState().playing) usePlayer.getState().toggle();
      usePlayer.getState().setNotice("Timer de sono encerrado: reprodução pausada.");
    };

    const remaining = sleepTimerEndsAt - Date.now();
    if (remaining <= 0) {
      finish();
      return;
    }

    const timer = window.setTimeout(finish, remaining);
    return () => window.clearTimeout(timer);
  }, [sleepTimerEndsAt]);

  // Aviso temporário
  useEffect(() => {
    if (!storeNotice) return;
    const timer = window.setTimeout(() => usePlayer.getState().setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [storeNotice]);

  // Ponte entre o elemento <audio> (favoritas antigas locais) e o estado global
  useEffect(() => {
    const store = usePlayer.getState;

    const onTimeUpdate = () => store().setPosition(audio.currentTime);
    const onMetadata = () => store().setDuration(audio.duration);
    const onEnded = () => store().next(true);
    const onWaiting = () => store().setBuffering(true);
    const onPlaying = () => store().setBuffering(false);
    const onPause = () => {
      store().setBuffering(false);
      store().setPosition(audio.currentTime);
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onMetadata);
    audio.addEventListener("durationchange", onMetadata);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);

    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onMetadata);
      audio.removeEventListener("durationchange", onMetadata);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
    };
  }, []);

  // Teclas de mídia do sistema (se a WebView suportar)
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;

    const handlers: Array<[MediaSessionAction, () => void]> = [
      ["play", () => usePlayer.getState().toggle()],
      ["pause", () => usePlayer.getState().toggle()],
      ["nexttrack", () => usePlayer.getState().next()],
      ["previoustrack", () => usePlayer.getState().prev()],
    ];

    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        /* ação não suportada */
      }
    }
  }, []);

  // Atalhos de teclado
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const player = usePlayer.getState();
      const settings = useSettings.getState();

      // Ctrl/Cmd + K funciona de qualquer lugar
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const input = document.getElementById("search-input") as HTMLInputElement | null;
        input?.focus();
        input?.select();
        return;
      }

      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        if (event.code === "Escape") target.blur();
        return;
      }

      // Ctrl (ou Cmd): anterior/próxima e volume, como no Spotifast
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        switch (event.code) {
          case "ArrowRight":
            event.preventDefault();
            player.next();
            break;
          case "ArrowLeft":
            event.preventDefault();
            player.prev();
            break;
          case "ArrowUp":
            event.preventDefault();
            player.setVolume(player.volume + 0.05);
            break;
          case "ArrowDown":
            event.preventDefault();
            player.setVolume(player.volume - 0.05);
            break;
          default:
            break;
        }
        return;
      }
      if (event.altKey) return;

      if (event.key === "?") {
        setView("settings");
        setError(null);
        return;
      }

      switch (event.code) {
        case "Space":
          event.preventDefault();
          player.toggle();
          break;
        case "ArrowRight":
          event.preventDefault();
          player.seek(
            Math.min(player.position + (event.shiftKey ? 10 : 5), player.duration || Infinity),
          );
          break;
        case "ArrowLeft":
          event.preventDefault();
          player.seek(Math.max(0, player.position - (event.shiftKey ? 10 : 5)));
          break;
        case "KeyB": {
          const track = player.current();
          if (track) player.toggleFavorite(track);
          break;
        }
        case "KeyS":
          player.toggleShuffle();
          break;
        case "KeyR":
          player.cycleRepeat();
          break;
        case "KeyM":
          player.toggleMute();
          break;
        case "KeyL":
          settings.toggleLyrics();
          break;
        case "KeyF":
          settings.toggleLyricsFull();
          break;
        case "KeyQ":
          settings.toggleQueue();
          break;
        case "Equal":
        case "NumpadAdd":
          player.setVolume(player.volume + 0.05);
          break;
        case "Minus":
        case "NumpadSubtract":
          player.setVolume(player.volume - 0.05);
          break;
        case "Escape":
          if (settings.lyricsFull) {
            settings.toggleLyricsFull(false);
            break;
          }
          settings.closePanels();
          settings.closeNowPlaying();
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const openSpotifyPlaylist = useCallback(async (playlist: SpotifyPlaylist) => {
    visit(`playlist:${playlist.id}`, () => void openSpotifyPlaylist(playlist));
    const data: Album = {
      id: playlist.id,
      title: playlist.title,
      artist: playlist.owner,
      artwork: playlist.artwork,
    };

    setView("album");
    setError(null);
    setAlbum({ data, kind: "playlist", tracks: [], loading: true });

    try {
      const tracks = await playlistTracks(playlist.id);
      setAlbum({ data, kind: "playlist", tracks, loading: false });
    } catch (err: unknown) {
      setAlbum({ data, kind: "playlist", tracks: [], loading: false });
      setError(messageOf(err));
    }
  }, []);

  const openShow = useCallback(async (item: SpotifyShow) => {
    visit(`show:${item.id}`, () => void openShow(item));
    const data: Album = {
      id: item.id,
      title: item.title,
      artist: item.publisher,
      artwork: item.artwork,
    };
    setView("album");
    setError(null);
    setAlbum({ data, kind: "show", tracks: [], loading: true });
    try {
      const tracks = await showEpisodes(item.id);
      setAlbum({ data, kind: "show", tracks, loading: false });
    } catch (err: unknown) {
      setAlbum({ data, kind: "show", tracks: [], loading: false });
      setError(messageOf(err));
    }
    void likedState([`spotify:show:${item.id}`])
      .then((state) => setShowSaved(Boolean(state[`spotify:show:${item.id}`])))
      .catch(() => setShowSaved(false));
  }, []);

  const toggleShowSaved = async (id: string) => {
    const next = !showSaved;
    setShowSaved(next);
    try {
      await setLiked(`spotify:show:${id}`, next);
      bumpSpotify();
    } catch (err: unknown) {
      setShowSaved(!next);
      setError(messageOf(err));
    }
  };

  const openAlbum = useCallback(async (item: SpotifyAlbum) => {
    visit(`album:${item.id}`, () => void openAlbum(item));
    const data: Album = {
      id: item.id,
      title: item.title,
      artist: item.artist,
      artwork: item.artwork,
    };

    setView("album");
    setError(null);
    setAlbum({ data, kind: "album", tracks: [], loading: true });

    try {
      const result = await getAlbum(item.id);
      const loaded: Album = {
        id: result.album.id,
        title: result.album.title,
        artist: result.album.artist,
        artwork: result.album.artwork ?? item.artwork,
      };
      setAlbum({ data: loaded, kind: "album", tracks: result.tracks, loading: false });
    } catch (err: unknown) {
      setAlbum({ data, kind: "album", tracks: [], loading: false });
      setError(messageOf(err));
    }
  }, []);

  const openArtist = useCallback(async (item: SpotifyArtist) => {
    visit(`artist:${item.id}`, () => void openArtist(item));
    setView("artist");
    setError(null);
    setArtist({
      data: item,
      tracks: [],
      albums: [],
      albumGroup: "album",
      albumsTotal: 0,
      albumsLoading: false,
      loading: true,
    });

    try {
      const [data, tracks, albums] = await Promise.all([
        getArtist(item.id),
        artistTopTracks(item.id, item.name),
        artistAlbums(item.id),
      ]);
      setArtist({
        data,
        tracks,
        albums: albums.items,
        albumGroup: "album",
        albumsTotal: albums.total,
        albumsLoading: false,
        loading: false,
      });
    } catch (err: unknown) {
      setArtist({
        data: item,
        tracks: [],
        albums: [],
        albumGroup: "album",
        albumsTotal: 0,
        albumsLoading: false,
        loading: false,
      });
      setError(messageOf(err));
    }
  }, []);

  const openTrackArtist = useCallback(
    (track: Track) => {
      if (!track.artistId) return;
      void openArtist({ id: track.artistId, name: track.artistName ?? track.artist, genres: [] });
    },
    [openArtist],
  );

  /** Troca o filtro da discografia ou carrega a próxima página dele. */
  const loadAlbums = useCallback(async (group: AlbumGroup, more: boolean) => {
    const current = artistRef.current;
    if (!current) return;
    const id = current.data.id;
    const offset = more && group === current.albumGroup ? current.albums.length : 0;
    setArtist((prev) =>
      prev && prev.data.id === id
        ? { ...prev, albumGroup: group, albumsLoading: true, albums: offset === 0 ? [] : prev.albums }
        : prev,
    );
    try {
      const result = await artistAlbums(id, group, offset);
      setArtist((prev) =>
        prev && prev.data.id === id && prev.albumGroup === group
          ? {
              ...prev,
              albums: offset === 0 ? result.items : [...prev.albums, ...result.items],
              albumsTotal: result.total,
              albumsLoading: false,
            }
          : prev,
      );
    } catch (err: unknown) {
      setArtist((prev) => (prev ? { ...prev, albumsLoading: false } : prev));
      setError(messageOf(err));
    }
  }, []);

  const refreshPlaylist = useCallback(async () => {
    const current = albumRef.current;
    if (!current || current.kind !== "playlist") return;
    const id = current.data.id;
    setAlbum((prev) => (prev && prev.data.id === id ? { ...prev, loading: true } : prev));
    try {
      const tracks = await playlistTracks(id);
      setAlbum((prev) => (prev && prev.data.id === id ? { ...prev, tracks, loading: false } : prev));
      setSpotifyTick((tick) => tick + 1);
    } catch (err: unknown) {
      setAlbum((prev) => (prev && prev.data.id === id ? { ...prev, loading: false } : prev));
      setError(messageOf(err));
    }
  }, []);

  const [myId, setMyId] = useState<string | null>(null);
  useEffect(() => {
    if (!spotifyConnected()) return;
    myUserId()
      .then(setMyId)
      .catch(() => undefined);
  }, [spotifyTick]);

  // Playlist aberta que dá para editar (sua ou colaborativa)
  const openPlaylist =
    album?.kind === "playlist" ? library.find((item) => item.id === album.data.id) : undefined;
  const editable = Boolean(
    openPlaylist && (openPlaylist.collaborative || (myId && openPlaylist.ownerId === myId)),
  );

  const removeTrack = async (track: Track, index: number) => {
    if (!album || !track.uri || index < 0) return;
    const id = album.data.id;
    const before = album.tracks;
    setAlbum({ ...album, tracks: before.filter((t) => t.uri !== track.uri) });
    try {
      await removeFromPlaylist(id, track.uri);
      usePlayer.getState().setNotice(`Removida: ${track.title}`);
      setSpotifyTick((tick) => tick + 1);
    } catch (err: unknown) {
      setAlbum((prev) => (prev && prev.data.id === id ? { ...prev, tracks: before } : prev));
      setError(messageOf(err));
    }
  };

  const reorderTracks = async (from: number, to: number) => {
    if (!album) return;
    const id = album.data.id;
    const before = album.tracks;
    const next = [...before];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setAlbum({ ...album, tracks: next });
    try {
      await moveInPlaylist(id, from, to);
    } catch (err: unknown) {
      setAlbum((prev) => (prev && prev.data.id === id ? { ...prev, tracks: before } : prev));
      setError(messageOf(err));
    }
  };

  const createNewPlaylist = (name: string) => {
    createPlaylist(name)
      .then((created) => {
        setSpotifyTick((tick) => tick + 1);
        usePlayer.getState().setNotice(`Playlist “${created.title}” criada`);
        void openSpotifyPlaylist(created);
      })
      .catch((err: unknown) => setError(messageOf(err)));
  };

  const openTrackAlbum = useCallback(
    (track: Track) => {
      if (!track.albumId) return;
      void openAlbum({
        id: track.albumId,
        title: track.albumName ?? track.title,
        artist: track.artist,
        artwork: track.artwork,
      });
    },
    [openAlbum],
  );

  const openLink = useCallback(
    async (text: string) => {
      const match = text.match(OPEN_LINK_RE);
      if (!match) {
        setError("Link do Spotify inválido. Use um link de música, álbum ou playlist.");
        return;
      }

      const kind = match[1].toLowerCase();
      const id = match[2];
      setError(null);

      try {
        if (kind === "track") {
          const track = await getTrack(id);
          play([track], 0);
        } else if (kind === "album") {
          const result = await getAlbum(id);
          const data: Album = {
            id: result.album.id,
            title: result.album.title,
            artist: result.album.artist,
            artwork: result.album.artwork,
          };
          setView("album");
          setAlbum({ data, kind: "album", tracks: result.tracks, loading: false });
        } else {
          const playlist = await getPlaylist(id);
          await openSpotifyPlaylist(playlist);
        }
      } catch (err: unknown) {
        setError(messageOf(err));
      }
    },
    [openSpotifyPlaylist, play],
  );

  const navigate = (next: ViewKind) => {
    visit(`view:${next}`, () => setView(next));
    setView(next);
    setError(null);
  };

  const dismissError = () => {
    setError(null);
    usePlayer.getState().setError(null);
  };

  const bumpSpotify = () => setSpotifyTick((tick) => tick + 1);
  const connected = spotifyConnected();
  const shownError = storeError ?? error;
  let body: ReactNode = null;

  if (view === "home") {
    if (!connected) {
      body = (
        <SpotifyView
          onArtist={openTrackArtist} onAlbum={openTrackAlbum}
          onPlay={play}
          onOpenPlaylist={openSpotifyPlaylist}
          onOpenShow={(item) => void openShow(item)}
          onOpenAlbum={(item) => void openAlbum(item)}
          onOpenLink={(text) => void openLink(text)}
          onConnectionChange={bumpSpotify}
        />
      );
    } else {
      body = (
        <>
          <h2 className="greeting">{greeting()}</h2>

          {library.length > 0 && (
            <div className="quick-grid">
              {library.slice(0, 8).map((item) => (
                <button
                  key={item.id}
                  className="quick-tile"
                  onClick={() => void openSpotifyPlaylist(item)}
                >
                  <Cover src={item.artwork} alt={item.title} iconSize={20} />
                  <strong>{item.title}</strong>
                </button>
              ))}
            </div>
          )}

          {recentTracks.length > 0 && (
            <Section title="Tocadas recentemente" hint={`${Math.min(recentTracks.length, 10)} faixas`}>
              <CardGrid tracks={recentTracks.slice(0, 10)} onPlay={play} carousel />
            </Section>
          )}

          <div className="home-actions">
            <button
              className="primary"
              onClick={() => top.length > 0 && play(top, 0)}
              disabled={top.length === 0}
            >
              <PlayIcon size={17} /> Tocar seu top
            </button>
          </div>

          <div className="range-row">
            <div className="segmented range-tabs" role="tablist" aria-label="Período do top">
              {TOP_RANGES.map((range) => (
                <button
                  key={range.value}
                  className={topRange === range.value ? "active" : ""}
                  onClick={() => useSettings.getState().setTopRange(range.value)}
                >
                  {range.label}
                </button>
              ))}
            </div>
          </div>

          {topLoading ? (
            <Loader label="Carregando seu top…" />
          ) : top.length > 0 ? (
            <Section
              title={`Seu top · ${TOP_RANGES.find((range) => range.value === topRange)?.label ?? ""}`}
              hint={`${top.length} faixas`}
            >
              <CardGrid tracks={top} onPlay={play} carousel />
            </Section>
          ) : (
            <Empty>
              O Spotify não devolveu faixas do seu top. Ouça algo no Spotify e volte aqui.
            </Empty>
          )}

          <HomeShelves
            tick={spotifyTick}
            top={top}
            onOpenArtist={(item) => void openArtist(item)}
            onOpenAlbum={(item) => void openAlbum(item)}
          />
        </>
      );
    }
  } else if (view === "search") {
    const term = query.trim();

    if (!connected) {
      body = <Empty>Conecte o Spotify na aba lateral para buscar músicas.</Empty>;
    } else if (term.length < 2) {
      body =
        searchHistory.length > 0 ? (
          <Section title="Buscas recentes" hint="clique para buscar de novo">
            <div className="chips">
              {searchHistory.map((item) => (
                <button key={item} className="chip" onClick={() => setQuery(item)}>
                  {item}
                </button>
              ))}
              <button
                className="chip ghost-chip"
                onClick={() => useSettings.getState().clearSearchHistory()}
              >
                Limpar
              </button>
            </div>
          </Section>
        ) : (
          <Empty>Digite pelo menos 2 letras para buscar.</Empty>
        );
    } else if (searching || searched.term !== term) {
      body = <Loader label={`Buscando “${term}”…`} />;
    } else if (searched.failure !== null) {
      body = <Empty>A busca por “{term}” falhou: {searched.failure}</Empty>;
    } else if (
      results.tracks.length === 0 &&
      results.albums.length === 0 &&
      results.playlists.length === 0 &&
      results.artists.length === 0 &&
      results.shows.length === 0 &&
      results.episodes.length === 0
    ) {
      body = <Empty>Nada encontrado para “{term}”.</Empty>;
    } else {
      body = (
        <>
          <div className="segmented search-tabs" role="tablist" aria-label="Filtrar resultados">
            {SEARCH_FILTERS.map((filter) => (
              <button
                key={filter.value}
                className={searchFilter === filter.value ? "active" : ""}
                onClick={() => setSearchFilter(filter.value)}
              >
                {filter.label}
              </button>
            ))}
          </div>

          {(searchFilter === "all" || searchFilter === "tracks") &&
            results.tracks.length > 0 && (
            <Section title="Músicas" hint={`${results.tracks.length} no Spotify`}>
              <TrackList tracks={results.tracks} onPlay={play} onArtist={openTrackArtist} onAlbum={openTrackAlbum} />
            </Section>
          )}

          {(searchFilter === "all" || searchFilter === "artists") &&
            results.artists.length > 0 && (
            <Section title="Artistas" hint={`${results.artists.length} no Spotify`}>
              <div className="grid">
                {results.artists.map((item) => (
                  <button
                    key={item.id}
                    className="card artist-card"
                    onClick={() => void openArtist(item)}
                  >
                    <Cover src={item.image} alt={item.name} iconSize={26} />
                    <strong>{item.name}</strong>
                    <small>
                      {item.followers
                        ? `${item.followers.toLocaleString("pt-BR")} seguidores`
                        : "Artista"}
                    </small>
                  </button>
                ))}
              </div>
            </Section>
          )}

          {(searchFilter === "all" || searchFilter === "albums") &&
            results.albums.length > 0 && (
            <Section title="Álbuns" hint={`${results.albums.length} no Spotify`}>
              <div className="grid">
                {results.albums.map((item) => (
                  <button key={item.id} className="card" onClick={() => void openAlbum(item)}>
                    <Cover src={item.artwork} alt={item.title} iconSize={26} />
                    <strong>{item.title}</strong>
                    <small>
                      {item.artist}
                      {item.year ? ` · ${item.year}` : ""}
                    </small>
                  </button>
                ))}
              </div>
            </Section>
          )}

          {(searchFilter === "all" || searchFilter === "podcasts") && results.shows.length > 0 && (
            <Section title="Podcasts" hint={`${results.shows.length} no Spotify`}>
              <div className="grid">
                {results.shows.map((item) => (
                  <button key={item.id} className="card" onClick={() => void openShow(item)}>
                    <Cover src={item.artwork} alt={item.title} iconSize={26} />
                    <strong>{item.title}</strong>
                    <small>{item.publisher}</small>
                  </button>
                ))}
              </div>
            </Section>
          )}

          {(searchFilter === "all" || searchFilter === "podcasts") &&
            results.episodes.length > 0 && (
              <Section title="Episódios" hint={`${results.episodes.length} no Spotify`}>
                <TrackList tracks={results.episodes} onPlay={play} />
              </Section>
            )}

          {(searchFilter === "all" || searchFilter === "playlists") &&
            results.playlists.length > 0 && (
            <Section title="Playlists" hint={`${results.playlists.length} no Spotify`}>
              <div className="grid">
                {results.playlists.map((item) => (
                  <button
                    key={item.id}
                    className="card"
                    onClick={() => void openSpotifyPlaylist(item)}
                  >
                    <Cover src={item.artwork} alt={item.title} iconSize={26} />
                    <strong>{item.title}</strong>
                    <small>{item.owner}</small>
                  </button>
                ))}
              </div>
            </Section>
          )}
        </>
      );
    }
  } else if (view === "favorites") {
    body =
      favorites.length > 0 ? (
        <Section title="Suas favoritas" hint={`${favorites.length} faixas`}>
          <TrackList tracks={favorites} onPlay={play} onArtist={openTrackArtist} onAlbum={openTrackAlbum} />
        </Section>
      ) : (
        <Empty>Nenhuma favorita ainda. Toque no coração de uma faixa.</Empty>
      );
  } else if (view === "spotify") {
    body = (
      <SpotifyView
        onArtist={openTrackArtist} onAlbum={openTrackAlbum}
        onPlay={play}
        onOpenPlaylist={openSpotifyPlaylist}
        onOpenAlbum={(item) => void openAlbum(item)}
        onOpenShow={(item) => void openShow(item)}
        onOpenLink={(text) => void openLink(text)}
        onConnectionChange={bumpSpotify}
      />
    );
  } else if (view === "settings") {
    body = <SettingsView onConnectionChange={bumpSpotify} />;
  } else if (view === "album" && album) {
    body = (
      <>
        <div className="album-head">
          <Cover src={album.data.artwork} alt={album.data.title} iconSize={44} zoom />
          <div>
            <span className="pill">Spotify · {album.kind === "album" ? "Álbum" : album.kind === "show" ? "Podcast" : "Playlist"}</span>
            <h2>{album.data.title}</h2>
            <p>
              {album.data.artist}
              {album.tracks.length > 0
                ? ` · ${album.tracks.length} ${album.kind === "show" ? "episódios" : "faixas"}`
                : ""}
            </p>
            <div className="head-actions">
              <button
                className="primary"
                disabled={album.tracks.length === 0}
                onClick={() => album.tracks.length > 0 && play(album.tracks, 0)}
              >
                <PlayIcon size={17} /> Tocar {album.kind === "album" ? "álbum" : album.kind === "show" ? "mais recente" : "playlist"}
              </button>
              <button
                className="ghost"
                disabled={album.tracks.length === 0}
                onClick={() => playShuffled(album.tracks)}
              >
                <ShuffleIcon size={16} /> Aleatório
              </button>
              {album.kind === "show" && (
                <button className="ghost" onClick={() => void toggleShowSaved(album.data.id)}>
                  {showSaved ? "Seguindo" : "Seguir"}
                </button>
              )}
              {album.kind === "playlist" && (
                <button className="ghost" disabled={album.loading} onClick={() => void refreshPlaylist()}>
                  {album.loading ? "Atualizando…" : "Atualizar"}
                </button>
              )}
            </div>
          </div>
        </div>

        {album.loading ? (
          <Loader
            label={
              album.kind === "album"
                ? "Abrindo álbum…"
                : album.kind === "show"
                  ? "Abrindo podcast…"
                  : "Abrindo playlist…"
            }
          />
        ) : (
          <TrackList
            tracks={album.tracks}
            onPlay={play}
            onArtist={openTrackArtist}
            onAlbum={openTrackAlbum}
            onRemove={editable ? (track, index) => void removeTrack(track, index) : undefined}
            onReorder={editable ? (from, to) => void reorderTracks(from, to) : undefined}
          />
        )}
      </>
    );
  }
 else if (view === "artist" && artist) {
    const total = artist.data.followers;
    body = (
      <>
        <div className="album-head">
          <Cover
            src={artist.data.image}
            alt={artist.data.name}
            iconSize={44}
            className="artist-cover"
            zoom
          />
          <div>
            <span className="pill">Spotify · Artista</span>
            <h2>{artist.data.name}</h2>
            <p>
              {total ? `${total.toLocaleString("pt-BR")} seguidores` : "Artista"}
              {artist.data.genres.length > 0
                ? ` · ${artist.data.genres.slice(0, 3).join(", ")}`
                : ""}
            </p>
            <div className="head-actions">
              <button
                className="primary"
                disabled={artist.tracks.length === 0}
                onClick={() => artist.tracks.length > 0 && play(artist.tracks, 0)}
              >
                <PlayIcon size={17} /> Tocar mais ouvidas
              </button>
              <button
                className="ghost"
                disabled={artist.tracks.length === 0}
                onClick={() => playShuffled(artist.tracks)}
              >
                <ShuffleIcon size={16} /> Aleatório
              </button>
            </div>
          </div>
        </div>

        {artist.loading ? (
          <Loader label="Abrindo artista…" />
        ) : (
          <>
            {artist.tracks.length > 0 && (
              <Section title="Mais ouvidas" hint={`${artist.tracks.length} faixas`}>
                <TrackList tracks={artist.tracks} onPlay={play} onArtist={openTrackArtist} onAlbum={openTrackAlbum} />
              </Section>
            )}

            <Section title="Discografia" hint={artist.albumsTotal ? `${artist.albumsTotal} no Spotify` : undefined}>
              <div className="chips disco-chips">
                {ALBUM_GROUPS.map((group) => (
                  <button
                    key={group.value}
                    className={`chip ${artist.albumGroup === group.value ? "active" : ""}`}
                    onClick={() => void loadAlbums(group.value, false)}
                  >
                    {group.label}
                  </button>
                ))}
              </div>
              {artist.albums.length === 0 && !artist.albumsLoading ? (
                <div className="panel-empty">Nada nesta categoria.</div>
              ) : (
                <div className="grid">
                  {artist.albums.map((item) => (
                    <button key={item.id} className="card" onClick={() => void openAlbum(item)}>
                      <Cover src={item.artwork} alt={item.title} iconSize={26} />
                      <strong>{item.title}</strong>
                      <small>
                        {item.year ? `${item.year} · ` : ""}
                        {item.artist}
                      </small>
                    </button>
                  ))}
                </div>
              )}
              {artist.albumsLoading && <Loader label="Carregando…" />}
              {!artist.albumsLoading && artist.albums.length < artist.albumsTotal && (
                <div className="home-actions">
                  <button className="ghost" onClick={() => void loadAlbums(artist.albumGroup, true)}>
                    Mostrar mais
                  </button>
                </div>
              )}
            </Section>
          </>
        )}
      </>
    );
  }

  return (
    <div className="app">
      <Sidebar
        albums={libraryAlbums}
        onOpenAlbum={(item) => void openAlbum(item)}
        onOpenArtist={(item) => void openArtist({ ...item, genres: [] })}
        onCreatePlaylist={createNewPlaylist}
        view={view}
        onNavigate={navigate}
        favoriteCount={favorites.length}
        library={library}
        activeId={view === "album" ? album?.data.id : undefined}
        onOpenPlaylist={(item) => void openSpotifyPlaylist(item)}
      />

      <main className="main">
        <header className="topbar">
          <div className="nav-arrows">
            <button
              className="icon-btn round"
              onClick={() => stepHistory(-1)}
              disabled={history.current.pos <= 0}
              aria-label="Voltar"
              title="Voltar"
            >
              <BackIcon size={18} />
            </button>
            <button
              className="icon-btn round"
              onClick={() => stepHistory(1)}
              disabled={history.current.pos >= history.current.stack.length - 1}
              aria-label="Avançar"
              title="Avançar"
            >
              <ForwardIcon size={18} />
            </button>
          </div>
          <div className="search-box">
            <SearchIcon size={17} />
            <input
              id="search-input"
              value={query}
              placeholder="Buscar músicas, álbuns, playlists…  (Ctrl+K)"
              onChange={(event) => {
                const value = event.target.value;
                setQuery(value);
                if (value.trim()) setView("search");
              }}
            />
            {query && (
              <button
                className="clear-search"
                onClick={() => setQuery("")}
                aria-label="Limpar busca"
              >
                <CloseIcon size={15} />
              </button>
            )}
          </div>
          <div className="top-actions">
            <button
              className={`icon-btn round ${spectrumBar ? "on" : ""}`}
              onClick={() => useSettings.getState().setSpectrumBar(!spectrumBar)}
              aria-label="Espectro"
              title="Espectro de áudio"
            >
              <SpectrumIcon size={18} />
            </button>
            <button
              className="icon-btn round"
              onClick={toggleWindowFullscreen}
              aria-label="Tela cheia"
              title="Tela cheia"
            >
              <ExpandIcon size={18} />
            </button>
            <button
              className={`icon-btn round ${view === "settings" ? "on" : ""}`}
              onClick={() => navigate("settings")}
              aria-label="Configurações"
              title="Configurações"
            >
              <GearIcon size={18} />
            </button>
          </div>
        </header>

        <div className="content">
          {shownError && (
            <div className="error" onClick={dismissError}>
              {shownError}
            </div>
          )}
          {storeNotice && <div className="toast">{storeNotice}</div>}
          {body}
        </div>
      </main>

      {(lyricsOpen || queueOpen) && <SidePanel />}
      {lyricsFull && <LyricsFullscreen />}
      {nowPlayingOpen && <NowPlaying />}

      <PlayerBar />
      <CoverViewer />
    </div>
  );
}
