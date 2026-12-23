import { useEffect, useRef } from "react";
import { BANDS, getBands, useSpectrumCapture } from "../lib/spectrum";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";

const BARS = 96;

/** Barras do espectro atrás da barra do player (como no Spotifast). */
export function PlayerSpectrum() {
  const enabled = useSettings((state) => state.spectrumBar);
  const playing = usePlayer((state) => state.playing);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shown = useRef<number[]>(new Array(BARS).fill(0));

  const active = enabled && playing;
  useSpectrumCapture(active);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let raf = 0;
    let frame = 0;
    let accent = "#e5a23c";

    const draw = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width === 0 || height === 0) {
        if (active) raf = requestAnimationFrame(draw);
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // lê a cor do tema de tempos em tempos, não a cada quadro (força recálculo de estilo)
      if (frame++ % 60 === 0) {
        accent =
          getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() ||
          "#e5a23c";
      }
      const source = getBands();
      const gradient = ctx.createLinearGradient(0, height, 0, 0);
      gradient.addColorStop(0, accent);
      gradient.addColorStop(1, "transparent");
      ctx.fillStyle = gradient;
      ctx.globalAlpha = 0.42;

      let visible = false;
      const gap = 2;
      const barW = (width - gap * (BARS - 1)) / BARS;
      for (let i = 0; i < BARS; i++) {
        // espalha as 32 bandas do Rust pelas barras, interpolando entre vizinhas
        const pos = (i / (BARS - 1)) * (BANDS - 1);
        const lo = Math.floor(pos);
        const t = pos - lo;
        const value = (source[lo] ?? 0) * (1 - t) + (source[Math.min(lo + 1, BANDS - 1)] ?? 0) * t;
        const current = shown.current[i];
        // sobe rápido, desce devagar
        shown.current[i] = value > current ? current + (value - current) * 0.5 : current * 0.9;
        const h = Math.min(height, shown.current[i] * height * 1.1);
        if (h > 0.5) ctx.fillRect(i * (barW + gap), height - h, barW, h);
        if (h > 0.5) visible = true;
      }
      // parado e já sem barras: para de desenhar (evita repintar a tela 60x por segundo à toa)
      if (active || visible) raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [active]);

  return <canvas ref={canvasRef} className="player-spectrum" aria-hidden="true" />;
}
