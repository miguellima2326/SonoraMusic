import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AlbumGrid } from "./components/AlbumGrid";
import { CardGrid } from "./components/CardGrid";
import { Cover } from "./components/Cover";
import { PlayIcon, SearchIcon } from "./components/Icons";
import { PlayerBar } from "./components/PlayerBar";
import { Sidebar } from "./components/Sidebar";
import { TrackList } from "./components/TrackList";
import { audio } from "./lib/audio";
import { archive, audius, radio, searchEverything } from "./providers";
import { usePlayer } from "./store/player";
import type { Album, SearchResult, Track } from "./types";

export type ViewKind = "home" | "search" | "favorites" | "radio" | "album";

const EMPTY_RESULTS: SearchResult = { tracks: [], stations: [], albums: [] };

export default function App() {
  const [view, setView] = useState<ViewKind>("home");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult>(EMPTY_RESULTS);
  const [searching, setSearching] = useState(false);
  const [trending, setTrending] = useState<Track[]>([]);
  const [stations, setStations] = useState<Track[]>([]);
  const [homeLoading, setHomeLoading] = useState(true);
  const [album, setAlbum] = useState<{
    data: Album;
    tracks: Track[];
    loading: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const favorites = usePlayer((state) => state.favorites);
  const playing = usePlayer((state) => state.playing);

  const play = useCallback((tracks: Track[], index: number) => {
    usePlayer.getState().playQueue(tracks, index);
  }, []);

  // Destaques da home
  useEffect(() => {
    let alive = true;

    void Promise.allSettled([audius.trending!(), radio.trending!()]).then(([trendingResult, radioResult]) => {
      if (!alive) return;

      if (trendingResult.status === "fulfilled") setTrending(trendingResult.value);
      if (radioResult.status === "fulfilled") setStations(radioResult.value);

      if (trendingResult.status === "rejected" && radioResult.status === "rejected") {
        setError("As APIs não responderam. Verifique sua conexão com a internet.");
      }

      setHomeLoading(false);
    });

    return () => {
      alive = false;
    };
  }, []);

  // Busca com debounce
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults(EMPTY_RESULTS);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);

    const timer = window.setTimeout(() => {
      searchEverything(term)
        .then((result) => {
          if (!cancelled) setResults(result);
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : "Erro na busca");
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 400);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  // Ponte entre o elemento <audio> e o estado global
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
    const onError = () => {
      store().setBuffering(false);
      store().setPlaying(false);
      setError("Não consegui tocar esta faixa. Tente outra.");
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onMetadata);
    audio.addEventListener("durationchange", onMetadata);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("error", onError);

    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onMetadata);
      audio.removeEventListener("durationchange", onMetadata);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("error", onError);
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

  // Se o áudio não avançar, provavelmente faltam codecs (comum no Linux)
  useEffect(() => {
    if (!playing) return;

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const player = usePlayer.getState();

      if (player.position > 0.5) {
        window.clearInterval(timer);
        return;
      }

      if (Date.now() - startedAt > 12000) {
        window.clearInterval(timer);
        setError(
          "O áudio não está tocando. No Linux, instale os codecs: " +
            "sudo pacman -S gst-plugins-good gst-plugins-ugly gst-libav",
        );
      }
    }, 2000);

    return () => window.clearInterval(timer);
  }, [playing]);

  const openAlbum = useCallback(async (item: Album) => {
    setView("album");
    setError(null);
    setAlbum({ data: item, tracks: [], loading: true });

    try {
      const tracks = await archive.albumTracks!(item.id);
      setAlbum({ data: item, tracks, loading: false });
    } catch {
      setAlbum({ data: item, tracks: [], loading: false });
      setError("Não consegui abrir este álbum. Tente outro.");
    }
  }, []);

  const navigate = (next: ViewKind) => {
    setView(next);
    setError(null);
  };

  let body: ReactNode = null;

  if (view === "home") {
    body = (
      <>
        <section className="hero">
          <span className="pill">Sem anúncios · Sem login</span>
          <h2>Música livre, direto na sua máquina.</h2>
          <p>
            Streaming do Audius, Internet Archive e rádios do mundo inteiro. Nada para baixar,
            nenhuma conta para criar, nenhuma propaganda.
          </p>
          <button
            className="primary"
            onClick={() => trending.length > 0 && play(trending, 0)}
            disabled={trending.length === 0}
          >
            <PlayIcon size={17} /> Tocar em alta
          </button>
        </section>

        {homeLoading ? (
          <Loader label="Buscando destaques…" />
        ) : (
          <>
            <Section title="Em alta no Audius" hint={`${trending.length} faixas`}>
              <CardGrid tracks={trending} onPlay={play} />
            </Section>

            <Section title="Rádios populares" hint="ao vivo">
              <TrackList tracks={stations.slice(0, 12)} onPlay={play} />
            </Section>
          </>
        )}
      </>
    );
  } else if (view === "search") {
    const term = query.trim();

    if (term.length < 2) {
      body = <div className="empty">Digite pelo menos 2 letras para buscar.</div>;
    } else if (searching) {
      body = <Loader label={`Buscando “${term}”…`} />;
    } else if (
      results.tracks.length === 0 &&
      results.stations.length === 0 &&
      results.albums.length === 0
    ) {
      body = <div className="empty">Nada encontrado para “{term}”.</div>;
    } else {
      body = (
        <>
          {results.tracks.length > 0 && (
            <Section title="Músicas" hint={`${results.tracks.length} no Audius`}>
              <TrackList tracks={results.tracks} onPlay={play} />
            </Section>
          )}

          {results.stations.length > 0 && (
            <Section title="Rádios" hint="ao vivo">
              <TrackList tracks={results.stations} onPlay={play} />
            </Section>
          )}

          {results.albums.length > 0 && (
            <Section title="Álbuns e coleções" hint="Internet Archive">
              <AlbumGrid albums={results.albums} onOpen={openAlbum} />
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
  } else if (view === "radio") {
    body = homeLoading ? (
      <Loader label="Carregando rádios…" />
    ) : (
      <Section title="Rádios ao vivo" hint={`${stations.length} estações`}>
        <TrackList tracks={stations} onPlay={play} />
      </Section>
    );
  } else if (view === "album" && album) {
    body = (
      <>
        <div className="album-head">
          <Cover src={album.data.artwork} alt={album.data.title} iconSize={44} />
          <div>
            <span className="pill">Internet Archive</span>
            <h2>{album.data.title}</h2>
            <p>
              {album.data.artist}
              {album.data.year ? ` · ${album.data.year}` : ""}
            </p>
            <button
              className="primary"
              disabled={album.tracks.length === 0}
              onClick={() => album.tracks.length > 0 && play(album.tracks, 0)}
            >
              <PlayIcon size={17} /> Tocar álbum
            </button>
          </div>
        </div>

        {album.loading ? (
          <Loader label="Abrindo álbum…" />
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
              placeholder="Buscar músicas, artistas, rádios, álbuns…"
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
          {error && (
            <div className="error" onClick={() => setError(null)}>
              {error}
            </div>
          )}
          {body}
        </div>
      </main>

      <PlayerBar />
    </div>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="section">
      <div className="section-head">
        <h3>{title}</h3>
        {hint && <span>{hint}</span>}
      </div>
      {children}
    </section>
  );
}

function Loader({ label }: { label: string }) {
  return (
    <div className="loader">
      <span className="spinner" />
      <span>{label}</span>
    </div>
  );
}
