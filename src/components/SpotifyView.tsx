import { useCallback, useEffect, useState } from "react";
import { disableNativePlayback, enableNativePlayback } from "../lib/native-player";
import { openExternal } from "../lib/open";
import { logoutPlayback } from "../lib/playback-auth";
import {
  isConnected,
  loginWithClientId,
  logout,
  SPOTIFY_REDIRECT_URI,
} from "../lib/spotify-auth";
import {
  getDevices,
  likedTracks,
  playlists,
  savedAlbums,
  savedShows,
  type SpotifyShow,
  type SpotifyAlbum,
  type SpotifyDevice,
  type SpotifyPlaylist,
} from "../lib/spotify-player";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import type { Track } from "../types";
import { Carousel } from "./Carousel";
import { Cover } from "./Cover";
import { LinkIcon } from "./Icons";
import { Empty, Loader, Section } from "./Section";
import { TrackList } from "./TrackList";

interface SpotifyViewProps {
  onPlay: (tracks: Track[], index: number) => void;
  onOpenPlaylist: (playlist: SpotifyPlaylist) => void;
  onOpenAlbum: (album: SpotifyAlbum) => void;
  onOpenShow: (show: SpotifyShow) => void;
  onOpenLink: (text: string) => void;
  onArtist: (track: Track) => void;
  onAlbum: (track: Track) => void;
  onConnectionChange: () => void;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function SpotifyView({
  onPlay,
  onOpenPlaylist,
  onOpenAlbum,
  onOpenShow,
  onOpenLink,
  onArtist,
  onAlbum,
  onConnectionChange,
}: SpotifyViewProps) {
  const [connected, setConnected] = useState(() => isConnected());
  const [clientIdInput, setClientIdInput] = useState("");
  const [linkInput, setLinkInput] = useState("");
  const recent = useSettings((state) => state.recent);
  const plays = useSettings((state) => state.plays);
  const topPlayed = [...plays]
    .sort((a, b) => b.count - a.count || b.lastPlayed - a.lastPlayed)
    .slice(0, 10);
  const playCounts: Record<string, number> = {};
  for (const entry of plays) playCounts[entry.track.id] = entry.count;
  const [connecting, setConnecting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [liked, setLiked] = useState<Track[]>([]);
  const [lists, setLists] = useState<SpotifyPlaylist[]>([]);
  const [albums, setAlbums] = useState<SpotifyAlbum[]>([]);
  const [shows, setShows] = useState<SpotifyShow[]>([]);
  const [devices, setDevices] = useState<SpotifyDevice[]>([]);
  // só depois da primeira resposta dá para afirmar que não há dispositivo
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const nativePlayback = useSettings((state) => state.nativePlayback);
  const [nativeBusy, setNativeBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    const [likedResult, listsResult, albumsResult, devicesResult, showsResult] = await Promise.allSettled([
      likedTracks(50),
      playlists(),
      savedAlbums(30),
      getDevices(),
      savedShows(),
    ]);

    if (likedResult.status === "fulfilled") setLiked(likedResult.value);
    if (listsResult.status === "fulfilled") setLists(listsResult.value);
    if (albumsResult.status === "fulfilled") setAlbums(albumsResult.value);
    if (devicesResult.status === "fulfilled") setDevices(devicesResult.value);
    setDevicesLoaded(true);
    if (showsResult.status === "fulfilled") setShows(showsResult.value);

    const firstFailure = [likedResult, listsResult, albumsResult, devicesResult].find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (firstFailure) setError(messageOf(firstFailure.reason));

    setLoading(false);
  }, []);

  useEffect(() => {
    if (connected) void load();
  }, [connected, load]);

  async function connect() {
    const clientId = clientIdInput.trim();
    if (!clientId) {
      setError("Cole o Client ID do seu app criado no Spotify Developer Dashboard.");
      return;
    }

    setConnecting(true);
    setError(null);
    try {
      await loginWithClientId(clientId);
      setConnected(true);
      setClientIdInput("");
      onConnectionChange();
    } catch (err: unknown) {
      setError(messageOf(err));
    } finally {
      setConnecting(false);
    }
  }

  async function enableInternal() {
    setNativeBusy(true);
    setError(null);
    try {
      await enableNativePlayback();
      useSettings.getState().setNativePlayback(true);
      useSettings.getState().setPreferredDevice(null);
      await load();
      usePlayer
        .getState()
        .setNotice("Reprodução no Sonora ativada: o dispositivo “Sonora” já está no Spotify Connect.");
    } catch (err: unknown) {
      setError(messageOf(err));
    } finally {
      setNativeBusy(false);
    }
  }

  function disconnect() {
    logout();
    useSettings.getState().setNativePlayback(false);
    void disableNativePlayback();
    logoutPlayback();
    setConnected(false);
    setLiked([]);
    setLists([]);
    setAlbums([]);
    setDevices([]);
    if (usePlayer.getState().current()?.source === "spotify") {
      usePlayer.getState().setPlaying(false);
    }
    onConnectionChange();
  }

  if (!connected) {
    return (
      <div className="connect-card">
        <span className="pill">Spotify Premium</span>
        <h2>Conecte sua conta do Spotify</h2>
        <p>
          O Sonora usa a API oficial para buscar no catálogo inteiro, mostrar suas curtidas,
          top do mês e playlists, e controlar a reprodução. O áudio toca no Spotify que estiver
          aberto (player web no navegador ou app desktop) — o Sonora manda nele.
        </p>

        <ol className="steps">
          <li>
            Abra <strong>developer.spotify.com/dashboard</strong> e faça login.
          </li>
          <li>
            Clique em <strong>Create app</strong>. Nome: <code>Sonora</code>. Em{" "}
            <em>Redirect URI</em>, adicione exatamente: <code>{SPOTIFY_REDIRECT_URI}</code>
          </li>
          <li>
            Marque <strong>Web API</strong> e salve.
          </li>
          <li>
            Copie o <strong>Client ID</strong> e cole abaixo.
          </li>
        </ol>

        <div className="connect-row">
          <input
            value={clientIdInput}
            onChange={(event) => setClientIdInput(event.target.value)}
            placeholder="Client ID"
            spellCheck={false}
            autoComplete="off"
          />
          <button className="primary" onClick={() => void connect()} disabled={connecting}>
            {connecting ? "Aguardando login no navegador…" : "Conectar com Spotify"}
          </button>
        </div>

        {error && <div className="error inline">{error}</div>}
      </div>
    );
  }

  const hasAvailableDevice = devices.some((device) => device.id);
  const activeDevice = devices.find((device) => device.is_active && device.id);

  return (
    <>
      <div className="spotify-head">
        <div className="device-line">
          <span className={`device-dot ${activeDevice ? "" : "warn"}`} />
          {activeDevice
            ? `Spotify tocando em: ${activeDevice.name}`
            : hasAvailableDevice
              ? "Spotify disponível — dê play em algo para ativar"
              : nativePlayback
                ? "Player interno do Sonora ativado"
                : devicesLoaded
                  ? "Nenhum dispositivo Spotify aberto"
                  : "Procurando dispositivos…"}
        </div>
        <button className="ghost" onClick={disconnect}>
          Desconectar
        </button>
      </div>

      {devicesLoaded && !hasAvailableDevice && !nativePlayback && (
        <div className="notice notice-row">
          <span>
            Nenhum dispositivo Spotify aberto. Toque <strong>dentro do Sonora</strong> (player
            embutido, sem precisar do app do Spotify) ou abra o app desktop / player web e dê play
            em algo uma vez.
          </span>
          <div className="notice-actions">
            <button
              className="primary"
              onClick={() => void enableInternal()}
              disabled={nativeBusy}
            >
              {nativeBusy ? "Autorizando…" : "Tocar no Sonora"}
            </button>
            <button
              className="ghost"
              onClick={() => void openExternal("https://open.spotify.com")}
            >
              Abrir Spotify Web
            </button>
          </div>
        </div>
      )}

      <form
        className="link-form"
        onSubmit={(event) => {
          event.preventDefault();
          const value = linkInput.trim();
          if (!value) return;
          onOpenLink(value);
          setLinkInput("");
        }}
      >
        <LinkIcon size={16} />
        <input
          value={linkInput}
          onChange={(event) => setLinkInput(event.target.value)}
          placeholder="Cole um link do Spotify (música, álbum ou playlist)…"
          spellCheck={false}
        />
        <button className="ghost" type="submit" disabled={!linkInput.trim()}>
          Abrir
        </button>
      </form>

      {loading ? (
        <Loader label="Carregando sua biblioteca do Spotify…" />
      ) : (
        <>
          {error && <div className="error">{error}</div>}

          {topPlayed.length > 0 && (
            <Section title="Mais ouvidas no Sonora" hint="contagem local de reproduções">
              <TrackList
                tracks={topPlayed.map((entry) => entry.track)}
                onPlay={onPlay}
                onArtist={onArtist} onAlbum={onAlbum}
                playCounts={playCounts}
              />
            </Section>
          )}

          {recent.length > 0 && (
            <Section title="Tocadas recentemente" hint={`${recent.length} faixas`}>
              <TrackList tracks={recent} onPlay={onPlay} onArtist={onArtist} onAlbum={onAlbum} />
            </Section>
          )}

          {liked.length > 0 && (
            <Section title="Suas músicas curtidas" hint={`${liked.length} faixas`}>
              <TrackList tracks={liked} onPlay={onPlay} onArtist={onArtist} onAlbum={onAlbum} />
            </Section>
          )}

          {lists.length > 0 && (
            <Section title="Suas playlists" hint={`${lists.length} playlists`}>
              <Carousel>
                {lists.map((playlist) => (
                  <button
                    key={playlist.id}
                    className="card"
                    onClick={() => onOpenPlaylist(playlist)}
                  >
                    <Cover src={playlist.artwork} alt={playlist.title} iconSize={26} />
                    <strong>{playlist.title}</strong>
                    <small>
                      {playlist.owner} · {playlist.count} faixas
                    </small>
                  </button>
                ))}
              </Carousel>
            </Section>
          )}

          {shows.length > 0 && (
            <Section title="Podcasts" hint={`${shows.length} programas`}>
              <Carousel>
                {shows.map((show) => (
                  <button key={show.id} className="card" onClick={() => onOpenShow(show)}>
                    <Cover src={show.artwork} alt={show.title} iconSize={26} />
                    <strong>{show.title}</strong>
                    <small>{show.publisher}</small>
                  </button>
                ))}
              </Carousel>
            </Section>
          )}

          {albums.length > 0 && (
            <Section title="Álbuns salvos" hint={`${albums.length} álbuns`}>
              <Carousel>
                {albums.map((album) => (
                  <button
                    key={album.id}
                    className="card"
                    onClick={() => onOpenAlbum(album)}
                  >
                    <Cover src={album.artwork} alt={album.title} iconSize={26} />
                    <strong>{album.title}</strong>
                    <small>
                      {album.artist}
                      {album.year ? ` · ${album.year}` : ""}
                    </small>
                  </button>
                ))}
              </Carousel>
            </Section>
          )}

          {liked.length === 0 && lists.length === 0 && albums.length === 0 && !error && (
            <Empty>Sua biblioteca do Spotify está vazia.</Empty>
          )}
        </>
      )}
    </>
  );
}
