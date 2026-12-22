import { useEffect, useMemo, useRef, useState } from "react";
import { fetchLyrics, type Lyrics } from "../lib/lyrics";
import { formatTime } from "../lib/format";
import { usePlayer } from "../store/player";
import type { Track } from "../types";

/** Busca a letra da música tocando e calcula a linha atual. */
export function useLyrics(track: Track | undefined) {
  const position = usePlayer((state) => state.position);
  const [lyrics, setLyrics] = useState<Lyrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trackId = track?.id;
  const title = track?.title;
  const artist = track?.artist;

  useEffect(() => {
    if (!trackId || !title || !artist) {
      setLyrics(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    setLyrics(null);
    fetchLyrics({ id: trackId, title, artist, streamUrl: "", source: "spotify" })
      .then((result) => {
        if (alive) setLyrics(result);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : "Erro ao buscar a letra");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [trackId, title, artist]);

  const activeIndex = useMemo(() => {
    if (!lyrics?.synced) return -1;
    let active = -1;
    for (let i = 0; i < lyrics.lines.length; i++) {
      const time = lyrics.lines[i].time;
      if (time !== null && time <= position + 0.3) active = i;
      else break;
    }
    return active;
  }, [lyrics, position]);

  return { lyrics, loading, error, activeIndex };
}

/** Corpo da letra (carregando, erro ou as linhas sincronizadas). */
export function LyricsBody({ track, className }: { track: Track | undefined; className?: string }) {
  const seek = usePlayer((state) => state.seek);
  const { lyrics, loading, error, activeIndex } = useLyrics(track);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeIndex < 0) return;
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-line="${activeIndex}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeIndex]);

  return (
    <div className={className ?? "panel-body lyrics-body"} ref={bodyRef}>
      {!track ? (
        <div className="panel-empty">Toque uma música para ver a letra.</div>
      ) : loading ? (
        <div className="panel-empty">
          <span className="spinner" />
          Buscando letra…
        </div>
      ) : error ? (
        <div className="panel-empty">{error}</div>
      ) : !lyrics ? (
        <div className="panel-empty">Nenhuma letra encontrada no LRCLIB para esta faixa.</div>
      ) : (
        lyrics.lines.map((line, index) => {
          if (line.text === "") return <div key={index} className="lyric-gap" />;
          const active = index === activeIndex;
          const past = lyrics.synced && activeIndex >= 0 && index < activeIndex;
          return (
            <button
              key={index}
              data-line={index}
              className={`lyric-line ${active ? "active" : ""} ${past ? "past" : ""}`}
              disabled={!lyrics.synced || line.time === null}
              onClick={() => line.time !== null && seek(line.time)}
              title={lyrics.synced && line.time !== null ? formatTime(line.time) : undefined}
            >
              {line.text}
            </button>
          );
        })
      )}
    </div>
  );
}
