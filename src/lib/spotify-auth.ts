import { invoke } from "@tauri-apps/api/core";

export const SPOTIFY_REDIRECT_URI = "http://127.0.0.1:8888/callback";
export const SPOTIFY_CALLBACK_PORT = 8888;

const SCOPES = [
  "user-read-playback-state",
  "user-modify-playback-state",
  "user-read-currently-playing",
  "user-read-private",
  "user-library-read",
  "user-library-modify",
  "playlist-read-private",
  "playlist-modify-private",
  "playlist-modify-public",
  "user-top-read",
].join(" ");

const STORAGE_KEY = "sonora:spotify";

export interface SpotifyAuth {
  clientId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export function loadAuth(): SpotifyAuth | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SpotifyAuth>;
    if (!parsed.clientId || !parsed.accessToken || !parsed.refreshToken) return null;
    return {
      clientId: parsed.clientId,
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      expiresAt: parsed.expiresAt ?? 0,
    };
  } catch {
    return null;
  }
}

function saveAuth(auth: SpotifyAuth | null) {
  try {
    if (auth) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(auth));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* sem armazenamento: sessão só em memória */
  }
}

export function isConnected(): boolean {
  return loadAuth() !== null;
}

/** Até quando o Spotify está recusando pedidos (ms; 0 = liberado). */
let blockedUntil = 0;

export function spotifyBlockedUntil(): number {
  return blockedUntil;
}

export function logout() {
  saveAuth(null);
  blockedUntil = 0;
}

/* ---------- PKCE ---------- */

export function randomString(length: number): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
  const values = new Uint8Array(length);
  crypto.getRandomValues(values);
  let out = "";
  for (const value of values) out += chars[value % chars.length];
  return out;
}

// SHA-256 em JS puro: crypto.subtle pode não existir no protocolo tauri://
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
  0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
  0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
  0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
  0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
  0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
  0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256(data: Uint8Array): Uint8Array {
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
    0x5be0cd19,
  ]);

  const bitLength = data.length * 8;
  const paddedLength = (((data.length + 8) >> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(data);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i], false);
  return out;
}

export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/* ---------- login / tokens ---------- */

export async function loginWithClientId(clientId: string): Promise<SpotifyAuth> {
  const verifier = randomString(96);
  const challenge = base64Url(sha256(new TextEncoder().encode(verifier)));
  const state = randomString(24);

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: SPOTIFY_REDIRECT_URI,
    code_challenge_method: "S256",
    code_challenge: challenge,
    state,
    scope: SCOPES,
  });

  // começa a escutar o callback ANTES de abrir o navegador
  const callbackPromise = invoke<string>("spotify_callback", {
    port: SPOTIFY_CALLBACK_PORT,
    expectedState: state,
    expectedPath: "/callback",
  });
  // evita "unhandled rejection" se o open_url falhar primeiro
  callbackPromise.catch(() => undefined);

  await invoke("open_url", {
    url: `https://accounts.spotify.com/authorize?${params.toString()}`,
  });

  const code = await callbackPromise;

  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: SPOTIFY_REDIRECT_URI,
      client_id: clientId,
      code_verifier: verifier,
    }),
  });

  if (!res.ok) {
    throw new Error(`O Spotify recusou o login (HTTP ${res.status}). Confira o Client ID e o Redirect URI.`);
  }

  const json = (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  };

  const auth: SpotifyAuth = {
    clientId,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + json.expires_in * 1000,
  };
  saveAuth(auth);
  blockedUntil = 0; // o limite é por Client ID, e este pode ser outro
  return auth;
}

let refreshing: Promise<void> | null = null;

async function refreshToken(): Promise<void> {
  const auth = loadAuth();
  if (!auth) throw new Error("Spotify não conectado");

  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: auth.refreshToken,
      client_id: auth.clientId,
    }),
  });

  if (!res.ok) {
    saveAuth(null);
    throw new Error("Sua sessão do Spotify expirou. Conecte novamente na aba Spotify.");
  }

  const json = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };

  saveAuth({
    ...auth,
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? auth.refreshToken,
    expiresAt: Date.now() + json.expires_in * 1000,
  });
}

export async function getAccessToken(): Promise<string> {
  const auth = loadAuth();
  if (!auth) throw new Error("Spotify não conectado");

  if (Date.now() < auth.expiresAt - 60_000) return auth.accessToken;

  if (!refreshing) {
    refreshing = refreshToken().finally(() => {
      refreshing = null;
    });
  }
  await refreshing;

  const updated = loadAuth();
  if (!updated) throw new Error("Spotify não conectado");
  return updated.accessToken;
}

export async function spotifyFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  // Passa pelo Rust: o fetch do WebKitGTK cortava respostas grandes em 64 KB.
  // É lá também que o limite de pedidos é respeitado (ver api.rs).
  const res = await invoke<{
    status: number;
    body: string;
    retry_after: number | null;
  }>("spotify_api", {
    method: init.method ?? "GET",
    path,
    token,
    clientId: loadAuth()?.clientId ?? "",
    body: typeof init.body === "string" ? init.body : null,
  });
  // 204 e 205 não aceitam corpo no construtor de Response.
  const empty = res.status === 204 || res.status === 205;
  const headers = new Headers();
  if (res.status === 429) {
    const seconds = res.retry_after ?? 5;
    blockedUntil = Math.max(blockedUntil, Date.now() + seconds * 1000);
    headers.set("Retry-After", String(seconds));
  }
  return new Response(empty ? null : res.body, { status: res.status, headers });
}

function formatWait(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.ceil(seconds))} s`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest > 0 ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`;
}

export async function spotifyError(res: Response): Promise<string> {
  let detail = "";
  try {
    const json = (await res.json()) as { error?: { message?: string } };
    detail = json.error?.message ?? "";
  } catch {
    /* corpo vazio */
  }

  switch (res.status) {
    case 401:
      return "Sessão do Spotify expirada. Reconecte na aba Spotify.";
    case 403:
      return detail || "O Spotify recusou a ação. É preciso ter Premium e um dispositivo disponível.";
    case 404:
      return "Nenhum dispositivo Spotify ativo. Ative “Tocar dentro do Sonora” nas Configurações ou abra o Spotify (player web/app), dê play em algo e tente de novo.";
    case 429:
      return `O Spotify pausou os pedidos do seu app por excesso. Tente de novo em ${formatWait(
        Number(res.headers.get("Retry-After")) || 5,
      )}.`;
    default:
      return detail || `O Spotify respondeu HTTP ${res.status}.`;
  }
}

export async function spotifyJson<T>(
  path: string,
  init: RequestInit = {},
  retries = 2,
): Promise<T | null> {
  const res = await spotifyFetch(path, init);
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(await spotifyError(res));
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    // Resposta cortada ou corrompida: uma leitura (GET) pode ser repetida.
    if (retries > 0 && !init.method) return spotifyJson<T>(path, init, retries - 1);
    // O erro cru do WebKit ("The string did not match...") não diz nada.
    throw new Error(
      `Resposta ilegível do Spotify (HTTP ${res.status} em ${path.split("?")[0]}): ${text.length} caracteres, ` +
        `${err instanceof Error ? err.message : String(err)}. Final: ${text.slice(-120)}`,
    );
  }
}
