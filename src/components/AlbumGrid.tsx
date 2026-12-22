import type { Album } from "../types";
import { Cover } from "./Cover";

interface AlbumGridProps {
  albums: Album[];
  onOpen: (album: Album) => void;
}

export function AlbumGrid({ albums, onOpen }: AlbumGridProps) {
  return (
    <div className="grid">
      {albums.map((album) => (
        <button key={album.id} className="card" onClick={() => onOpen(album)}>
          <Cover src={album.artwork} alt={album.title} iconSize={26} />
          <strong>{album.title}</strong>
          <small>
            {album.artist}
            {album.year ? ` · ${album.year}` : ""}
          </small>
        </button>
      ))}
    </div>
  );
}
