import type { Track } from "../types";
import type { MusicProvider } from "./types";

const APP_NAME = "Sonora";

interface AudiusTrack {
  id: string;
  title: string;
  duration?: number;
  artwork?: Record<string, string> | null;
  user?: { name?: string; handle?: string };
  permalink?: string;
}

let nodePromise: Promise<string> | null = null;

/**
 * O Audius é descentralizado: primeiro pedimos a lista de nós de
 * descoberta e escolhemos um. Sem chave, sem cadastro.
 */
async function getNode(): Promise<string> {
  if (!nodePromise) {
    nodePromise = fetch("https://api.audius.co")
      .then((res) => {
        if (!res.ok) throw new Error(`Audius respondeu ${res.status}`);
        return res.json() as Promise<{ data?: string[] }>;
      })
      .then((json) => {
        const nodes = json.data ?? [];
        if (nodes.length === 0) throw new Error("Nenhum nó do Audius disponível");
        return nodes[Math.floor(Math.random() * nodes.length)];
      })
      .catch((err) => {
        nodePromise = null;
        throw err;
      });
  }
  return nodePromise;
}

function toTrack(track: AudiusTrack, node: string): Track {
  return {
    id: `audius:${track.id}`,
    title: track.title,
    artist: track.user?.name ?? "Artista desconhecido",
    artwork: track.artwork?.["480x480"] ?? track.artwork?.["150x150"],
    duration: track.duration,
    streamUrl: `${node}/v1/tracks/${track.id}/stream?app_name=${encodeURIComponent(APP_NAME)}`,
    source: "audius",
    permalink: track.permalink ? `https://audius.co${track.permalink}` : undefined,
  };
}

async function getTracks(path: string): Promise<Track[]> {
  const node = await getNode();
  const res = await fetch(`${node}${path}`);
  if (!res.ok) throw new Error(`Audius respondeu ${res.status}`);
  const json = (await res.json()) as { data?: AudiusTrack[] };
  return (json.data ?? []).map((track) => toTrack(track, node));
}

export const audius: MusicProvider = {
  id: "audius",
  label: "Audius",
  search: (query) =>
    getTracks(
      `/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=${APP_NAME}&limit=40`,
    ),
  trending: () => getTracks(`/v1/tracks/trending?app_name=${APP_NAME}&time=week&limit=40`),
};
