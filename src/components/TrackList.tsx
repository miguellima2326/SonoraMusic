import { useEffect, useRef, useState } from "react";
import { formatTime } from "../lib/format";
import { addToQueue } from "../lib/spotify-player";
import { isLiked, usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import type { Track } from "../types";
import { Cover } from "./Cover";
import { HeartIcon, MoreIcon, PlusIcon } from "./Icons";
import { TrackMenu } from "./TrackMenu";

const SOURCE_LABEL: Record<Track["source"], string> = {
  audius: "Audius",
  archive: "Archive",
  radio: "Rádio",
  spotify: "Spotify",
};

interface TrackListProps {
  tracks: Track[];
  onPlay: (tracks: Track[], index: number) => void;
  /** Contagem local de reproduções por id de faixa (opcional). */
  playCounts?: Record<string, number>;
  onArtist?: (track: Track) => void;
  onAlbum?: (track: Track) => void;
  /** Playlist editável: remover faixa e arrastar para reordenar. */
  onRemove?: (track: Track, index: number) => void;
  onReorder?: (from: number, to: number) => void;
}

export function TrackList({ tracks, onPlay, playCounts, onArtist, onAlbum, onRemove, onReorder }: TrackListProps) {
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const currentId = usePlayer((state) => state.current()?.id);
  const playing = usePlayer((state) => state.playing);
  const favorites = usePlayer((state) => state.favorites);
  const liked = usePlayer((state) => state.liked);
  const loadLiked = usePlayer((state) => state.loadLiked);
  useEffect(() => loadLiked(tracks), [tracks, loadLiked]);
  const toggleFavorite = usePlayer((state) => state.toggleFavorite);
  const setError = usePlayer((state) => state.setError);
  const compact = useSettings((state) => state.compactRows);

  const [addedId, setAddedId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ track: Track; x: number; y: number } | null>(null);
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
        const isFavorite = isLiked({ favorites, liked }, track);
        const live = track.duration === undefined;

        return (
          <div
            key={track.id}
            className={`row ${isCurrent ? "active" : ""} ${
              drag?.from === index ? "dragging" : ""
            } ${drag && drag.over === index && drag.from !== index ? (drag.from < index ? "drop-after" : "drop-before") : ""}`}
            draggable={Boolean(onReorder)}
            onDragStart={(event) => {
              if (!onReorder) return;
              event.dataTransfer.effectAllowed = "move";
              setDrag({ from: index, over: index });
            }}
            onDragOver={(event) => {
              if (!drag) return;
              event.preventDefault();
              if (drag.over !== index) setDrag({ ...drag, over: index });
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (drag && drag.from !== index) onReorder?.(drag.from, index);
              setDrag(null);
            }}
            onDragEnd={() => setDrag(null)}
            onClick={() => onPlay(tracks, index)}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu({ track, x: event.clientX, y: event.clientY });
            }}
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
              <span>
                {onArtist && track.artistId ? (
                  <button
                    className="artist-link"
                    onClick={(event) => {
                      event.stopPropagation();
                      onArtist(track);
                    }}
                    title="Ver artista"
                  >
                    {track.artist}
                  </button>
                ) : (
                  track.artist
                )}
              </span>
            </div>

            {playCounts && playCounts[track.id] ? (
              <span className="plays" title="Reproduções no Sonora">
                {playCounts[track.id]}×
              </span>
            ) : null}

            <span className="src" title={track.releaseDate ? `Lançamento: ${track.releaseDate}` : undefined}>
              {track.releaseDate ? track.releaseDate.slice(0, 4) : SOURCE_LABEL[track.source]}
            </span>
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

            <button
              className="fav more"
              onClick={(event) => {
                event.stopPropagation();
                const box = event.currentTarget.getBoundingClientRect();
                setMenu({ track, x: box.left, y: box.bottom + 4 });
              }}
              aria-label="Mais opções"
              title="Mais opções"
            >
              <MoreIcon size={17} />
            </button>
          </div>
        );
      })}
      {menu && (
        <TrackMenu
          track={menu.track}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          onArtist={onArtist}
          onAlbum={onAlbum}
          onRemove={
            onRemove
              ? (track) => onRemove(track, tracks.findIndex((t) => t.id === track.id))
              : undefined
          }
        />
      )}
    </div>
  );
}
