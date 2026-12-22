import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CardGrid } from "./components/CardGrid";
import { Cover } from "./components/Cover";
import { CloseIcon, PlayIcon, SearchIcon } from "./components/Icons";
import { LyricsPanel } from "./components/LyricsPanel";
import { PlayerBar } from "./components/PlayerBar";
import { QueuePanel } from "./components/QueuePanel";
import { Loader, Section } from "./components/Section";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { SpotifyView } from "./components/SpotifyView";
import { TrackList } from "./components/TrackList";
import { applyAccent, extractAccent } from "./lib/accent";
import { audio } from "./lib/audio";
import {
  getAlbum,
  getPlaylist,
  getTrack,
  playlistTracks,
  searchAll,
  topTracks,
  type SearchAllResult,
  type SpotifyAlbum,
  type SpotifyPlaylist,
} from "./lib/spotify-player";
import { spotifyConnected } from "./providers/spotify";
import { usePlayer } from "./store/player";
import { useSettings } from "./store/settings";
import type { Album, Track } from "./types";

export type ViewKind = "home" | "search" | "favorites" | "album" | "spotify" | "settings";

const EMPTY_RESULTS: SearchAllResult = { tracks: [], albums: [], playlists: [] };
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

export default function App() {
  const [view, setView] = useState<ViewKind>("home");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchAllResult>(EMPTY_RESULTS);
  const [searching, setSearching] = useState(false);
  const [top, setTop] = useState<Track[]>([]);
  const [topLoading, setTopLoading] = useState(true);
  const [spotifyTick, setSpotifyTick] = useState(0);
  const [album, setAlbum] = useState<AlbumViewState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const favorites = usePlayer((state) => state.favorites);
  const storeError = usePlayer((state) => state.error);

  const theme = useSettings((state) => state.theme);
  const accent = useSettings((state) => state.accent);
  const accentFromArt = useSettings((state) => state.accentFromArt);
  const lyricsOpen = useSettings((state) => state.lyricsOpen);
  const queueOpen = useSettings((state) => state.queueOpen);
  const searchHistory = useSettings((state) => state.searchHistory);
  const currentArtwork = usePlayer((state) =>
    state.index >= 0 ? state.queue[state.index]?.artwork : undefined,
  );

  const play = useCallback((tracks: Track[], index: number) => {
    usePlayer.getState().playQueue(tracks, index);
  }, []);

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

  // Top do mês (reconsulta quando o Spotify conecta/desconecta)
  useEffect(() => {
    if (!spotifyConnected()) {
      setTop([]);
      setTopLoading(false);
      return;
    }

    let alive = true;
    setTopLoading(true);

    topTracks(30)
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
  }, [spotifyTick]);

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
            result.playlists.length > 0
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

          {topLoading ? (
            <Loader label="Carregando seu top…" />
          ) : top.length > 0 ? (
            <Section title="Seu top do mês" hint={`${top.length} faixas`}>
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
      results.playlists.length === 0
    ) {
      body = <div className="empty">Nada encontrado para “{term}”.</div>;
    } else {
      body = (
        <>
          {results.tracks.length > 0 && (
            <Section title="Músicas" hint={`${results.tracks.length} no Spotify`}>
              <TrackList tracks={results.tracks} onPlay={play} />
            </Section>
          )}

          {results.albums.length > 0 && (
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

          {results.playlists.length > 0 && (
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
            <button
              className="primary"
              disabled={album.tracks.length === 0}
              onClick={() => album.tracks.length > 0 && play(album.tracks, 0)}
            >
              <PlayIcon size={17} /> Tocar {album.kind === "album" ? "álbum" : "playlist"}
            </button>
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
                else if (view === "search") setView("search");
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
          {body}
        </div>
      </main>

      {lyricsOpen && <LyricsPanel />}
      {queueOpen && <QueuePanel />}

      <PlayerBar />
    </div>
  );
}
