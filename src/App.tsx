import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CardGrid } from "./components/CardGrid";
import { Cover } from "./components/Cover";
import { PlayIcon, SearchIcon } from "./components/Icons";
import { PlayerBar } from "./components/PlayerBar";
import { Loader, Section } from "./components/Section";
import { Sidebar } from "./components/Sidebar";
import { SpotifyView } from "./components/SpotifyView";
import { TrackList } from "./components/TrackList";
import { audio } from "./lib/audio";
import { playlistTracks, searchSpotifyTracks, topTracks, type SpotifyPlaylist } from "./lib/spotify-player";
import { spotifyConnected } from "./providers/spotify";
import { usePlayer } from "./store/player";
import type { Album, Track } from "./types";

export type ViewKind = "home" | "search" | "favorites" | "album" | "spotify";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function App() {
  const [view, setView] = useState<ViewKind>("home");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [searching, setSearching] = useState(false);
  const [top, setTop] = useState<Track[]>([]);
  const [topLoading, setTopLoading] = useState(true);
  const [spotifyTick, setSpotifyTick] = useState(0);
  const [album, setAlbum] = useState<{
    data: Album;
    tracks: Track[];
    loading: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const favorites = usePlayer((state) => state.favorites);
  const storeError = usePlayer((state) => state.error);

  const play = useCallback((tracks: Track[], index: number) => {
    usePlayer.getState().playQueue(tracks, index);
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
      setResults([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);

    const timer = window.setTimeout(() => {
      searchSpotifyTracks(term, 30)
        .then((tracks) => {
          if (!cancelled) setResults(tracks);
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

  // Atalhos: espaço, shift+setas
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;

      const player = usePlayer.getState();

      if (event.code === "Space") {
        event.preventDefault();
        player.toggle();
      } else if (event.code === "ArrowRight" && event.shiftKey) {
        event.preventDefault();
        player.next();
      } else if (event.code === "ArrowLeft" && event.shiftKey) {
        event.preventDefault();
        player.prev();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const openSpotifyPlaylist = useCallback(async (playlist: SpotifyPlaylist) => {
    const data: Album = {
      id: `spotify:${playlist.id}`,
      title: playlist.title,
      artist: playlist.owner,
      artwork: playlist.artwork,
    };

    setView("album");
    setError(null);
    setAlbum({ data, tracks: [], loading: true });

    try {
      const tracks = await playlistTracks(playlist.id);
      setAlbum({ data, tracks, loading: false });
    } catch (err: unknown) {
      setAlbum({ data, tracks: [], loading: false });
      setError(messageOf(err));
    }
  }, []);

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
      body = <div className="empty">Digite pelo menos 2 letras para buscar.</div>;
    } else if (searching) {
      body = <Loader label={`Buscando “${term}”…`} />;
    } else if (results.length === 0) {
      body = <div className="empty">Nada encontrado para “{term}”.</div>;
    } else {
      body = (
        <Section title="Músicas" hint={`${results.length} no Spotify`}>
          <TrackList tracks={results} onPlay={play} />
        </Section>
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
        onConnectionChange={bumpSpotify}
      />
    );
  } else if (view === "album" && album) {
    body = (
      <>
        <div className="album-head">
          <Cover src={album.data.artwork} alt={album.data.title} iconSize={44} />
          <div>
            <span className="pill">Spotify</span>
            <h2>{album.data.title}</h2>
            <p>{album.data.artist}</p>
            <button
              className="primary"
              disabled={album.tracks.length === 0}
              onClick={() => album.tracks.length > 0 && play(album.tracks, 0)}
            >
              <PlayIcon size={17} /> Tocar playlist
            </button>
          </div>
        </div>

        {album.loading ? (
          <Loader label="Abrindo playlist…" />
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
              value={query}
              placeholder="Buscar músicas, artistas, álbuns…"
              onChange={(event) => {
                const value = event.target.value;
                setQuery(value);
                if (value.trim()) setView("search");
                else if (view === "search") setView("home");
              }}
            />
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

      <PlayerBar />
    </div>
  );
}
