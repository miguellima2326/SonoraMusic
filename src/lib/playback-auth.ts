import { invoke } from "@tauri-apps/api/core";
import { base64Url, randomString, sha256 } from "./spotify-auth";

/**
 * Autorização separada para a reprodução interna (librespot).
 *
 * O catálogo e a biblioteca usam o app Spotify do próprio usuário (Web API),
 * mas o streaming via librespot usa a identidade do cliente desktop do
 * Spotify e o escopo `streaming`, exatamente como o Spotifast faz.
 */
export const PLAYBACK_CLIENT_ID = "65b708073fc0480ea92a077233ca87bd";
export const PLAYBACK_REDIRECT_URI = "http://127.0.0.1:8898/login";
const PLAYBACK_CALLBACK_PORT = 8898;
const PLAYBACK_PATH = "/login";
const PLAYBACK_SCOPE = "streaming";
const STORAGE_KEY = "sonora:spotify-playback";

export interface PlaybackAuth {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

function load(): PlaybackAuth | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlaybackAuth>;
    if (!parsed.accessToken) return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken ?? "",
      expiresAt: parsed.expiresAt ?? 0,
    };
  } catch {
    return null;
  }
}

function save(auth: PlaybackAuth | null) {
  try {
    if (auth) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(auth));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* sem armazenamento: sessão só em memória */
  }
}

export function hasPlaybackAuth(): boolean {
  return load() !== null;
}

export function logoutPlayback() {
  save(null);
}

let pendingLogin: Promise<PlaybackAuth> | null = null;

export function loginPlayback(): Promise<PlaybackAuth> {
  if (pendingLogin) return pendingLogin;

  pendingLogin = (async () => {
    const verifier = randomString(96);
    const challenge = base64Url(sha256(new TextEncoder().encode(verifier)));
    const state = randomString(24);

    const params = new URLSearchParams({
      client_id: PLAYBACK_CLIENT_ID,
      response_type: "code",
      redirect_uri: PLAYBACK_REDIRECT_URI,
      code_challenge_method: "S256",
      code_challenge: challenge,
      state,
      scope: PLAYBACK_SCOPE,
      show_dialog: "true",
    });

    const callbackPromise = invoke<string>("spotify_callback", {
      port: PLAYBACK_CALLBACK_PORT,
      expectedState: state,
      expectedPath: PLAYBACK_PATH,
    });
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
        redirect_uri: PLAYBACK_REDIRECT_URI,
        client_id: PLAYBACK_CLIENT_ID,
        code_verifier: verifier,
      }),
    });

    if (!res.ok) {
      throw new Error(
        `O Spotify recusou a autorização de reprodução (HTTP ${res.status}). Tente de novo.`,
      );
    }

    const json = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };

    const auth: PlaybackAuth = {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? "",
      expiresAt: Date.now() + json.expires_in * 1000,
    };
    save(auth);
    return auth;
  })().finally(() => {
    pendingLogin = null;
  });

  return pendingLogin;
}

let refreshing: Promise<void> | null = null;

async function refresh(): Promise<void> {
  const auth = load();
  if (!auth || !auth.refreshToken) {
    save(null);
    throw new Error(
      "A autorização de reprodução expirou. Ative a reprodução no Sonora de novo nas Configurações.",
    );
  }

  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: auth.refreshToken,
      client_id: PLAYBACK_CLIENT_ID,
    }),
  });

  if (!res.ok) {
    save(null);
    throw new Error(
      "A autorização de reprodução expirou. Ative a reprodução no Sonora de novo nas Configurações.",
    );
  }

  const json = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };

  save({
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? auth.refreshToken,
    expiresAt: Date.now() + json.expires_in * 1000,
  });
}

export async function getPlaybackToken(): Promise<string> {
  const auth = load();
  if (!auth) throw new Error("Reprodução interna não autorizada.");

  if (Date.now() < auth.expiresAt - 60_000 && auth.accessToken) return auth.accessToken;

  if (!refreshing) {
    refreshing = refresh().finally(() => {
      refreshing = null;
    });
  }
  await refreshing;

  const updated = load();
  if (!updated) throw new Error("Reprodução interna não autorizada.");
  return updated.accessToken;
}
