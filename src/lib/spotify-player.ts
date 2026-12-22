import { useSettings } from "../store/settings";
import type { Track } from "../types";
import { spotifyError, spotifyFetch, spotifyJson } from "./spotify-auth";

interface ApiTrack {
  id: string;
  uri: string;
  name: string;
  type?: string;
  duration_ms: number;
  artists: { id?: string; name: string }[];
  album?: { id?: string; images?: { url: string }[] };
  external_urls?: { spotify?: string };
}

interface ApiAlbum {
  id: string;
  name: string;
  artists?: { name: string }[];
  images?: { url: string }[];
  release_date?: string;
  total_tracks?: number;
  tracks?: { items?: ApiTrack[] };
}

interface ApiArtist {
  id: string;
  name: string;
  images?: { url: string }[];
  genres?: string[];
  followers?: { total?: number };
}

interface ApiPlaylist {
  id: string;
  name: string;
  images?: { url: string }[];
  owner?: { display_name?: string };
  tracks?: { total?: number };
  // Formato novo da Web API: playlists usam "items" em vez de "tracks".
  items?: { total?: number };
}

interface ApiPlaylistEntry {
  // Formato novo (/playlists/{id}/items): o conteúdo vem em "item".
  item?: (ApiTrack & { episode?: boolean; track?: boolean }) | null;
  // Formato antigo (/playlists/{id}/tracks): o conteúdo vem em "track".
  track?: ApiTrack | null;
}

export interface SpotifyPlaylist {
  id: string;
  title: string;
  owner: string;
  artwork?: string;
  count: number;
}

export interface SpotifyAlbum {
  id: string;
  title: string;
  artist: string;
  artwork?: string;
  year?: string;
}

export interface SpotifyArtist {
  id: string;
  name: string;
  image?: string;
  genres: string[];
  followers?: number;
}

export interface SpotifyDevice {
  id: string | null;
  name: string;
  type: string;
  is_active: boolean;
  volume_percent: number | null;
}

export interface PlaybackState {
  is_playing: boolean;
  progress_ms: number | null;
  shuffle_state?: boolean;
  repeat_state?: string;
  item?: { uri: string; duration_ms?: number } | null;
  device?: SpotifyDevice;
}

export interface SearchAllResult {
  tracks: Track[];
  albums: SpotifyAlbum[];
  playlists: SpotifyPlaylist[];
  artists: SpotifyArtist[];
}

function toTrack(track: ApiTrack, artworkOverride?: string): Track {
  const images = track.album?.images ?? [];
  return {
    id: `spotify:${track.id}`,
    title: track.name,
    artist: track.artists?.map((artist) => artist.name).join(", ") || "Spotify",
    artwork: artworkOverride ?? images[0]?.url ?? images[1]?.url,
    duration: Math.round(track.duration_ms / 1000),
    streamUrl: "",
    source: "spotify",
    uri: track.uri,
    permalink: track.external_urls?.spotify,
    artistId: track.artists?.[0]?.id,
    albumId: track.album?.id,
  };
}

function toAlbum(album: ApiAlbum): SpotifyAlbum {
  return {
    id: album.id,
    title: album.name,
    artist: album.artists?.map((artist) => artist.name).join(", ") || "Spotify",
    artwork: album.images?.[0]?.url,
    year: album.release_date?.slice(0, 4),
  };
}

function toArtist(artist: ApiArtist): SpotifyArtist {
  return {
    id: artist.id,
    name: artist.name,
    image: artist.images?.[0]?.url,
    genres: artist.genres ?? [],
    followers: artist.followers?.total,
  };
}

function toPlaylist(playlist: ApiPlaylist): SpotifyPlaylist {
  return {
    id: playlist.id,
    title: playlist.name,
    owner: playlist.owner?.display_name ?? "Spotify",
    artwork: playlist.images?.[0]?.url,
    count: playlist.items?.total ?? playlist.tracks?.total ?? 0,
  };
}

async function command(path: string, method: "PUT" | "POST" = "PUT"): Promise<void> {
  const res = await spotifyFetch(path, { method });
  if (!res.ok && res.status !== 204) throw new Error(await spotifyError(res));
}

/* ---------- catálogo e biblioteca ---------- */

// O Spotify recusa limit > 10 na busca e nos álbuns de artista (HTTP 400 "Invalid limit").
const CATALOG_LIMIT = 10;

export async function searchSpotifyTracks(query: string, limit = CATALOG_LIMIT): Promise<Track[]> {
  const json = await spotifyJson<{ tracks?: { items?: (ApiTrack | null)[] } }>(
    `/search?q=${encodeURIComponent(query)}&type=track&limit=${Math.min(limit, CATALOG_LIMIT)}`,
  );
  return (json?.tracks?.items ?? [])
    .filter((item): item is ApiTrack => Boolean(item))
    .map((item) => toTrack(item));
}

