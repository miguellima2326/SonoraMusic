import { useCallback, useEffect, useRef, useState } from "react";
import { formatTime } from "../lib/format";
import { isConnected } from "../lib/spotify-auth";
import { getDevices, transferPlayback, type SpotifyDevice } from "../lib/spotify-player";
import { isLiked, usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import { Cover } from "./Cover";
import { PlayerSpectrum } from "./PlayerSpectrum";
import {
  DeviceIcon,
  ExpandIcon,
  HeartIcon,
  LyricsIcon,
  MuteIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  QueueIcon,
  RepeatIcon,
  RepeatOneIcon,
  ShuffleIcon,
  VolumeIcon,
} from "./Icons";

export function PlayerBar() {
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  const position = usePlayer((state) => state.position);
  const duration = usePlayer((state) => state.duration);
  const volume = usePlayer((state) => state.volume);
  const muted = usePlayer((state) => state.muted);
  const shuffle = usePlayer((state) => state.shuffle);
  const repeat = usePlayer((state) => state.repeat);
  const buffering = usePlayer((state) => state.buffering);
  const favorites = usePlayer((state) => state.favorites);
  const liked = usePlayer((state) => state.liked);
  const loadLiked = usePlayer((state) => state.loadLiked);

  const toggle = usePlayer((state) => state.toggle);
  const next = usePlayer((state) => state.next);
  const prev = usePlayer((state) => state.prev);
  const seek = usePlayer((state) => state.seek);
  const setVolume = usePlayer((state) => state.setVolume);
  const toggleMute = usePlayer((state) => state.toggleMute);
  const toggleShuffle = usePlayer((state) => state.toggleShuffle);
  const cycleRepeat = usePlayer((state) => state.cycleRepeat);
  const toggleFavorite = usePlayer((state) => state.toggleFavorite);
  const setError = usePlayer((state) => state.setError);

  const lyricsOpen = useSettings((state) => state.lyricsOpen);
  const queueOpen = useSettings((state) => state.queueOpen);
  const toggleLyrics = useSettings((state) => state.toggleLyrics);
  const toggleQueue = useSettings((state) => state.toggleQueue);
  const toggleNowPlaying = useSettings((state) => state.toggleNowPlaying);
  const nowPlayingOpen = useSettings((state) => state.nowPlayingOpen);
  const setPreferredDevice = useSettings((state) => state.setPreferredDevice);

  const [deviceMenu, setDeviceMenu] = useState(false);
  const [devices, setDevices] = useState<SpotifyDevice[]>([]);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const refreshDevices = useCallback(async () => {
    if (!isConnected()) {
      setDevices([]);
      return;
    }
    setDeviceLoading(true);
    try {
      setDevices(await getDevices());
    } catch {
      setDevices([]);
    } finally {
      setDeviceLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!deviceMenu) return;
    void refreshDevices();
    const timer = window.setInterval(() => void refreshDevices(), 20_000);
    const onClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setDeviceMenu(false);
      }
    };
    window.addEventListener("mousedown", onClickOutside);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("mousedown", onClickOutside);
    };
  }, [deviceMenu, refreshDevices]);

  const chooseDevice = (device: SpotifyDevice) => {
    if (!device.id) return;
    setPreferredDevice(device.id);
    transferPlayback(device.id)
      .then(() => setDeviceMenu(false))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Não consegui trocar de dispositivo."),
      );
  };

  const track = index >= 0 ? queue[index] : undefined;
  const live = track ? track.duration === undefined : false;
  const isFavorite = track ? isLiked({ favorites, liked }, track) : false;
  useEffect(() => {
    if (track) loadLiked([track]);
  }, [track, loadLiked]);
  const max = live ? 0 : duration || track?.duration || 0;

  const activeDevice = devices.find((device) => device.is_active && device.id);
  const deviceLabel = activeDevice?.name ?? (devices.length > 0 ? "Escolher dispositivo" : "Dispositivo");

  return (
    <footer className="player">
      <PlayerSpectrum />
      <div className="now">
        {track ? (
          <>
            <button
              className="now-open"
              onClick={toggleNowPlaying}
              title="Abrir tela de reprodução e visualizador"
            >
              <Cover src={track.artwork} alt={track.title} iconSize={18} />
              <div className="now-text">
                <strong>{track.title}</strong>
                <span>{track.artist}</span>
              </div>
            </button>
            <button
              className={`icon-btn ${isFavorite ? "on" : ""}`}
              onClick={() => toggleFavorite(track)}
              aria-label="Favoritar"
            >
              <HeartIcon size={17} filled={isFavorite} />
            </button>
          </>
        ) : (
          <span className="now-empty">Nada tocando ainda</span>
        )}
      </div>

      <div className="controls">
        <div className="buttons">
          <button
            className={`icon-btn ${shuffle ? "on" : ""}`}
            onClick={toggleShuffle}
            aria-label="Modo aleatório"
          >
            <ShuffleIcon size={17} />
          </button>
          <button className="icon-btn" onClick={prev} aria-label="Anterior">
            <PrevIcon size={18} />
          </button>
          <button className="play-btn" onClick={toggle} aria-label={playing ? "Pausar" : "Tocar"}>
            {buffering && playing ? (
              <span className="spinner small" />
            ) : playing ? (
              <PauseIcon size={20} />
            ) : (
              <PlayIcon size={20} />
            )}
          </button>
          <button className="icon-btn" onClick={() => next()} aria-label="Próxima">
            <NextIcon size={18} />
          </button>
          <button
            className={`icon-btn ${repeat !== "off" ? "on" : ""}`}
            onClick={cycleRepeat}
            aria-label="Repetir"
          >
            {repeat === "one" ? <RepeatOneIcon size={17} /> : <RepeatIcon size={17} />}
          </button>
        </div>

        <div className="timeline">
          <span>{formatTime(position)}</span>
          <input
            type="range"
            min={0}
            max={max || 1}
            step={0.1}
            value={live ? 0 : Math.min(position, max || 0)}
            disabled={live || !track}
            onChange={(event) => seek(Number(event.target.value))}
            aria-label="Progresso da faixa"
          />
          <span>{live ? "AO VIVO" : formatTime(max)}</span>
        </div>
      </div>

      <div className="extras">
        <button
          className={`icon-btn ${nowPlayingOpen ? "on" : ""}`}
          onClick={toggleNowPlaying}
          aria-label="Tela de reprodução"
          title="Tela de reprodução / visualizador"
        >
          <ExpandIcon size={17} />
        </button>
        <button
          className={`icon-btn ${queueOpen ? "on" : ""}`}
          onClick={toggleQueue}
          aria-label="Fila"
          title="Fila (Q)"
        >
          <QueueIcon size={18} />
        </button>
        <button
          className={`icon-btn ${lyricsOpen ? "on" : ""}`}
          onClick={toggleLyrics}
          aria-label="Letras"
          title="Letras (L)"
        >
          <LyricsIcon size={17} />
        </button>

        {isConnected() && (
          <div className="device-picker" ref={menuRef}>
            <button
              className="icon-btn"
              onClick={() => setDeviceMenu((open) => !open)}
              aria-label="Dispositivo do Spotify"
              title={activeDevice ? `Tocando em ${activeDevice.name}` : "Escolher dispositivo"}
            >
              <DeviceIcon size={17} />
            </button>
            <span className="device-name">{deviceLabel}</span>

            {deviceMenu && (
              <div className="device-menu">
                <div className="device-menu-head">
                  <strong>Onde tocar</strong>
                  {deviceLoading && <span className="spinner small" />}
                </div>
                {devices.filter((device) => device.id).length === 0 ? (
                  <div className="device-menu-empty">
                    Nenhum dispositivo aberto. Ative “Tocar dentro do Sonora” nas Configurações
                    ou abra o player web/app desktop do Spotify e dê play uma vez.
                  </div>
                ) : (
                  devices
                    .filter((device) => device.id)
                    .map((device) => (
                      <button
                        key={device.id}
                        className={`device-item ${device.is_active ? "active" : ""}`}
                        onClick={() => chooseDevice(device)}
                      >
                        <DeviceIcon size={16} />
                        <span>{device.name}</span>
                        {device.is_active && <em>tocando</em>}
                      </button>
                    ))
                )}
              </div>
            )}
          </div>
        )}

        <button className="icon-btn" onClick={toggleMute} aria-label="Silenciar" title="Silenciar (M)">
          {muted || volume === 0 ? <MuteIcon size={17} /> : <VolumeIcon size={17} />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={muted ? 0 : volume}
          onChange={(event) => setVolume(Number(event.target.value))}
          aria-label="Volume"
        />
      </div>
    </footer>
  );
}
