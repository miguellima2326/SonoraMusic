import { usePlayer } from "../store/player";
import type { Track } from "../types";
import { formatTime } from "../lib/format";
import { Cover } from "./Cover";
import { HeartIcon } from "./Icons";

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

  return (
    <div className="rows">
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
