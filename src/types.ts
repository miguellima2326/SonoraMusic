export type Source = "audius" | "archive" | "radio" | "spotify";

export interface Track {
  id: string;
  title: string;
  artist: string;
  artwork?: string;
  /** Segundos. Ausente em rádios (transmissão ao vivo). */
  duration?: number;
  /** Vazio para faixas do Spotify (o áudio toca no app deles). */
  streamUrl: string;
  source: Source;
  /** URI spotify:track:... quando source === "spotify". */
  uri?: string;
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
  spotify: Track[];
}
