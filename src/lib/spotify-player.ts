import { invoke } from "@tauri-apps/api/core";
import { useSettings } from "../store/settings";
import type { Track } from "../types";
import { sessionRead } from "./native-session";
import { spotifyError, spotifyFetch, spotifyJson } from "./spotify-auth";

interface ApiTrack {
  id: string;
  uri: string;
  name: string;
  type?: string;
  duration_ms: number;
  artists?: { id?: string; name: string }[];
  /** Episódios de podcast trazem imagens e o programa em vez de álbum/artistas. */
  images?: { url: string }[];
  show?: { id?: string; name?: string; publisher?: string; images?: { url: string }[] };
  release_date?: string;
  album?: { id?: string; name?: string; release_date?: string; images?: { url: string }[] };
  external_urls?: { spotify?: string };
}

interface ApiAlbum {
  id: string;
  name: string;
  artists?: { id?: string; name: string }[];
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
  owner?: { id?: string; display_name?: string };
  collaborative?: boolean;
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
  ownerId?: string;
  collaborative?: boolean;
}

export interface SpotifyAlbum {
  id: string;
  title: string;
  artist: string;
  artwork?: string;
  year?: string;
  artistId?: string;
  releaseDate?: string;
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
  shows: SpotifyShow[];
  episodes: Track[];
}

export interface SpotifyShow {
  id: string;
  title: string;
  publisher: string;
  artwork?: string;
  description?: string;
  total?: number;
}

interface ApiShow {
  id: string;
  name: string;
  publisher?: string;
  description?: string;
  images?: { url: string }[];
  total_episodes?: number;
}

function toShow(show: ApiShow): SpotifyShow {
  return {
    id: show.id,
    title: show.name,
    publisher: show.publisher ?? "Podcast",
    artwork: show.images?.[0]?.url,
    description: show.description,
    total: show.total_episodes,
  };
}

function toTrack(track: ApiTrack, artworkOverride?: string): Track {
  const images = track.album?.images ?? track.images ?? track.show?.images ?? [];
  return {
    id: `spotify:${track.id}`,
    title: track.name,
    artist:
      track.artists?.map((artist) => artist.name).join(", ") ||
      track.show?.publisher ||
      track.show?.name ||
      "Spotify",
    artwork: artworkOverride ?? images[0]?.url ?? images[1]?.url,
    duration: Math.round(track.duration_ms / 1000),
    streamUrl: "",
    source: "spotify",
    uri: track.uri,
    permalink: track.external_urls?.spotify,
    artistId: track.artists?.[0]?.id,
    artistName: track.artists?.[0]?.name,
    albumId: track.album?.id,
    albumName: track.album?.name,
    releaseDate: track.album?.release_date ?? track.release_date,
  };
}

function toAlbum(album: ApiAlbum): SpotifyAlbum {
  return {
    id: album.id,
    title: album.name,
    artist: album.artists?.map((artist) => artist.name).join(", ") || "Spotify",
    artwork: album.images?.[0]?.url,
    year: album.release_date?.slice(0, 4),
    releaseDate: album.release_date,
    artistId: album.artists?.[0]?.id,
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
    ownerId: playlist.owner?.id,
    collaborative: playlist.collaborative,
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
    shows?: { items?: (ApiShow | null)[] };
    episodes?: { items?: (ApiTrack | null)[] };
  }>(
    `/search?q=${encodeURIComponent(query)}&type=track,album,playlist,artist,show,episode&market=from_token&limit=${CATALOG_LIMIT}`,
  );

  // Mais duas páginas de músicas (como o Spotifast, via offset): a faixa
  // procurada nem sempre está entre as 10 primeiras. Falha aqui não derruba a busca.
  const extra = await Promise.allSettled(
    [1, 2].map((page) =>
      spotifyJson<{ tracks?: { items?: (ApiTrack | null)[] } }>(
        `/search?q=${encodeURIComponent(query)}&type=track&limit=${CATALOG_LIMIT}&offset=${page * CATALOG_LIMIT}`,
      ),
    ),
  );
  const trackItems = [
    ...(json?.tracks?.items ?? []),
    ...extra.flatMap((page) =>
      page.status === "fulfilled" ? (page.value?.tracks?.items ?? []) : [],
    ),
  ].filter((item): item is ApiTrack => Boolean(item));
  const unique = [...new Map(trackItems.map((item) => [item.id, item])).values()];

  return {
    tracks: unique.map((item) => toTrack(item)),
    albums: (json?.albums?.items ?? [])
      .filter((item): item is ApiAlbum => Boolean(item))
      .map(toAlbum),
    playlists: (json?.playlists?.items ?? [])
      .filter((item): item is ApiPlaylist => Boolean(item))
      .map(toPlaylist),
    artists: (json?.artists?.items ?? [])
      .filter((item): item is ApiArtist => Boolean(item))
      .map(toArtist),
    shows: (json?.shows?.items ?? [])
      .filter((item): item is ApiShow => Boolean(item))
      .map(toShow),
    episodes: (json?.episodes?.items ?? [])
      .filter((item): item is ApiTrack => Boolean(item))
      .map((item) => toTrack(item)),
  };
}

