import { useCallback, useEffect, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { CardGrid } from "./components/CardGrid";
import { Cover } from "./components/Cover";
import { CloseIcon, PlayIcon, SearchIcon, ShuffleIcon } from "./components/Icons";
import { LyricsPanel } from "./components/LyricsPanel";
import { NowPlaying } from "./components/NowPlaying";
import { PlayerBar } from "./components/PlayerBar";
import { QueuePanel } from "./components/QueuePanel";
import { Loader, Section } from "./components/Section";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { SpotifyView } from "./components/SpotifyView";
import { TrackList } from "./components/TrackList";
import { applyAccent, extractAccent } from "./lib/accent";
import { audio } from "./lib/audio";
import { ensureNativeStarted, markNativeStopped } from "./lib/native-player";
import {
  artistAlbums,
  artistTopTracks,
  getAlbum,
  getArtist,
  getPlaylist,
  getTrack,
  playlistTracks,
  searchAll,
  topTracks,
  type SearchAllResult,
  type SpotifyAlbum,
  type SpotifyArtist,
  type SpotifyPlaylist,
} from "./lib/spotify-player";
import { spotifyConnected } from "./providers/spotify";
import { usePlayer } from "./store/player";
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

const EMPTY_RESULTS: SearchAllResult = { tracks: [], albums: [], playlists: [], artists: [] };

type SearchFilter = "all" | "tracks" | "albums" | "artists" | "playlists";

const SEARCH_FILTERS: { value: SearchFilter; label: string }[] = [
  { value: "all", label: "Tudo" },
  { value: "tracks", label: "Músicas" },
  { value: "albums", label: "Álbuns" },
  { value: "artists", label: "Artistas" },
  { value: "playlists", label: "Playlists" },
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
  kind: "album" | "playlist";
  tracks: Track[];
  loading: boolean;
}

interface ArtistViewState {
  data: SpotifyArtist;
  tracks: Track[];
  albums: SpotifyAlbum[];
  loading: boolean;
}

export default function App() {
  const [view, setView] = useState<ViewKind>("home");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchAllResult>(EMPTY_RESULTS);
  const [searching, setSearching] = useState(false);
  const [searchFilter, setSearchFilter] = useState<SearchFilter>("all");
  const [top, setTop] = useState<Track[]>([]);
  const [topLoading, setTopLoading] = useState(true);
  const [spotifyTick, setSpotifyTick] = useState(0);
  const [album, setAlbum] = useState<AlbumViewState | null>(null);
  const [artist, setArtist] = useState<ArtistViewState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const favorites = usePlayer((state) => state.favorites);
  const storeError = usePlayer((state) => state.error);
  const storeNotice = usePlayer((state) => state.notice);

  const theme = useSettings((state) => state.theme);
  const accent = useSettings((state) => state.accent);
  const accentFromArt = useSettings((state) => state.accentFromArt);
  const lyricsOpen = useSettings((state) => state.lyricsOpen);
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
          if (!cancelled) setError(messageOf(err));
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

      if (event.ctrlKey || event.metaKey || event.altKey) return;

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
          if (event.shiftKey) {
            event.preventDefault();
            player.next();
          } else {
            event.preventDefault();
            player.seek(Math.min(player.position + 5, player.duration || Infinity));
          }
          break;
        case "ArrowLeft":
          if (event.shiftKey) {
            event.preventDefault();
            player.prev();
          } else {
            event.preventDefault();
            player.seek(Math.max(0, player.position - 5));
          }
          break;
        case "KeyM":
          player.toggleMute();
          break;
        case "KeyL":
          settings.toggleLyrics();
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

  const openAlbum = useCallback(async (item: SpotifyAlbum) => {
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
    setView("artist");
    setError(null);
    setArtist({ data: item, tracks: [], albums: [], loading: true });

    try {
      const [data, tracks, albums] = await Promise.all([
        getArtist(item.id),
        artistTopTracks(item.id, item.name),
        artistAlbums(item.id),
      ]);
      setArtist({ data, tracks, albums, loading: false });
    } catch (err: unknown) {
      setArtist({ data: item, tracks: [], albums: [], loading: false });
      setError(messageOf(err));
    }
  }, []);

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
          onPlay={play}
          onOpenPlaylist={openSpotifyPlaylist}
          onOpenAlbum={(item) => void openAlbum(item)}
          onOpenLink={(text) => void openLink(text)}
          onConnectionChange={bumpSpotify}
        />
      );
    } else {
      body = (
        <>
          <section className="hero">
            <span className="pill">Spotify Premium</span>
            <h2>Suas músicas em alta.</h2>
            <p>
              O que você mais ouviu nas últimas quatro semanas, direto do catálogo do Spotify —
              com controle total de reprodução aqui no Sonora.
            </p>
            <button
              className="primary"
              onClick={() => top.length > 0 && play(top, 0)}
              disabled={top.length === 0}
            >
              <PlayIcon size={17} /> Tocar top
            </button>
          </section>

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
              <CardGrid tracks={top} onPlay={play} />
            </Section>
          ) : (
            <div className="empty">
              O Spotify não devolveu faixas do seu top. Ouça algo no Spotify e volte aqui.
            </div>
          )}
        </>
      );
    }
  } else if (view === "search") {
    const term = query.trim();

    if (!connected) {
      body = <div className="empty">Conecte o Spotify na aba lateral para buscar músicas.</div>;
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
          <div className="empty">Digite pelo menos 2 letras para buscar.</div>
        );
    } else if (searching) {
      body = <Loader label={`Buscando “${term}”…`} />;
    } else if (
      results.tracks.length === 0 &&
      results.albums.length === 0 &&
      results.playlists.length === 0 &&
      results.artists.length === 0
    ) {
      body = <div className="empty">Nada encontrado para “{term}”.</div>;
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
              <TrackList tracks={results.tracks} onPlay={play} />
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
          <TrackList tracks={favorites} onPlay={play} />
        </Section>
      ) : (
        <div className="empty">Nenhuma favorita ainda. Toque no coração de uma faixa.</div>
      );
  } else if (view === "spotify") {
    body = (
      <SpotifyView
        onPlay={play}
        onOpenPlaylist={openSpotifyPlaylist}
        onOpenAlbum={(item) => void openAlbum(item)}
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
          <Cover src={album.data.artwork} alt={album.data.title} iconSize={44} />
          <div>
            <span className="pill">Spotify · {album.kind === "album" ? "Álbum" : "Playlist"}</span>
            <h2>{album.data.title}</h2>
            <p>
              {album.data.artist}
              {album.tracks.length > 0 ? ` · ${album.tracks.length} faixas` : ""}
            </p>
            <div className="head-actions">
              <button
                className="primary"
                disabled={album.tracks.length === 0}
                onClick={() => album.tracks.length > 0 && play(album.tracks, 0)}
              >
                <PlayIcon size={17} /> Tocar {album.kind === "album" ? "álbum" : "playlist"}
              </button>
              <button
                className="ghost"
                disabled={album.tracks.length === 0}
                onClick={() => playShuffled(album.tracks)}
              >
                <ShuffleIcon size={16} /> Aleatório
              </button>
            </div>
          </div>
        </div>

        {album.loading ? (
          <Loader label={album.kind === "album" ? "Abrindo álbum…" : "Abrindo playlist…"} />
        ) : (
          <TrackList tracks={album.tracks} onPlay={play} />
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
                <TrackList tracks={artist.tracks} onPlay={play} />
              </Section>
            )}

            {artist.albums.length > 0 && (
              <Section title="Álbuns e singles" hint={`${artist.albums.length} no Spotify`}>
                <div className="grid">
                  {artist.albums.map((item) => (
                    <button
                      key={item.id}
                      className="card"
                      onClick={() => void openAlbum(item)}
                    >
                      <Cover src={item.artwork} alt={item.title} iconSize={26} />
                      <strong>{item.title}</strong>
                      <small>
                        {item.year ? `${item.year} · ` : ""}
                        {item.artist}
                      </small>
                    </button>
                  ))}
                </div>
              </Section>
            )}
          </>
        )}
      </>
    );
  }

  return (
    <div className="app">
      <Sidebar view={view} onNavigate={navigate} favoriteCount={favorites.length} />

      <main className="main">
        <header className="topbar">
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
          <span className="badge">sem anúncios</span>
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

      {lyricsOpen && <LyricsPanel />}
      {queueOpen && <QueuePanel />}
      {nowPlayingOpen && <NowPlaying />}

      <PlayerBar />
    </div>
  );
}
