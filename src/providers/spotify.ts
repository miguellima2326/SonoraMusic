import { isConnected } from "../lib/spotify-auth";
import { searchSpotifyTracks } from "../lib/spotify-player";
import type { MusicProvider } from "./types";

export const spotify: MusicProvider = {
  id: "spotify",
  label: "Spotify",
  search: (query) => searchSpotifyTracks(query, 25),
};

export function spotifyConnected(): boolean {
  return isConnected();
}
