import type { Track } from "../types";
import { Carousel } from "./Carousel";
import { Cover } from "./Cover";

interface CardGridProps {
  tracks: Track[];
  onPlay: (tracks: Track[], index: number) => void;
  carousel?: boolean;
}

export function CardGrid({ tracks, onPlay, carousel }: CardGridProps) {
  const cards = tracks.map((track, index) => (
    <button key={track.id} className="card" onClick={() => onPlay(tracks, index)}>
      <Cover src={track.artwork} alt={track.title} iconSize={26} />
      <strong>{track.title}</strong>
      <small>{track.artist}</small>
    </button>
  ));
  return carousel ? <Carousel>{cards}</Carousel> : <div className="grid">{cards}</div>;
}
