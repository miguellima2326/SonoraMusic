export type Source = "audius" | "archive" | "radio";

export interface Track {
  id: string;
  title: string;
  artist: string;
  artwork?: string;
  /** Segundos. Ausente em rádios (transmissão ao vivo). */
  duration?: number;
  streamUrl: string;
  source: Source;
  permalink?: string;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  artwork?: string;
  year?: string;
}

export interface SearchResult {
  tracks: Track[];
  stations: Track[];
  albums: Album[];
}