export async function savedShows(): Promise<SpotifyShow[]> {
  const json = await spotifyJson<{ items?: { show?: ApiShow | null }[] }>("/me/shows?limit=50");
  return (json?.items ?? [])
    .map((item) => item.show)
    .filter((show): show is ApiShow => Boolean(show))
    .map(toShow);
}

/** Episódios do programa, do mais novo para o mais antigo (até 100). */
export async function showEpisodes(id: string): Promise<Track[]> {
  const all: ApiTrack[] = [];
  for (let offset = 0; offset < 100; offset += 50) {
    const json = await spotifyJson<{ items?: (ApiTrack | null)[]; next?: string | null }>(
      `/shows/${encodeURIComponent(id)}/episodes?limit=50&offset=${offset}&market=from_token`,
    );
    all.push(...(json?.items ?? []).filter((item): item is ApiTrack => Boolean(item)));
    if (!json?.next) break;
  }
  return all.map((item) => toTrack(item));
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

export type AlbumGroup = "album" | "single" | "compilation" | "appears_on";

export async function artistAlbums(
  id: string,
  group: AlbumGroup = "album",
  offset = 0,
): Promise<{ items: SpotifyAlbum[]; total: number }> {
  const json = await spotifyJson<{ items?: ApiAlbum[]; total?: number }>(
    `/artists/${encodeURIComponent(id)}/albums?include_groups=${group}&limit=${CATALOG_LIMIT}&offset=${offset}`,
  );
  const items = (json?.items ?? []).map(toAlbum);
  return { items, total: json?.total ?? offset + items.length };
}

export async function getTrack(id: string): Promise<Track> {
  const json =
    (await sessionRead<ApiTrack>("track", id)) ??
    (await spotifyJson<ApiTrack>(`/tracks/${encodeURIComponent(id)}`));
  if (!json) throw new Error("Faixa não encontrada no Spotify.");
  return toTrack(json);
}

export async function getAlbum(
  id: string,
): Promise<{ album: SpotifyAlbum; tracks: Track[] }> {
  const json =
    (await sessionRead<ApiAlbum>("album", id)) ??
    (await spotifyJson<ApiAlbum>(`/albums/${encodeURIComponent(id)}`));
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

export async function topArtists(
  limit = 12,
  range: "short_term" | "medium_term" | "long_term" = "short_term",
): Promise<SpotifyArtist[]> {
  const json = await spotifyJson<{ items?: ApiArtist[] }>(
    `/me/top/artists?limit=${limit}&time_range=${range}`,
  );
  return (json?.items ?? []).map(toArtist);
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
  type Page = { items?: (ApiPlaylist | null)[] };
  const json =
    (await sessionRead<Page>("library")) ?? (await spotifyJson<Page>("/me/playlists?limit=30"));
  return (json?.items ?? [])
    .filter((item): item is ApiPlaylist => Boolean(item))
    .map(toPlaylist);
}

export async function getPlaylist(id: string): Promise<SpotifyPlaylist> {
  const json =
    (await sessionRead<ApiPlaylist>("playlist", id)) ??
    (await spotifyJson<ApiPlaylist>(`/playlists/${encodeURIComponent(id)}`));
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
  const fromSession = await sessionRead<{ items: ApiPlaylistEntry[] }>("playlist_tracks", id);
  const entries = fromSession?.items ?? (await playlistEntries(id));
  return entries
    .map(playlistEntryTrack)
    .filter((track): track is ApiTrack => Boolean(track))
    .map((track) => toTrack(track));
}

async function playlistEntries(id: string): Promise<(ApiPlaylistEntry | null)[]> {
  // Só /items: o antigo /tracks responde 403 e escondia o erro verdadeiro.
  // A página vai até 50 itens; o resto vem por offset (teto de 500 faixas).
  const entries: (ApiPlaylistEntry | null)[] = [];
  for (let offset = 0; offset < 500; offset += 50) {
    let json: { items?: (ApiPlaylistEntry | null)[]; next?: string | null } | null;
    try {
      json = await spotifyJson(
        `/playlists/${encodeURIComponent(id)}/items?limit=50&offset=${offset}`,
      );
    } catch (err) {
      if (err instanceof Error && err.message === "Forbidden") {
        throw new Error(
          "O Spotify só deixa o app listar playlists que você criou ou em que colabora.",
        );
      }
      throw err;
    }
    entries.push(...(json?.items ?? []));
    if (!json?.next) break;
  }
  return entries;
}

/* ---------- curtidas ---------- */

export async function setLiked(uri: string, liked: boolean): Promise<void> {
  const res = await spotifyFetch(`/me/library?uris=${encodeURIComponent(uri)}`, {
    method: liked ? "PUT" : "DELETE",
  });
  if (res.status === 403) {
    throw new Error(
      "Para curtir na sua conta, desconecte e conecte o Spotify de novo (permissão nova).",
    );
  }
  if (!res.ok) throw new Error(await spotifyError(res));
}

/** Diz quais dessas faixas estão nas curtidas (no máximo 40 por chamada). */
export async function likedState(uris: string[]): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  for (let start = 0; start < uris.length; start += 40) {
    const chunk = uris.slice(start, start + 40);
    const json = await spotifyJson<boolean[]>(
      `/me/library/contains?uris=${encodeURIComponent(chunk.join(","))}`,
    );
    chunk.forEach((uri, index) => {
      out[uri] = Boolean(json?.[index]);
    });
  }
  return out;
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

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export type SpotifyRepeat = "off" | "context" | "track";

export interface PlayModes {
  shuffle: boolean;
  repeat: SpotifyRepeat;
}

/** Como o player interno recebe o "repetir" (ver native.rs). */
const REPEAT_CODE: Record<SpotifyRepeat, number> = { off: 0, context: 1, track: 2 };

/** Toca a lista. Diz se foi o player interno, que dispensa confirmar pela Web API. */
export async function playUris(
  allUris: string[],
  allIndex: number,
  modes: PlayModes,
): Promise<boolean> {
  // Arquivos locais não tocam por URI: o Spotify recusa a lista toda.
  const uris = allUris.filter(
    (uri) => uri.startsWith("spotify:track:") || uri.startsWith("spotify:episode:"),
  );
  if (uris.length === 0) return false;
  const wanted = allUris[Math.min(allIndex, allUris.length - 1)];
  const index = Math.max(0, uris.indexOf(wanted));
  const playNative = () =>
    invoke("native_play", {
      uris,
      index,
      shuffle: modes.shuffle,
      repeat: REPEAT_CODE[modes.repeat],
    });

  // Com o player interno escolhido, nem precisa perguntar os dispositivos ao Spotify.
  const { nativePlayback, preferredDeviceId } = useSettings.getState();
  if (nativePlayback && !preferredDeviceId) {
    try {
      await playNative();
      return true;
    } catch {
      /* player interno desligado: segue pela lista de dispositivos */
    }
  }

  const device = await pickDevice();

  // Player interno: comando direto, sem a Web API (ver native_play em native.rs).
  if (device.name.startsWith("Sonora")) {
    try {
      await playNative();
      return true;
    } catch {
      /* player interno desligado: tenta pela Web API, como nos outros dispositivos */
    }
  }

  const play = () =>
    spotifyFetch(`/me/player/play?device_id=${encodeURIComponent(device.id)}`, {
      method: "PUT",
      body: JSON.stringify({ uris, offset: { position: index } }),
    });

  // Um dispositivo que acabou de aparecer no Connect (como o "Sonora") só aceita
  // comandos depois de receber a reprodução; sem isso o Spotify responde
  // "Player command failed: Restriction violated".
  if (!device.is_active) {
    await transferPlayback(device.id).catch(() => undefined);
    await sleep(700);
  }

  let res = await play();
  if (res.status === 403 || res.status === 404) {
    await transferPlayback(device.id).catch(() => undefined);
    await sleep(1200);
    res = await play();
  }

  if (!res.ok) throw new Error(await spotifyError(res));
  return false;
}

export async function getPlaybackState(): Promise<PlaybackState | null> {
  const json = await spotifyJson<PlaybackState>("/me/player");
  return json;
}

/*
 * Com `native`, o comando vai direto para o player interno. Só vale quando é ele que
 * está tocando: fora disso o librespot ignora o comando sem avisar. Todas dizem se
 * foi por ele, para quem chamou saber se precisa confirmar pela Web API.
 */
async function control(
  native: boolean,
  action: string,
  value: number | null,
  viaWeb: () => Promise<void>,
): Promise<boolean> {
  if (native) {
    try {
      await invoke("native_control", { action, value });
      return true;
    } catch {
      /* player interno desligado: segue pela Web API */
    }
  }
  await viaWeb();
  return false;
}

export function pausePlayback(native: boolean): Promise<boolean> {
  return control(native, "pause", null, () => command("/me/player/pause"));
}

export function resumePlayback(native: boolean): Promise<boolean> {
  return control(native, "play", null, () => command("/me/player/play"));
}

export function nextTrack(native: boolean): Promise<boolean> {
  return control(native, "next", null, () => command("/me/player/next", "POST"));
}

export function prevTrack(native: boolean): Promise<boolean> {
  return control(native, "prev", null, () => command("/me/player/previous", "POST"));
}

export function seekTo(positionMs: number, native: boolean): Promise<boolean> {
  const ms = Math.max(0, Math.round(positionMs));
  return control(native, "seek", ms, () => command(`/me/player/seek?position_ms=${ms}`));
}

export async function setSpotifyVolume(percent: number): Promise<void> {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  await command(`/me/player/volume?volume_percent=${clamped}`);
}

export function setSpotifyShuffle(enabled: boolean, native: boolean): Promise<boolean> {
  return control(native, "shuffle", enabled ? 1 : 0, () =>
    command(`/me/player/shuffle?state=${enabled ? "true" : "false"}`),
  );
}

export function setSpotifyRepeat(state: SpotifyRepeat, native: boolean): Promise<boolean> {
  return control(native, "repeat", REPEAT_CODE[state], () =>
    command(`/me/player/repeat?state=${state}`),
  );
}

// ---------- edição de playlists ----------

const WRITE_HINT =
  "Para editar playlists, desconecte e conecte o Spotify de novo (permissão nova) em Configurações.";

let myIdCache: string | null = null;

export async function myUserId(): Promise<string> {
  if (myIdCache) return myIdCache;
  const me =
    (await sessionRead<{ id: string }>("me")) ?? (await spotifyJson<{ id: string }>("/me"));
  if (!me?.id) throw new Error("Não consegui identificar sua conta do Spotify.");
  myIdCache = me.id;
  return me.id;
}

/** Playlists que dá para editar: as suas e as colaborativas. */
export async function editablePlaylists(): Promise<SpotifyPlaylist[]> {
  const [me, lists] = await Promise.all([myUserId(), playlists()]);
  return lists.filter((list) => list.ownerId === me || list.collaborative);
}

/** Tenta o caminho novo (/items) e, se o Spotify não o conhecer, o antigo (/tracks). */
async function writePlaylist(
  id: string,
  method: "POST" | "PUT" | "DELETE",
  newBody: unknown,
  oldBody: unknown,
): Promise<void> {
  const base = `/playlists/${encodeURIComponent(id)}`;
  let res = await spotifyFetch(`${base}/items`, { method, body: JSON.stringify(newBody) });
  if (res.status === 404 || res.status === 400) {
    res = await spotifyFetch(`${base}/tracks`, { method, body: JSON.stringify(oldBody) });
  }
  if (res.status === 403) throw new Error(`O Spotify recusou a edição. ${WRITE_HINT}`);
  if (!res.ok) throw new Error(await spotifyError(res));
}

export async function createPlaylist(name: string): Promise<SpotifyPlaylist> {
  const body = JSON.stringify({ name, public: false, description: "Criada no Sonora" });
  let res = await spotifyFetch("/me/playlists", { method: "POST", body });
  if (res.status === 404 || res.status === 405) {
    res = await spotifyFetch(`/users/${encodeURIComponent(await myUserId())}/playlists`, {
      method: "POST",
      body,
    });
  }
  if (res.status === 403) throw new Error(`O Spotify recusou criar a playlist. ${WRITE_HINT}`);
  if (!res.ok) throw new Error(await spotifyError(res));
  const created = (await res.json()) as ApiPlaylist;
  return toPlaylist(created);
}

export async function addToPlaylist(id: string, uris: string[]): Promise<void> {
  await writePlaylist(id, "POST", { uris }, { uris });
}

export async function removeFromPlaylist(id: string, uri: string): Promise<void> {
  await writePlaylist(id, "DELETE", { items: [{ uri }] }, { tracks: [{ uri }] });
}

/** Move a faixa da posição `from` para a posição `to` (índices da lista atual). */
export async function moveInPlaylist(id: string, from: number, to: number): Promise<void> {
  const insertBefore = to > from ? to + 1 : to;
  const body = { range_start: from, insert_before: insertBefore, range_length: 1 };
  await writePlaylist(id, "PUT", body, body);
}

export async function deletePlaylist(id: string): Promise<void> {
  // "Excluir" no Spotify é deixar de seguir a playlist.
  await setLiked(`spotify:playlist:${id}`, false);
}

/** Inicia uma rádio (estação) a partir de uma música, artista ou álbum. Só no player interno. */
export async function startRadio(uri: string): Promise<void> {
  try {
    await invoke("native_radio", { seed: uri });
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    throw new Error(
      text.includes("não está ligado")
        ? "A rádio só funciona no player interno. Ative “Tocar dentro do Sonora” nas Configurações."
        : text,
    );
  }
}
