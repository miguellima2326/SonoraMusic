import type { Track } from "../types";
import { Cover } from "./Cover";

interface CardGridProps {
  tracks: Track[];
  onPlay: (tracks: Track[], index: number) => void;
}

export function CardGrid({ tracks, onPlay }: CardGridProps) {
  return (
    <div className="grid">
      {tracks.map((track, index) => (
        <button key={track.id} className="card" onClick={() => onPlay(tracks, index)}>
          <Cover src={track.artwork} alt={track.title} iconSize={26} />
          <strong>{track.title}</strong>
          <small>{track.artist}</small>
        </button>
      ))}
    </div>
  );
}
