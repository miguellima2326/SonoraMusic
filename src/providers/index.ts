import type { Album, SearchResult, Track } from "../types";
import { archive } from "./archive";
import { audius } from "./audius";
import { radio } from "./radio";
import type { MusicProvider } from "./types";

export const providers: MusicProvider[] = [audius, archive, radio];

export { archive, audius, radio };

/**
 * Consulta todas as fontes em paralelo. Se uma cair, as outras continuam.
 */
export async function searchEverything(query: string): Promise<SearchResult> {
  const [audiusResult, archiveResult, radioResult] = await Promise.allSettled([
    audius.search!(query),
    archive.searchAlbums!(query),
    radio.search!(query),
  ]);

  const tracks: Track[] = audiusResult.status === "fulfilled" ? audiusResult.value : [];
  const stations: Track[] = radioResult.status === "fulfilled" ? radioResult.value : [];
  const albums: Album[] = archiveResult.status === "fulfilled" ? archiveResult.value : [];

  const allFailed = [audiusResult, archiveResult, radioResult].every((r) => r.status === "rejected");
  if (allFailed) throw new Error("Todas as fontes falharam. Verifique sua conexão.");

  return { tracks, stations, albums };
}