export async function searchAll(query: string): Promise<SearchAllResult> {
  const json = await spotifyJson<{
    tracks?: { items?: (ApiTrack | null)[] };
    albums?: { items?: (ApiAlbum | null)[] };
    playlists?: { items?: (ApiPlaylist | null)[] };
    artists?: { items?: (ApiArtist | null)[] };
  }>(
    `/search?q=${encodeURIComponent(query)}&type=track,album,playlist,artist&limit=${CATALOG_LIMIT}`,
  );

  return {
    tracks: (json?.tracks?.items ?? [])
      .filter((item): item is ApiTrack => Boolean(item))
      .map((item) => toTrack(item)),
    albums: (json?.albums?.items ?? [])
      .filter((item): item is ApiAlbum => Boolean(item))
      .map(toAlbum),
    playlists: (json?.playlists?.items ?? [])
      .filter((item): item is ApiPlaylist => Boolean(item))
      .map(toPlaylist),
    artists: (json?.artists?.items ?? [])
      .filter((item): item is ApiArtist => Boolean(item))
      .map(toArtist),
  };
}

export async function getArtist(id: string): Promise<SpotifyArtist> {
  const json = await spotifyJson<ApiArtist>(`/artists/${encodeURIComponent(id)}`);
  if (!json) throw new Error("Artista não encontrado no Spotify.");
  return toArtist(json);
}

export async function artistTopTracks(id: string, artistName?: string): Promise<Track[]> {
  try {
    const json = await spotifyJson<{ tracks?: ApiTrack[] }>(
      `/artists/${encodeURIComponent(id)}/top-tracks`,
    );
    return (json?.tracks ?? []).map((item) => toTrack(item));
  } catch (err) {
    // A Web API passou a responder 403 nesse endpoint para alguns apps.
    // Fallback: busca as músicas mais populares do artista pelo catálogo.
    if (!artistName) throw err;
    const json = await spotifyJson<{ tracks?: { items?: (ApiTrack | null)[] } }>(
      `/search?q=${encodeURIComponent(`artist:${artistName}`)}&type=track&limit=${CATALOG_LIMIT}`,
    );
    const tracks = (json?.tracks?.items ?? [])
      .filter((item): item is ApiTrack => Boolean(item))
      .map((item) => toTrack(item));
    const byArtist = tracks.filter((track) => {
      const raw = (json?.tracks?.items ?? []).find((item) => item && item.uri === track.uri);
      return raw?.artists?.some((artist) => artist.id === id) ?? false;
    });
    return byArtist.length > 0 ? byArtist : tracks;
  }
}

export async function artistAlbums(id: string): Promise<SpotifyAlbum[]> {
  const json = await spotifyJson<{ items?: ApiAlbum[] }>(
    `/artists/${encodeURIComponent(id)}/albums?include_groups=album,single&limit=${CATALOG_LIMIT}`,
  );
  return (json?.items ?? []).map(toAlbum);
}

export async function getTrack(id: string): Promise<Track> {
  const json = await spotifyJson<ApiTrack>(`/tracks/${encodeURIComponent(id)}`);
  if (!json) throw new Error("Faixa não encontrada no Spotify.");
  return toTrack(json);
}

export async function getAlbum(
  id: string,
): Promise<{ album: SpotifyAlbum; tracks: Track[] }> {
  const json = await spotifyJson<ApiAlbum>(`/albums/${encodeURIComponent(id)}`);
  if (!json) throw new Error("Álbum não encontrado no Spotify.");
  const album = toAlbum(json);
  const tracks = (json.tracks?.items ?? [])
    .filter((item): item is ApiTrack => Boolean(item))
    .map((item) => toTrack(item, album.artwork));
  return { album, tracks };
}

export async function topTracks(
  limit = 30,
  range: "short_term" | "medium_term" | "long_term" = "short_term",
): Promise<Track[]> {
  const json = await spotifyJson<{ items?: ApiTrack[] }>(
    `/me/top/tracks?limit=${limit}&time_range=${range}`,
  );
  return (json?.items ?? []).map((item) => toTrack(item));
}

export async function likedTracks(limit = 50): Promise<Track[]> {
  const json = await spotifyJson<{ items?: { track: ApiTrack | null }[] }>(
    `/me/tracks?limit=${limit}`,
  );
  return (json?.items ?? [])
    .map((item) => item.track)
    .filter((track): track is ApiTrack => Boolean(track))
    .map((track) => toTrack(track));
}

export async function savedAlbums(limit = 30): Promise<SpotifyAlbum[]> {
  const json = await spotifyJson<{ items?: { album?: ApiAlbum | null }[] }>(
    `/me/albums?limit=${limit}`,
  );
  return (json?.items ?? [])
    .map((item) => item.album)
    .filter((album): album is ApiAlbum => Boolean(album))
    .map(toAlbum);
}

export async function playlists(): Promise<SpotifyPlaylist[]> {
  const json = await spotifyJson<{ items?: (ApiPlaylist | null)[] }>("/me/playlists?limit=30");
  return (json?.items ?? [])
    .filter((item): item is ApiPlaylist => Boolean(item))
    .map(toPlaylist);
}

export async function getPlaylist(id: string): Promise<SpotifyPlaylist> {
  const json = await spotifyJson<ApiPlaylist>(`/playlists/${encodeURIComponent(id)}`);
  if (!json) throw new Error("Playlist não encontrada no Spotify.");
  return toPlaylist(json);
}

