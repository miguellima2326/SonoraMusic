import type { Track } from "../types";
import type { MusicProvider } from "./types";

const BASE = "https://de1.api.radio-browser.info";

interface Station {
  stationuuid: string;
  name: string;
  url: string;
  url_resolved?: string;
  favicon?: string;
  country?: string;
  tags?: string;
  codec?: string;
  bitrate?: number;
}

function toTrack(station: Station): Track {
  return {
    id: `radio:${station.stationuuid}`,
    title: station.name.trim(),
    artist: station.country?.trim() || "Rádio online",
    artwork: station.favicon || undefined,
    streamUrl: station.url_resolved || station.url,
    source: "radio",
  };
}

async function get(path: string): Promise<Track[]> {
  const res = await fetch(`${BASE}${path}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Radio Browser respondeu ${res.status}`);
  const stations = (await res.json()) as Station[];
  return stations
    .filter((station) => Boolean(station.url_resolved || station.url))
    .map(toTrack);
}

export const radio: MusicProvider = {
  id: "radio",
  label: "Rádio",
  search: (query) =>
    get(
      `/json/stations/search?name=${encodeURIComponent(
        query,
      )}&limit=30&hidebroken=true&order=clickcount&reverse=true`,
    ),
  trending: () =>
    get("/json/stations/search?limit=30&hidebroken=true&order=clickcount&reverse=true"),
};
