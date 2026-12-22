import { isConnected } from "../lib/spotify-auth";
import { searchSpotifyTracks, topTracks } from "../lib/spotify-player";
import type { Track } from "../types";
import type { MusicProvider } from "./types";

export const spotify: MusicProvider = {
  id: "spotify",
  label: "Spotify",
  search: (query) => searchSpotifyTracks(query, 25),
  trending: () => topTracks(30),
};

export function spotifyConnected(): boolean {
  return isConnected();
}

export function spotifyTrending(): Promise<Track[]> {
  return topTracks(20);
}
