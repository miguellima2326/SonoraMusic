import { useEffect, useState } from "react";
import {
  artistAlbums,
  startRadio,
  topArtists,
  type SpotifyAlbum,
  type SpotifyArtist,
} from "../lib/spotify-player";
import { usePlayer } from "../store/player";
import { useSettings, type TopRange } from "../store/settings";
import type { Track } from "../types";
import { Carousel } from "./Carousel";
import { Cover } from "./Cover";
import { Section } from "./Section";

interface Shelves {
  artists: SpotifyArtist[];
  releases: SpotifyAlbum[];
}

// guardado entre uma visita e outra ao início, para a tela não piscar nem repetir pedidos
let cache: { key: string; at: number; data: Shelves } | null = null;
const CACHE_MS = 60 * 60 * 1000;

async function loadShelves(range: TopRange): Promise<{ data: Shelves; complete: boolean }> {
  const artists = await topArtists(12, range);
  const byId = new Map<string, SpotifyAlbum>();
  let complete = true;
  // um artista por vez: tudo junto ajudava a estourar o limite do Spotify
  for (const artist of artists.slice(0, 6)) {
    const found = await Promise.allSettled([
      artistAlbums(artist.id, "album"),
      artistAlbums(artist.id, "single"),
    ]);
    for (const result of found) {
      if (result.status !== "fulfilled") {
        complete = false;
        continue;
      }
      for (const album of result.value.items) byId.set(album.id, album);
    }
    if (!complete) break;
  }
  const releases = [...byId.values()]
    .sort((a, b) => (b.releaseDate ?? "").localeCompare(a.releaseDate ?? ""))
    .slice(0, 16);
  return { data: { artists, releases }, complete };
}

interface HomeShelvesProps {
  tick: number;
  top: Track[];
  onOpenArtist: (artist: SpotifyArtist) => void;
  onOpenAlbum: (album: SpotifyAlbum) => void;
}

export function HomeShelves({ tick, top, onOpenArtist, onOpenAlbum }: HomeShelvesProps) {
  const range = useSettings((state) => state.topRange);
  const nativePlayback = useSettings((state) => state.nativePlayback);
  const key = `${tick}:${range}`;
  const [data, setData] = useState<Shelves | null>(cache?.key === key ? cache.data : null);

  useEffect(() => {
    if (cache?.key === key && Date.now() - cache.at < CACHE_MS) {
      setData(cache.data);
      return;
    }
    let alive = true;
    loadShelves(range)
      .then(({ data: next, complete }) => {
        // incompleto não fica guardado: tenta de novo na próxima visita
        if (complete) cache = { key, at: Date.now(), data: next };
        if (alive) setData(next);
      })
      .catch(() => undefined); // sem essas fileiras o início continua funcionando
    return () => {
      alive = false;
    };
  }, [key, range]);

  // álbuns de onde vêm as músicas que você mais ouve
  const albums = new Map<string, SpotifyAlbum>();
  for (const track of top) {
    if (!track.albumId || !track.albumName || albums.has(track.albumId)) continue;
    albums.set(track.albumId, {
      id: track.albumId,
      title: track.albumName,
      artist: track.artist,
      artwork: track.artwork,
      artistId: track.artistId,
    });
  }

  const radio = (artist: SpotifyArtist) =>
    void startRadio(`spotify:artist:${artist.id}`).catch((err: unknown) =>
      usePlayer.getState().setNotice(err instanceof Error ? err.message : String(err)),
    );

  const albumRow = (items: SpotifyAlbum[]) => (
    <Carousel>
      {items.map((album) => (
        <button key={album.id} className="card" onClick={() => onOpenAlbum(album)}>
          <Cover src={album.artwork} alt={album.title} iconSize={26} />
          <strong>{album.title}</strong>
          <small>{[album.year, album.artist].filter(Boolean).join(" · ")}</small>
        </button>
      ))}
    </Carousel>
  );

  const artistRow = (items: SpotifyArtist[], label: string, onClick: (a: SpotifyArtist) => void) => (
    <Carousel>
      {items.map((artist) => (
        <button key={artist.id} className="card artist-card" onClick={() => onClick(artist)}>
          <Cover src={artist.image} alt={artist.name} iconSize={26} />
          <strong>{artist.name}</strong>
          <small>{label}</small>
        </button>
      ))}
    </Carousel>
  );

  return (
    <>
      {nativePlayback && data && data.artists.length > 0 && (
        <Section title="Mixes para você" hint="rádio a partir de quem você ouve">
          {artistRow(data.artists.slice(0, 8), "Tocar rádio", radio)}
        </Section>
      )}
      {data && data.releases.length > 0 && (
        <Section title="Lançamentos de quem você ouve">{albumRow(data.releases)}</Section>
      )}
      {data && data.artists.length > 0 && (
        <Section title="Seus artistas favoritos">
          {artistRow(data.artists, "Artista", onOpenArtist)}
        </Section>
      )}
      {albums.size > 0 && (
        <Section title="Álbuns que você anda ouvindo">
          {albumRow([...albums.values()].slice(0, 16))}
        </Section>
      )}
    </>
  );
}
