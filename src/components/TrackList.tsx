import { useEffect, useRef, useState } from "react";
import { copyText } from "../lib/clipboard";
import { formatTime } from "../lib/format";
import { addToQueue } from "../lib/spotify-player";
import { isLiked, usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import type { Track } from "../types";
import { Cover } from "./Cover";
import { HeartIcon, LinkIcon, PlusIcon } from "./Icons";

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
}

export function TrackList({ tracks, onPlay, playCounts, onArtist }: TrackListProps) {
  const currentId = usePlayer((state) => state.current()?.id);
  const playing = usePlayer((state) => state.playing);
  const favorites = usePlayer((state) => state.favorites);
  const liked = usePlayer((state) => state.liked);
  const loadLiked = usePlayer((state) => state.loadLiked);
  useEffect(() => loadLiked(tracks), [tracks, loadLiked]);
  const toggleFavorite = usePlayer((state) => state.toggleFavorite);
  const setError = usePlayer((state) => state.setError);
  const setNotice = usePlayer((state) => state.setNotice);
  const compact = useSettings((state) => state.compactRows);

  const [addedId, setAddedId] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  const copyLink = (track: Track) => {
    if (!track.permalink) return;
    void copyText(track.permalink).then((ok) => {
      if (ok) setNotice(`Link copiado: ${track.title}`);
      else setError("Não consegui copiar o link para a área de transferência.");
    });
  };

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

            <span className="src">{SOURCE_LABEL[track.source]}</span>
            <span className="dur">{live ? "AO VIVO" : formatTime(track.duration)}</span>

            {track.permalink && (
              <button
                className="fav"
                onClick={(event) => {
                  event.stopPropagation();
                  copyLink(track);
                }}
                aria-label="Copiar link"
                title="Copiar link do Spotify"
              >
                <LinkIcon size={15} />
              </button>
            )}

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
