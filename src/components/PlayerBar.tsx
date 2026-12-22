import { formatTime } from "../lib/format";
import { usePlayer } from "../store/player";
import { Cover } from "./Cover";
import {
  HeartIcon,
  MuteIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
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

  const toggle = usePlayer((state) => state.toggle);
  const next = usePlayer((state) => state.next);
  const prev = usePlayer((state) => state.prev);
  const seek = usePlayer((state) => state.seek);
  const setVolume = usePlayer((state) => state.setVolume);
  const toggleMute = usePlayer((state) => state.toggleMute);
  const toggleShuffle = usePlayer((state) => state.toggleShuffle);
  const cycleRepeat = usePlayer((state) => state.cycleRepeat);
  const toggleFavorite = usePlayer((state) => state.toggleFavorite);

  const track = index >= 0 ? queue[index] : undefined;
  const live = track ? track.duration === undefined : false;
  const isFavorite = track ? favorites.some((item) => item.id === track.id) : false;
  const max = live ? 0 : duration || track?.duration || 0;

  return (
    <footer className="player">
      <div className="now">
        {track ? (
          <>
            <Cover src={track.artwork} alt={track.title} iconSize={18} />
            <div className="now-text">
              <strong>{track.title}</strong>
              <span>{track.artist}</span>
            </div>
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
        <button className="icon-btn" onClick={toggleMute} aria-label="Silenciar">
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
