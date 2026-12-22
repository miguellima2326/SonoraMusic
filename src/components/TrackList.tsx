import { useRef, useState } from "react";
import { formatTime } from "../lib/format";
import { addToQueue } from "../lib/spotify-player";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import type { Track } from "../types";
import { Cover } from "./Cover";
import { HeartIcon, PlusIcon } from "./Icons";

const SOURCE_LABEL: Record<Track["source"], string> = {
  audius: "Audius",
  archive: "Archive",
  radio: "Rádio",
  spotify: "Spotify",
};

interface TrackListProps {
  tracks: Track[];
  onPlay: (tracks: Track[], index: number) => void;
}

export function TrackList({ tracks, onPlay }: TrackListProps) {
  const currentId = usePlayer((state) => state.current()?.id);
  const playing = usePlayer((state) => state.playing);
  const favorites = usePlayer((state) => state.favorites);
  const toggleFavorite = usePlayer((state) => state.toggleFavorite);
  const setError = usePlayer((state) => state.setError);
  const compact = useSettings((state) => state.compactRows);

  const [addedId, setAddedId] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  const queue = (track: Track) => {
    if (!track.uri) return;
    addToQueue(track.uri)
      .then(() => {
        setAddedId(track.id);
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setAddedId(null), 1600);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Não consegui adicionar à fila.");
      });
  };

  return (
    <div className={`rows ${compact ? "compact" : ""}`}>
      {tracks.map((track, index) => {
        const isCurrent = track.id === currentId;
        const isFavorite = favorites.some((item) => item.id === track.id);
        const live = track.duration === undefined;

        return (
          <div
            key={track.id}
            className={`row ${isCurrent ? "active" : ""}`}
            onClick={() => onPlay(tracks, index)}
          >
            <span className="idx">
              {isCurrent && playing ? (
                <span className="eq">
                  <i />
                  <i />
                  <i />
                </span>
              ) : (
                index + 1
              )}
            </span>

            <Cover src={track.artwork} alt={track.title} iconSize={16} />

            <div className="meta">
              <strong>{track.title}</strong>
              <span>{track.artist}</span>
            </div>

            <span className="src">{SOURCE_LABEL[track.source]}</span>
            <span className="dur">{live ? "AO VIVO" : formatTime(track.duration)}</span>

            {track.uri && (
              <button
                className={`fav ${addedId === track.id ? "added" : ""}`}
                onClick={(event) => {
                  event.stopPropagation();
                  queue(track);
                }}
                aria-label="Adicionar à fila"
                title={addedId === track.id ? "Adicionado à fila" : "Adicionar à fila"}
              >
                <PlusIcon size={16} />
              </button>
            )}

            <button
              className={`fav ${isFavorite ? "on" : ""}`}
              onClick={(event) => {
                event.stopPropagation();
                toggleFavorite(track);
              }}
              aria-label={isFavorite ? "Remover das favoritas" : "Adicionar às favoritas"}
            >
              <HeartIcon size={16} filled={isFavorite} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