function playlistEntryTrack(entry: ApiPlaylistEntry | null): ApiTrack | null {
  if (!entry) return null;
  const item = entry.item ?? entry.track ?? null;
  if (!item) return null;
  const extra = item as ApiTrack & { episode?: boolean; track?: boolean };
  if (extra.episode === true || extra.type === "episode") return null;
  return item;
}

export async function playlistTracks(id: string): Promise<Track[]> {
  // O endpoint /tracks foi substituído por /items (o antigo retorna 403).
  let json: { items?: (ApiPlaylistEntry | null)[] } | null;
  try {
    json = await spotifyJson<{ items?: (ApiPlaylistEntry | null)[] }>(
      `/playlists/${encodeURIComponent(id)}/items?limit=100`,
    );
  } catch {
    json = await spotifyJson<{ items?: (ApiPlaylistEntry | null)[] }>(
      `/playlists/${encodeURIComponent(id)}/tracks?limit=100`,
    );
  }
  return (json?.items ?? [])
    .map(playlistEntryTrack)
    .filter((track): track is ApiTrack => Boolean(track))
    .map((track) => toTrack(track));
}

/* ---------- fila ---------- */

export async function getQueue(): Promise<{ current?: Track; next: Track[] }> {
  const json = await spotifyJson<{
    currently_playing?: ApiTrack | null;
    queue?: (ApiTrack | null)[];
  }>("/me/player/queue");

  return {
    current: json?.currently_playing ? toTrack(json.currently_playing) : undefined,
    next: (json?.queue ?? [])
      .filter((item): item is ApiTrack => Boolean(item))
      .map((item) => toTrack(item)),
  };
}

export async function addToQueue(uri: string): Promise<void> {
  await command(`/me/player/queue?uri=${encodeURIComponent(uri)}`, "POST");
}

/* ---------- controle de reprodução (Spotify Connect) ---------- */

export async function getDevices(): Promise<SpotifyDevice[]> {
  const json = await spotifyJson<{ devices?: SpotifyDevice[] }>("/me/player/devices");
  return json?.devices ?? [];
}

export async function pickDevice(): Promise<SpotifyDevice & { id: string }> {
  const devices = (await getDevices()).filter((device): device is SpotifyDevice & { id: string } =>
    Boolean(device.id),
  );

  if (devices.length === 0) {
    throw new Error(
      "Nenhum dispositivo Spotify disponível. Ative “Tocar dentro do Sonora” nas Configurações ou na aba Spotify, ou abra o Spotify (app desktop/player web/telefone), dê play em algo uma vez e tente de novo.",
    );
  }

  const { preferredDeviceId, nativePlayback } = useSettings.getState();
  const preferred = preferredDeviceId
    ? devices.find((device) => device.id === preferredDeviceId)
    : undefined;
  const nativeDevice = nativePlayback
    ? devices.find((device) => device.name.startsWith("Sonora"))
    : undefined;

  return (
    preferred ??
    nativeDevice ??
    devices.find((device) => device.is_active) ??
    devices.find((device) => device.type === "Computer") ??
    devices[0]
  );
}

export async function transferPlayback(deviceId: string): Promise<void> {
  const res = await spotifyFetch("/me/player", {
    method: "PUT",
    body: JSON.stringify({ device_ids: [deviceId] }),
  });
  if (!res.ok && res.status !== 204) throw new Error(await spotifyError(res));
}

export async function playUris(uris: string[], index: number): Promise<void> {
  if (uris.length === 0) return;

  const device = await pickDevice();
  const res = await spotifyFetch(`/me/player/play?device_id=${encodeURIComponent(device.id)}`, {
    method: "PUT",
    body: JSON.stringify({
      uris,
      offset: { position: Math.min(index, uris.length - 1) },
    }),
  });

  if (!res.ok) throw new Error(await spotifyError(res));
}

export async function getPlaybackState(): Promise<PlaybackState | null> {
  const json = await spotifyJson<PlaybackState>("/me/player");
  return json;
}

export async function pausePlayback(): Promise<void> {
  await command("/me/player/pause");
}

export async function resumePlayback(): Promise<void> {
  await command("/me/player/play");
}

export async function nextTrack(): Promise<void> {
  await command("/me/player/next", "POST");
}

export async function prevTrack(): Promise<void> {
  await command("/me/player/previous", "POST");
}

export async function seekTo(positionMs: number): Promise<void> {
  await command(`/me/player/seek?position_ms=${Math.max(0, Math.round(positionMs))}`);
}

export async function setSpotifyVolume(percent: number): Promise<void> {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  await command(`/me/player/volume?volume_percent=${clamped}`);
}

export async function setSpotifyShuffle(enabled: boolean): Promise<void> {
  await command(`/me/player/shuffle?state=${enabled ? "true" : "false"}`);
}

export async function setSpotifyRepeat(state: "off" | "context" | "track"): Promise<void> {
  await command(`/me/player/repeat?state=${state}`);
}
