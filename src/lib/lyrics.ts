import type { Track } from "../types";

export interface LyricLine {
  /** Segundos; null quando a letra é só texto (sem sincronia). */
  time: number | null;
  text: string;
}

export interface Lyrics {
  lines: LyricLine[];
  synced: boolean;
}

interface LrclibResult {
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const cache = new Map<string, Lyrics | null>();

/** Remove ruído comum dos títulos para melhorar a busca no LRCLIB. */
function cleanTitle(title: string): string {
  return title
    .replace(/\s*[([][^)\]]*(feat\.?|ft\.?|with|remaster|remastered|version|edit|live|ao vivo|mono|stereo)[^)\]]*[)\]]/gi, "")
    .replace(/\s+-\s+(remaster(ed)?|live|ao vivo|radio edit|single version).*$/i, "")
    .trim();
}

function cleanArtist(artist: string): string {
  // "A, B & C" -> usa o primeiro artista
  return artist.split(/\s*(?:,|&|feat\.?|ft\.?|x)\s*/i)[0]?.trim() || artist;
}

/** Interpreta o formato LRC: [mm:ss.xx] ou [mm:ss:xx], várias tags por linha. */
export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];

  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if (stamps.length === 0) continue;

    const text = raw.replace(/\[[^\]]*\]/g, "").trim();
    // linhas vazias entre estrofes são mantidas como respiro
    for (const stamp of stamps) {
      const minutes = Number(stamp[1]);
      const seconds = Number(stamp[2]);
      const fractionRaw = stamp[3] ?? "0";
      const fraction = Number(fractionRaw) / 10 ** fractionRaw.length;
      lines.push({ time: minutes * 60 + seconds + fraction, text });
    }
  }

  return lines.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
}

function score(result: LrclibResult, duration?: number): number {
  let value = 0;
  if (result.syncedLyrics) value += 10;
  if (result.instrumental) value -= 20;
  if (duration && result.duration) value -= Math.min(10, Math.abs(result.duration - duration));
  return value;
}

export async function fetchLyrics(track: Track): Promise<Lyrics | null> {
  const key = `${track.id}|${track.title}|${track.artist}`;
  if (cache.has(key)) return cache.get(key) ?? null;

  const params = new URLSearchParams({
    track_name: cleanTitle(track.title),
    artist_name: cleanArtist(track.artist),
    limit: "8",
  });

  const res = await fetch(`https://lrclib.net/api/search?${params.toString()}`);
  if (!res.ok) throw new Error(`LRCLIB respondeu HTTP ${res.status}`);

  const results = (await res.json()) as LrclibResult[];
  if (!Array.isArray(results) || results.length === 0) {
    cache.set(key, null);
    return null;
  }

  const best = [...results].sort((a, b) => score(b, track.duration) - score(a, track.duration))[0];
  if (!best) {
    cache.set(key, null);
    return null;
  }

  if (best.instrumental) {
    const instrumental: Lyrics = { lines: [{ time: null, text: "♪ Instrumental ♪" }], synced: false };
    cache.set(key, instrumental);
    return instrumental;
  }

  const syncedLines = best.syncedLyrics ? parseLrc(best.syncedLyrics) : [];
  const lyrics: Lyrics | null =
    syncedLines.length > 0
      ? { lines: syncedLines, synced: true }
      : best.plainLyrics
        ? {
            lines: best.plainLyrics.split(/\r?\n/).map((text) => ({ time: null, text })),
            synced: false,
          }
        : null;

  cache.set(key, lyrics);
  return lyrics;
}
