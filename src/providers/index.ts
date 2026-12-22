import type { Album, SearchResult, Track } from "../types";
import { archive } from "./archive";
import { audius } from "./audius";
import { radio } from "./radio";
import { spotify } from "./spotify";
import { isConnected } from "../lib/spotify-auth";
import type { MusicProvider } from "./types";

export const providers: MusicProvider[] = [spotify, audius, archive, radio];

export { archive, audius, radio, spotify };

/**
 * Consulta todas as fontes em paralelo. Se uma cair, as outras continuam.
 */
export async function searchEverything(query: string): Promise<SearchResult> {
  const [audiusResult, archiveResult, radioResult, spotifyResult] = await Promise.allSettled([
    audius.search!(query),
    archive.searchAlbums!(query),
    radio.search!(query),
    isConnected() ? spotify.search!(query) : Promise.resolve<Track[]>([]),
  ]);

  const tracks: Track[] = audiusResult.status === "fulfilled" ? audiusResult.value : [];
  const stations: Track[] = radioResult.status === "fulfilled" ? radioResult.value : [];
  const albums: Album[] = archiveResult.status === "fulfilled" ? archiveResult.value : [];
  const spotifyTracks: Track[] =
    spotifyResult.status === "fulfilled" ? spotifyResult.value : [];

  const allFailed = [audiusResult, archiveResult, radioResult].every(
    (result) => result.status === "rejected",
  );
  if (allFailed) throw new Error("Todas as fontes falharam. Verifique sua conexão.");

  return { tracks, stations, albums, spotify: spotifyTracks };
}
