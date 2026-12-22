import type { Album, Track } from "../types";
import type { MusicProvider } from "./types";

interface ArchiveDoc {
  identifier: string;
  title?: string;
  creator?: string | string[];
  year?: string;
}

interface ArchiveFile {
  name: string;
  format?: string;
  length?: string;
  title?: string;
  artist?: string;
  track?: string;
}

/** Formatos que sabemos tocar, em ordem de preferência. */
const FORMAT_RANK = [
  "VBR MP3",
  "MP3",
  "128Kbps MP3",
  "256Kbps MP3",
  "64Kbps MP3",
  "Ogg Vorbis",
  "Flac",
  "24bit Flac",
];

function sanitize(query: string): string {
  return query.replace(/[\\:()[\]{}"~^]/g, " ").replace(/\s+/g, " ").trim();
}

function artistOf(creator: string | string[] | undefined): string {
  if (Array.isArray(creator)) return creator.join(", ") || "Internet Archive";
  return creator?.trim() || "Internet Archive";
}

function parseLength(value?: string): number | undefined {
  if (!value) return undefined;
  if (value.includes(":")) {
    const parts = value.split(":").map(Number);
    if (parts.some(Number.isNaN)) return undefined;
    return parts.reduce((total, part) => total * 60 + part, 0);
  }
  const seconds = Number(value);
  return Number.isFinite(seconds) ? seconds : undefined;
}

function encodePath(name: string): string {
  return name.split("/").map(encodeURIComponent).join("/");
}

function rank(file: ArchiveFile): number {
  const index = FORMAT_RANK.indexOf(file.format ?? "");
  return index === -1 ? FORMAT_RANK.length : index;
}

export const archive: MusicProvider = {
  id: "archive",
  label: "Internet Archive",

  async searchAlbums(query) {
    const term = sanitize(query);
    if (!term) return [];

    const q =
      `mediatype:(audio) AND (title:(${term}) OR creator:(${term})) AND ` +
      `(collection:(netlabels) OR collection:(audio_music) OR collection:(opensource_audio)) AND ` +
      `format:(MP3)`;

    const url =
      "https://archive.org/advancedsearch.php?" +
      `q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=year` +
      "&rows=24&page=1&output=json";

    const res = await fetch(url);
    if (!res.ok) throw new Error(`Internet Archive respondeu ${res.status}`);

    const json = (await res.json()) as { response?: { docs?: ArchiveDoc[] } };
    return (json.response?.docs ?? [])
      .filter((doc) => Boolean(doc.identifier))
      .map<Album>((doc) => ({
        id: doc.identifier,
        title: doc.title?.trim() || doc.identifier,
        artist: artistOf(doc.creator),
        artwork: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
        year: doc.year,
      }));
  },

  async albumTracks(albumId) {
    const res = await fetch(`https://archive.org/metadata/${encodeURIComponent(albumId)}`);
    if (!res.ok) throw new Error(`Internet Archive respondeu ${res.status}`);

    const json = (await res.json()) as {
      metadata?: { title?: string; creator?: string | string[] };
      files?: ArchiveFile[];
    };

    const albumArtist = artistOf(json.metadata?.creator);
    const albumTitle = json.metadata?.title?.trim() || albumId;

    const audioFiles = (json.files ?? []).filter(
      (file) =>
        !file.name.includes("__ia_thumb") &&
        !file.name.startsWith("spectrograms") &&
        (FORMAT_RANK.includes(file.format ?? "") ||
          /\.(mp3|ogg|flac|m4a)$/i.test(file.name)),
    );

    // O Archive guarda várias versões do mesmo arquivo (64k, 128k, VBR...).
    // Ficamos com a de melhor qualidade por faixa.
    const best = new Map<string, ArchiveFile>();
    for (const file of audioFiles) {
      const base = file.name.replace(/\.[^./]+$/, "");
      const current = best.get(base);
      if (!current || rank(file) < rank(current)) best.set(base, file);
    }

    return [...best.values()]
      .sort((a, b) => {
        const ta = parseInt(a.track ?? "", 10);
        const tb = parseInt(b.track ?? "", 10);
        if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
        return a.name.localeCompare(b.name);
      })
      .map<Track>((file) => ({
        id: `archive:${albumId}:${file.name}`,
        title:
          file.title?.trim() ||
          file.name
            .split("/")
            .pop()!
            .replace(/\.[^.]+$/, "")
            .replace(/^\d+[\s._-]*/, "")
            .replace(/_/g, " "),
        artist: file.artist?.trim() || albumArtist,
        artwork: `https://archive.org/services/img/${encodeURIComponent(albumId)}`,
        duration: parseLength(file.length),
        streamUrl: `https://archive.org/download/${encodeURIComponent(albumId)}/${encodePath(file.name)}`,
        source: "archive",
        permalink: `https://archive.org/details/${albumId}`,
      }))
      .map((track) => (track.title ? track : { ...track, title: albumTitle }));
  },
};
