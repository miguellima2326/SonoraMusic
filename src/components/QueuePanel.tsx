import { useCallback, useEffect, useState } from "react";
import { formatTime } from "../lib/format";
import { isConnected } from "../lib/spotify-auth";
import { getQueue } from "../lib/spotify-player";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import type { Track } from "../types";
import { Cover } from "./Cover";
import { CloseIcon } from "./Icons";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function QueuePanel() {
  const toggleQueue = useSettings((state) => state.toggleQueue);
  const playing = usePlayer((state) => state.playing);
  const currentId = usePlayer((state) => state.current()?.id);

  const [tab, setTab] = useState<"queue" | "recent">("queue");
  const recent = useSettings((state) => state.recent);
  const [current, setCurrent] = useState<Track | undefined>();
  const [next, setNext] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const connected = isConnected();

  const load = useCallback(async () => {
    if (!connected) {
      setLoading(false);
      return;
    }
    try {
      const result = await getQueue();
      setCurrent(result.current);
      setNext(result.next);
      setError(null);
    } catch (err: unknown) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [connected]);

  useEffect(() => {
    void load();
  }, [load, currentId]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(timer);
  }, [playing, load]);

  const jump = (index: number) => {
    if (next.length === 0) return;
    usePlayer.getState().playQueue(next, Math.min(index, next.length - 1));
  };

  return (
    <aside className="panel">
      <div className="panel-head">
        <div className="panel-tabs">
          <button className={`chip ${tab === "queue" ? "active" : ""}`} onClick={() => setTab("queue")}>
            Fila
          </button>
          <button className={`chip ${tab === "recent" ? "active" : ""}`} onClick={() => setTab("recent")}>
            Recentes
          </button>
        </div>
        <button className="icon-btn" onClick={toggleQueue} aria-label="Fechar fila">
          <CloseIcon size={17} />
        </button>
      </div>

      <div className="panel-body">
        {tab === "recent" ? (
          recent.length === 0 ? (
            <div className="panel-empty">Nada tocado ainda.</div>
          ) : (
            recent.map((track, index) => (
              <button
                key={`${track.id}-${index}`}
                className="q-row"
                onClick={() => usePlayer.getState().playQueue(recent, index)}
                title="Tocar de novo"
              >
                <Cover src={track.artwork} alt={track.title} iconSize={16} />
                <div className="q-meta">
                  <strong>{track.title}</strong>
                  <span>{track.artist}</span>
                </div>
                {track.duration !== undefined && (
                  <span className="q-dur">{formatTime(track.duration)}</span>
                )}
              </button>
            ))
          )
        ) : !connected ? (
          <div className="panel-empty">Conecte o Spotify para ver a fila.</div>
        ) : loading ? (
          <div className="panel-empty">
            <span className="spinner" />
            Carregando fila…
          </div>
        ) : error ? (
          <div className="panel-empty">{error}</div>
        ) : !current && next.length === 0 ? (
          <div className="panel-empty">A fila do Spotify está vazia.</div>
        ) : (
          <>
            {current && (
              <>
                <span className="panel-label">Tocando agora</span>
                <div className="q-row current">
                  <Cover src={current.artwork} alt={current.title} iconSize={16} />
                  <div className="q-meta">
                    <strong>{current.title}</strong>
                    <span>{current.artist}</span>
                  </div>
                </div>
              </>
            )}

            {next.length > 0 && (
              <>
                <span className="panel-label">A seguir · {next.length}</span>
                {next.map((track, index) => (
                  <button
                    key={`${track.id}-${index}`}
                    className="q-row"
                    onClick={() => jump(index)}
                    title="Tocar a partir daqui"
                  >
                    <Cover src={track.artwork} alt={track.title} iconSize={16} />
                    <div className="q-meta">
                      <strong>{track.title}</strong>
                      <span>{track.artist}</span>
                    </div>
                    {track.duration !== undefined && (
                      <span className="q-dur">{formatTime(track.duration)}</span>
                    )}
                  </button>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
