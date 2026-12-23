/** Cor de destaque: aplica variáveis CSS e extrai cor dominante da capa. */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((char) => char + char)
          .join("")
      : clean;
  const value = Number.parseInt(full, 16);
  if (!Number.isFinite(value)) return [139, 92, 246];
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (value: number) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const lightness = (max + min) / 2;
  const delta = max - min;

  if (delta === 0) return [0, 0, lightness];

  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue: number;
  if (max === rn) hue = ((gn - bn) / delta + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) hue = ((bn - rn) / delta + 2) / 6;
  else hue = ((rn - gn) / delta + 4) / 6;
  return [hue, saturation, lightness];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  if (s === 0) {
    const gray = Math.round(l * 255);
    return rgbToHex(gray, gray, gray);
  }

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const r = hue2rgb(p, q, h + 1 / 3);
  const g = hue2rgb(p, q, h);
  const b = hue2rgb(p, q, h - 1 / 3);
  return rgbToHex(r * 255, g * 255, b * 255);
}

export function applyAccent(hex: string) {
  const [r, g, b] = hexToRgb(hex);
  const root = document.documentElement.style;
  root.setProperty("--accent", hex);
  // texto sobre o destaque: escuro em cores claras, branco nas escuras
  root.setProperty("--on-accent", 0.299 * r + 0.587 * g + 0.114 * b > 140 ? "#141414" : "#ffffff");
  root.setProperty("--accent-soft", `rgba(${r}, ${g}, ${b}, 0.16)`);
  root.setProperty("--accent-border", `rgba(${r}, ${g}, ${b}, 0.36)`);
  root.setProperty("--accent-glow", `rgba(${r}, ${g}, ${b}, 0.55)`);
  root.setProperty("--accent-strong", `rgba(${r}, ${g}, ${b}, 0.9)`);
}

/**
 * Carrega a capa num canvas e devolve uma cor viva e legível.
 * Retorna null se a imagem não puder ser lida (CORS/rede).
 */
export function extractAccent(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";

    image.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(image, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        // média circular dos matizes, ponderada por saturação (ignora cinzas)
        let x = 0;
        let y = 0;
        let weight = 0;

        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3] / 255;
          if (alpha < 0.5) continue;
          const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
          const w = s * s * (0.2 + Math.min(l, 1 - l));
          const angle = h * Math.PI * 2;
          x += Math.cos(angle) * w;
          y += Math.sin(angle) * w;
          weight += w;
        }

        if (weight <= 0.01) {
          resolve(null);
          return;
        }

        const hue = ((Math.atan2(y, x) / (Math.PI * 2) + 1) % 1 + 1) % 1;
        resolve(hslToHex(hue, 0.7, 0.58));
      } catch {
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
}
