import type { Track } from "../types";
import { spotifyError, spotifyFetch, spotifyJson } from "./spotify-auth";

interface ApiTrack {
  id: string;
  uri: string;
  name: string;
  duration_ms: number;
  artists: { name: string }[];
  album?: { images?: { url: string }[] };
  external_urls?: { spotify?: string };
}

interface ApiPlaylist {
  id: string;
  name: string;
  images?: { url: string }[];
  owner?: { display_name?: string };
  tracks?: { total?: number };
}

export interface SpotifyPlaylist {
  id: string;
  title: string;
  owner: string;
  artwork?: string;
  count: number;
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
}

function toTrack(track: ApiTrack): Track {
  const images = track.album?.images ?? [];
  return {
    id: `spotify:${track.id}`,
    title: track.name,
    artist: track.artists.map((artist) => artist.name).join(", ") || "Spotify",
    artwork: images[0]?.url ?? images[1]?.url,
    duration: Math.round(track.duration_ms / 1000),
    streamUrl: "",
    source: "spotify",
    uri: track.uri,
    permalink: track.external_urls?.spotify,
  };
}

async function command(path: string, method: "PUT" | "POST" = "PUT"): Promise<void> {
  const res = await spotifyFetch(path, { method });
  if (!res.ok && res.status !== 204) throw new Error(await spotifyError(res));
}

/* ---------- catálogo e biblioteca ---------- */

export async function searchSpotifyTracks(query: string, limit = 25): Promise<Track[]> {
  const json = await spotifyJson<{ tracks?: { items?: (ApiTrack | null)[] } }>(
    `/search?q=${encodeURIComponent(query)}&type=track&limit=${limit}`,
  );
  return (json?.tracks?.items ?? [])
    .filter((item): item is ApiTrack => Boolean(item))
    .map(toTrack);
}

export async function topTracks(limit = 30): Promise<Track[]> {
  const json = await spotifyJson<{ items?: ApiTrack[] }>(
    `/me/top/tracks?limit=${limit}&time_range=short_term`,
  );
  return (json?.items ?? []).map(toTrack);
}

export async function likedTracks(limit = 50): Promise<Track[]> {
  const json = await spotifyJson<{ items?: { track: ApiTrack | null }[] }>(
    `/me/tracks?limit=${limit}`,
  );
  return (json?.items ?? [])
    .map((item) => item.track)
    .filter((track): track is ApiTrack => Boolean(track))
    .map(toTrack);
}

export async function playlists(): Promise<SpotifyPlaylist[]> {
  const json = await spotifyJson<{ items?: (ApiPlaylist | null)[] }>("/me/playlists?limit=30");
  return (json?.items ?? [])
    .filter((item): item is ApiPlaylist => Boolean(item))
    .map((item) => ({
      id: item.id,
      title: item.name,
      owner: item.owner?.display_name ?? "Spotify",
      artwork: item.images?.[0]?.url,
      count: item.tracks?.total ?? 0,
    }));
}

export async function playlistTracks(id: string): Promise<Track[]> {
  const json = await spotifyJson<{ items?: { track: ApiTrack | null }[] }>(
    `/playlists/${encodeURIComponent(id)}/tracks?limit=100`,
  );
  return (json?.items ?? [])
    .map((item) => item.track)
    .filter((track): track is ApiTrack => Boolean(track))
    .map(toTrack);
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
      "Nenhum dispositivo Spotify disponível. Abra o Spotify (player web no Firefox ou app desktop), dê play em algo uma vez e tente de novo.",
    );
  }

  return (
    devices.find((device) => device.is_active) ??
    devices.find((device) => device.type === "Computer") ??
    devices[0]
  );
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
