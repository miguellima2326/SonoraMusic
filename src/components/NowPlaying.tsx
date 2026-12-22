import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { formatTime } from "../lib/format";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";
import { Cover } from "./Cover";
import { CloseIcon, ExpandIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon } from "./Icons";

const BANDS = 32;

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function barPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/** Espectro real: captura o monitor de áudio do sistema no Rust (FFT) e desenha as bandas. */
function Spectrum({ active }: { active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const targetRef = useRef<number[]>(new Array(BANDS).fill(0));
  const shownRef = useRef<number[]>(new Array(BANDS).fill(0));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri()) {
      setError("O visualizador de espectro funciona no app desktop.");
      return;
    }

    if (!active) {
      void invoke("stop_spectrum").catch(() => {});
      return;
    }

    let cancelled = false;
    let unlistenSpectrum: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;
    setError(null);

    void listen<number[]>("spectrum", (event) => {
      if (!cancelled) targetRef.current = event.payload;
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenSpectrum = fn;
    });

    void listen<string>("spectrum-status", (event) => {
      if (!cancelled) setError(event.payload);
    }).then((fn) => {
      if (cancelled) fn();
      else unlistenStatus = fn;
    });

    void invoke("start_spectrum").catch((err: unknown) => {
      if (!cancelled) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });

    return () => {
      cancelled = true;
      unlistenSpectrum?.();
      unlistenStatus?.();
      void invoke("stop_spectrum").catch(() => {});
    };
  }, [active]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width === 0 || height === 0) return;

      const dpr = window.devicePixelRatio || 1;
      if (
        canvas.width !== Math.round(width * dpr) ||
        canvas.height !== Math.round(height * dpr)
      ) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const styles = getComputedStyle(document.documentElement);
      const accent = styles.getPropertyValue("--accent").trim() || "#8b5cf6";
      const accent2 = styles.getPropertyValue("--accent-2").trim() || "#22d3ee";

      const targets = targetRef.current;
      const shown = shownRef.current;
      const gap = Math.max(2, width * 0.006);
      const barW = (width - gap * (BANDS - 1)) / BANDS;
      const mid = height / 2;

      const gradient = ctx.createLinearGradient(0, 0, width, 0);
      gradient.addColorStop(0, accent);
      gradient.addColorStop(1, accent2);

      ctx.save();
      ctx.fillStyle = gradient;
      ctx.shadowColor = accent;
      ctx.shadowBlur = 14;

      for (let i = 0; i < BANDS; i++) {
        const target = targets[i] ?? 0;
        shown[i] += (target - shown[i]) * 0.28;
        if (shown[i] < 0.002) shown[i] = 0;

        const half = Math.max(1.5, shown[i] * (height * 0.46));
        const x = i * (barW + gap);
        barPath(ctx, x, mid - half, barW, half * 2, Math.min(barW / 2, 5));
        ctx.fill();
      }
      ctx.restore();
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="np-spectrum-wrap">
      <canvas ref={canvasRef} className="np-canvas" />
      {error && <div className="np-spectrum-error">{error}</div>}
    </div>
  );
}

export function NowPlaying() {
  const track = usePlayer((state) => state.current());
  const playing = usePlayer((state) => state.playing);
  const buffering = usePlayer((state) => state.buffering);
  const position = usePlayer((state) => state.position);
  const duration = usePlayer((state) => state.duration);
  const toggle = usePlayer((state) => state.toggle);
  const next = usePlayer((state) => state.next);
  const prev = usePlayer((state) => state.prev);

  const closeNowPlaying = useSettings((state) => state.closeNowPlaying);
  const sleepEndsAt = useSettings((state) => state.sleepTimerEndsAt);
  const setSleepTimer = useSettings((state) => state.setSleepTimer);

  const [now, setNow] = useState(() => Date.now());
  const [immersive, setImmersive] = useState(false);

  // Ao sair da tela de reprodução, garante que a janela não fique em tela cheia
  useEffect(() => {
    return () => {
      if (!isTauri()) return;
      void import("@tauri-apps/api/window")
        .then(({ getCurrentWindow }) => getCurrentWindow().setFullscreen(false))
        .catch(() => {});
    };
  }, []);

  const toggleImmersive = () => {
    const nextState = !immersive;
    setImmersive(nextState);
    if (!isTauri()) return;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().setFullscreen(nextState))
      .catch(() => {});
  };

  useEffect(() => {
    if (!sleepEndsAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [sleepEndsAt]);

  const sleepLeft = sleepEndsAt ? Math.max(0, Math.ceil((sleepEndsAt - now) / 1000)) : 0;
  const live = track ? track.duration === undefined : false;
  const total = live ? 0 : duration || track?.duration || 0;
  const pct = total > 0 ? Math.min(100, (position / total) * 100) : 0;

  return (
    <div className={`now-playing ${immersive ? "immersive" : ""}`}>
      <div
        className="np-backdrop"
        style={track?.artwork ? { backgroundImage: `url(${track.artwork})` } : undefined}
      />
      <div className="np-shade" />

      <header className="np-head">
        <span className="pill">Agora tocando</span>
        <div className="np-head-actions">
          {sleepEndsAt ? (
            <button
              className="ghost np-sleep"
              onClick={() => setSleepTimer(null)}
              title="Cancelar timer de sono"
            >
              Dormir em {formatTime(sleepLeft)} · cancelar
            </button>
          ) : (
            <div className="np-sleep-options">
              <span>Dormir:</span>
              {[15, 30, 60].map((minutes) => (
                <button
                  key={minutes}
                  className="ghost"
                  onClick={() => setSleepTimer(minutes)}
                  title={`Pausar em ${minutes} minutos`}
                >
                  {minutes} min
                </button>
              ))}
            </div>
          )}
          <button
            className={`icon-btn ${immersive ? "on" : ""}`}
            onClick={toggleImmersive}
            aria-label={immersive ? "Sair da tela cheia" : "Tela cheia"}
            title={immersive ? "Sair da tela cheia" : "Tela cheia"}
          >
            <ExpandIcon size={19} />
          </button>
          <button
            className="icon-btn"
            onClick={closeNowPlaying}
            aria-label="Fechar tela de reprodução"
          >
            <CloseIcon size={20} />
          </button>
        </div>
      </header>

      <div className="np-content">
        <Cover
          src={track?.artwork}
          alt={track?.title ?? ""}
          className="np-cover"
          iconSize={64}
        />

        <div className="np-info">
          <h2>{track?.title ?? "Nada tocando ainda"}</h2>
          <p>{track?.artist ?? "Escolha uma música para começar"}</p>
        </div>

        {immersive && (
          <div className="np-controls">
            <button className="icon-btn" onClick={prev} aria-label="Anterior">
              <PrevIcon size={24} />
            </button>
            <button
              className="play-btn np-play"
              onClick={toggle}
              aria-label={playing ? "Pausar" : "Tocar"}
            >
              {buffering && playing ? (
                <span className="spinner small" />
              ) : playing ? (
                <PauseIcon size={24} />
              ) : (
                <PlayIcon size={24} />
              )}
            </button>
            <button className="icon-btn" onClick={() => next()} aria-label="Próxima">
              <NextIcon size={24} />
            </button>
          </div>
        )}

        <Spectrum active={playing} />

        <div className="np-progress">
          <span>{formatTime(position)}</span>
          <div className="np-bar">
            <i style={{ width: `${pct}%` }} />
          </div>
          <span>{live ? "AO VIVO" : formatTime(total)}</span>
        </div>
      </div>
    </div>
  );
}
