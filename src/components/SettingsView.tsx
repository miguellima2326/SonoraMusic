import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { formatTime } from "../lib/format";
import { EQ_BANDS, EQ_PRESETS, applyEq, loadEq, type EqState } from "../lib/equalizer";
import {
  disableNativePlayback,
  enableNativePlayback,
  restartNativePlayback,
} from "../lib/native-player";
import { hasPlaybackAuth, logoutPlayback } from "../lib/playback-auth";
import { loadAuth, logout } from "../lib/spotify-auth";
import { getDevices, type SpotifyDevice } from "../lib/spotify-player";
import { usePlayer } from "../store/player";
import { ACCENT_PRESETS, useSettings, type ThemeMode } from "../store/settings";

interface SettingsViewProps {
  onConnectionChange: () => void;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <div className="set-toggle">
      <div>
        <strong>{label}</strong>
        {hint && <span>{hint}</span>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`switch ${checked ? "on" : ""}`}
        onClick={() => onChange(!checked)}
        disabled={disabled}
      >
        <i />
      </button>
    </div>
  );
}

const THEMES: { value: ThemeMode; label: string; bg: string; side: string }[] = [
  { value: "system", label: "Sistema", bg: "#f4f4f3", side: "#181818" },
  { value: "dark", label: "Escuro", bg: "#0f0f0f", side: "#232323" },
  { value: "light", label: "Claro", bg: "#f4f4f3", side: "#ffffff" },
  { value: "black", label: "Preto", bg: "#000000", side: "#141414" },
  { value: "tokyo", label: "Tokyo Night", bg: "#1a1b26", side: "#2f3449" },
  { value: "mocha", label: "Mocha", bg: "#1e1e2e", side: "#313244" },
  { value: "rose", label: "Rosé Pine", bg: "#191724", side: "#312e47" },
  { value: "gruvbox", label: "Gruvbox", bg: "#1d2021", side: "#3c3836" },
  { value: "nord", label: "Nord", bg: "#242933", side: "#434c5e" },
  { value: "dracula", label: "Dracula", bg: "#282a36", side: "#44475a" },
  { value: "forest", label: "Floresta", bg: "#07100c", side: "#1b3126" },
];

const SHORTCUTS: [string, string][] = [
  ["Espaço", "Tocar / pausar"],
  ["F", "Letras em tela cheia"],
  ["Ctrl + →", "Próxima faixa"],
  ["Ctrl + ←", "Faixa anterior"],
  ["→ / ←", "Avançar / voltar 5 segundos"],
  ["Shift + → / ←", "Avançar / voltar 10 segundos"],
  ["Ctrl + ↑ / ↓", "Aumentar / diminuir volume"],
  ["B", "Curtir / descurtir a música"],
  ["S", "Aleatório"],
  ["R", "Repetir (desligado / tudo / uma)"],
  ["Ctrl + K", "Focar a busca"],
  ["+ / −", "Aumentar / diminuir volume"],
  ["M", "Silenciar / reativar"],
  ["L", "Abrir / fechar letras"],
  ["Q", "Abrir / fechar fila"],
  ["Esc", "Fechar painéis / tela de reprodução"],
  ["?", "Abrir configurações"],
];

export function SettingsView({ onConnectionChange }: SettingsViewProps) {
  const theme = useSettings((state) => state.theme);
  const transparent = useSettings((state) => state.transparent);
  const transparency = useSettings((state) => state.transparency);
  const setTransparent = useSettings((state) => state.setTransparent);
  const setTransparency = useSettings((state) => state.setTransparency);
  const accent = useSettings((state) => state.accent);
  const accentFromArt = useSettings((state) => state.accentFromArt);
  const compactRows = useSettings((state) => state.compactRows);
  const spectrumBar = useSettings((state) => state.spectrumBar);
  const setSpectrumBar = useSettings((state) => state.setSpectrumBar);
  const closeToTray = useSettings((state) => state.closeToTray);
  const audioDevice = useSettings((state) => state.audioDevice);
  const setAudioDevice = useSettings((state) => state.setAudioDevice);
  const [eq, setEq] = useState<EqState>(loadEq);
  const changeEq = (patch: Partial<EqState>) => {
    const next = { ...eq, ...patch };
    setEq(next);
    applyEq(next);
  };
  const [outputs, setOutputs] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    void invoke<{ id: string; name: string }[]>("list_audio_outputs")
      .then(setOutputs)
      .catch(() => undefined);
  }, []);
  const changeOutput = (id: string) => {
    setAudioDevice(id || null);
    if (!useSettings.getState().nativePlayback) return;
    // O player interno precisa reiniciar para tocar na nova saída.
    usePlayer.getState().setNotice("Trocando a saída de áudio… toque a música de novo.");
    restartNativePlayback().catch((err: unknown) =>
      usePlayer.getState().setError(err instanceof Error ? err.message : String(err)),
    );
  };
  const keepAwake = useSettings((state) => state.keepAwake);
  const setKeepAwake = useSettings((state) => state.setKeepAwake);
  const startHidden = useSettings((state) => state.startHidden);
  const setStartHidden = useSettings((state) => state.setStartHidden);
  const [autostart, setAutostart] = useState(false);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    void invoke<boolean>("autostart_enabled").then(setAutostart).catch(() => undefined);
  }, []);
  const changeAutostart = (enabled: boolean, hidden: boolean) => {
    void invoke("autostart_set", { enabled, hidden })
      .then(() => setAutostart(enabled))
      .catch((err: unknown) =>
        usePlayer.getState().setError(err instanceof Error ? err.message : String(err)),
      );
  };
  const setCloseToTray = useSettings((state) => state.setCloseToTray);
  const preferredDeviceId = useSettings((state) => state.preferredDeviceId);
  const nativePlayback = useSettings((state) => state.nativePlayback);
  const sleepTimerEndsAt = useSettings((state) => state.sleepTimerEndsAt);
  const searchHistory = useSettings((state) => state.searchHistory);
  const recent = useSettings((state) => state.recent);
  const plays = useSettings((state) => state.plays);

  const setTheme = useSettings((state) => state.setTheme);
  const setAccent = useSettings((state) => state.setAccent);
  const setAccentFromArt = useSettings((state) => state.setAccentFromArt);
  const setCompactRows = useSettings((state) => state.setCompactRows);
  const setPreferredDevice = useSettings((state) => state.setPreferredDevice);
  const setNativePlayback = useSettings((state) => state.setNativePlayback);
  const setSleepTimer = useSettings((state) => state.setSleepTimer);
  const clearSearchHistory = useSettings((state) => state.clearSearchHistory);
  const clearRecent = useSettings((state) => state.clearRecent);
  const clearPlays = useSettings((state) => state.clearPlays);

  const favorites = usePlayer((state) => state.favorites);
  const clearFavorites = usePlayer((state) => state.clearFavorites);

  const [sleepNow, setSleepNow] = useState(() => Date.now());
  const [auth, setAuth] = useState(() => loadAuth());
  const [devices, setDevices] = useState<SpotifyDevice[]>([]);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [nativeBusy, setNativeBusy] = useState(false);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const [playbackAuth, setPlaybackAuth] = useState(() => hasPlaybackAuth());

  const refreshDevices = useCallback(async () => {
    if (!loadAuth()) {
      setDevices([]);
      return;
    }
    setLoadingDevices(true);
    try {
      setDevices(await getDevices());
      setDevicesError(null);
    } catch (err: unknown) {
      setDevicesError(messageOf(err));
    } finally {
      setLoadingDevices(false);
    }
  }, []);

  useEffect(() => {
    void refreshDevices();
  }, [refreshDevices]);

  useEffect(() => {
    if (!sleepTimerEndsAt) return;
    setSleepNow(Date.now());
    const timer = window.setInterval(() => setSleepNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [sleepTimerEndsAt]);

  const sleepLeft = sleepTimerEndsAt
    ? Math.max(0, Math.ceil((sleepTimerEndsAt - sleepNow) / 1000))
    : 0;

  const toggleNative = async (value: boolean) => {
    setNativeError(null);
    if (!value) {
      setNativePlayback(false);
      await disableNativePlayback();
      usePlayer.getState().setNotice("Reprodução interna desativada.");
      return;
    }

    setNativeBusy(true);
    try {
      await enableNativePlayback();
      setPlaybackAuth(hasPlaybackAuth());
      setNativePlayback(true);
      setPreferredDevice(null);
      await refreshDevices();
      usePlayer
        .getState()
        .setNotice("Reprodução no Sonora ativada: o dispositivo “Sonora” está no Spotify Connect.");
    } catch (err: unknown) {
      setNativeError(messageOf(err));
    } finally {
      setNativeBusy(false);
    }
  };

  const forgetPlayback = async () => {
    setNativeError(null);
    setNativePlayback(false);
    await disableNativePlayback();
    logoutPlayback();
    setPlaybackAuth(false);
    usePlayer.getState().setNotice("Autorização de reprodução removida.");
  };

  const disconnect = () => {
    logout();
    setNativePlayback(false);
    void disableNativePlayback();
    logoutPlayback();
    setPlaybackAuth(false);
    setAuth(null);
    setDevices([]);
    onConnectionChange();
  };

  const maskedClientId = auth
    ? `${auth.clientId.slice(0, 6)}…${auth.clientId.slice(-4)}`
    : null;

  return (
    <div className="settings">
      <section className="set-section">
        <h3>Aparência</h3>

        <strong>Tema</strong>
        <div className="theme-grid">
          {THEMES.map((item) => (
            <button
              key={item.value}
              className={`theme-card ${theme === item.value ? "active" : ""}`}
              aria-pressed={theme === item.value}
              onClick={() => setTheme(item.value)}
            >
              <i style={{ background: `linear-gradient(90deg, ${item.side} 35%, ${item.bg} 35%)` }} />
              {item.label}
            </button>
          ))}
        </div>

        <Toggle
          checked={transparent}
          onChange={setTransparent}
          label="Janela transparente"
          hint="Mostra a área de trabalho por trás, com qualquer tema"
        />

        {transparent && (
          <div className="set-row">
            <div>
              <strong>Transparência: {transparency}%</strong>
              <span>Quanto maior, mais o fundo aparece</span>
            </div>
            <input
              type="range"
              min={5}
              max={80}
              step={5}
              value={transparency}
              onChange={(event) => setTransparency(Number(event.target.value))}
              aria-label="Porcentagem de transparência"
              style={{ maxWidth: 220 }}
            />
          </div>
        )}


        <div className="set-row">
          <div>
            <strong>Cor de destaque</strong>
            <span>Usada nos botões, brilhos e realces</span>
          </div>
          <div className="swatches">
            {ACCENT_PRESETS.map((preset) => (
              <button
                key={preset.value}
                className={`swatch ${accent.toLowerCase() === preset.value ? "active" : ""}`}
                style={{ background: preset.value }}
                onClick={() => {
                  setAccent(preset.value);
                  setAccentFromArt(false);
                }}
                title={preset.name}
                aria-label={preset.name}
              />
            ))}
            <label className="swatch custom" title="Cor personalizada">
              <input
                type="color"
                value={accent}
                onChange={(event) => {
                  setAccent(event.target.value);
                  setAccentFromArt(false);
                }}
              />
            </label>
          </div>
        </div>

        <Toggle
          checked={accentFromArt}
          onChange={setAccentFromArt}
          label="Tingir a interface com a capa da música"
          hint="A cor de destaque segue a arte da faixa tocando"
        />

        <Toggle
          checked={spectrumBar}
          onChange={setSpectrumBar}
          label="Espectro na barra do player"
          hint="Barras animadas pelo som que está tocando, atrás dos controles"
        />

        <Toggle
          checked={compactRows}
          onChange={setCompactRows}
          label="Listas compactas"
          hint="Linhas menores, sem capa nas faixas dos painéis"
        />
      </section>

      <section className="set-section">
        <h3>Reprodução</h3>

        <Toggle
          checked={autostart}
          onChange={(value) => changeAutostart(value, startHidden)}
          label="Iniciar com o computador"
          hint="Abre o Sonora quando você entra no sistema"
        />

        <Toggle
          checked={startHidden}
          onChange={(value) => {
            setStartHidden(value);
            if (autostart) changeAutostart(true, value);
          }}
          label="Abrir direto na bandeja"
          hint="Ao iniciar com o computador, não mostra a janela"
        />

        <Toggle
          checked={keepAwake}
          onChange={setKeepAwake}
          label="Não deixar o computador suspender tocando"
          hint="A tela ainda apaga e bloqueia normalmente"
        />

        <Toggle
          checked={closeToTray}
          onChange={setCloseToTray}
          label="Continuar na bandeja ao fechar"
          hint="Fechar a janela mantém a música; para sair, use o ícone na bandeja"
        />

        <div className="set-row">
          <div>
            <strong>Dispositivo preferido</strong>
            <span>Onde o Spotify toca quando a fila começa</span>
          </div>
          <div className="device-select">
            <select
              value={preferredDeviceId ?? ""}
              onChange={(event) => setPreferredDevice(event.target.value || null)}
            >
              <option value="">Automático (dispositivo ativo)</option>
              {devices
                .filter((device) => device.id)
                .map((device) => (
                  <option key={device.id} value={device.id ?? ""}>
                    {device.name}
                    {device.type === "Computer" ? " (computador)" : ""}
                  </option>
                ))}
            </select>
            <button className="ghost" onClick={() => void refreshDevices()} disabled={loadingDevices}>
              {loadingDevices ? "Atualizando…" : "Atualizar"}
            </button>
          </div>
        </div>

        <div className="set-row">
          <div>
            <strong>Saída de áudio</strong>
            <span>Onde o player interno do Sonora toca (placa de som, fone, HDMI…)</span>
          </div>
          <div className="device-select">
            <select value={audioDevice ?? ""} onChange={(event) => changeOutput(event.target.value)}>
              <option value="">Padrão do sistema</option>
              {audioDevice && !outputs.some((output) => output.id === audioDevice) && (
                <option value={audioDevice}>{audioDevice} (indisponível)</option>
              )}
              {outputs.map((output) => (
                <option key={output.id} value={output.id}>
                  {output.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="set-row eq-row">
          <div>
            <strong>Equalizador</strong>
            <span>10 bandas no player interno do Sonora (vale para a próxima música)</span>
          </div>
          <label className="eq-switch">
            <input
              type="checkbox"
              checked={eq.on}
              onChange={(event) => changeEq({ on: event.target.checked })}
            />
            {eq.on ? "Ligado" : "Desligado"}
          </label>
        </div>
        <div className={`eq-panel ${eq.on ? "" : "off"}`}>
          <div className="eq-presets">
            {Object.entries(EQ_PRESETS).map(([name, bands]) => (
              <button key={name} className="chip" onClick={() => changeEq({ bands, on: true })}>
                {name}
              </button>
            ))}
          </div>
          <div className="eq-bands">
            <div className="eq-band">
              <input
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={eq.preamp}
                onChange={(event) => changeEq({ preamp: Number(event.target.value) })}
                aria-label="Pré-amp"
              />
              <small>{eq.preamp > 0 ? "+" : ""}{eq.preamp} dB</small>
              <b>Pré</b>
            </div>
            {EQ_BANDS.map((label, index) => (
              <div className="eq-band" key={label}>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={eq.bands[index]}
                  onChange={(event) => {
                    const bands = [...eq.bands];
                    bands[index] = Number(event.target.value);
                    changeEq({ bands });
                  }}
                  aria-label={`${label} Hz`}
                />
                <small>{eq.bands[index] > 0 ? "+" : ""}{eq.bands[index]} dB</small>
                <b>{label}</b>
              </div>
            ))}
          </div>
        </div>

        <div className="set-row">
          <div>
            <strong>Timer de sono</strong>
            <span>
              {sleepLeft > 0
                ? `A reprodução será pausada em ${formatTime(sleepLeft)}`
                : "Pausa a reprodução depois de um tempo"}
            </span>
          </div>
          <div className="device-select">
            {sleepTimerEndsAt ? (
              <button className="ghost" onClick={() => setSleepTimer(null)}>
                Cancelar
              </button>
            ) : (
              [15, 30, 60].map((minutes) => (
                <button
                  key={minutes}
                  className="ghost"
                  onClick={() => setSleepTimer(minutes)}
                >
                  {minutes} min
                </button>
              ))
            )}
          </div>
        </div>

        <Toggle
          checked={nativePlayback}
          onChange={(value) => void toggleNative(value)}
          label="Tocar dentro do Sonora (experimental)"
          hint={
            nativeBusy
              ? "Conclua o login no navegador para autorizar a reprodução…"
              : nativePlayback
                ? "Player interno ativo como dispositivo “Sonora” no Spotify Connect"
                : "Usa o player embutido (librespot), como o Spotifast — não precisa do app do Spotify"
          }
          disabled={nativeBusy}
        />

        {nativeError && <p className="set-note warn">{nativeError}</p>}
        {!auth && (
          <p className="set-note">Conecte o Spotify para escolher um dispositivo.</p>
        )}
        {devicesError && <p className="set-note warn">{devicesError}</p>}
        <p className="set-note">
          O player interno usa o protocolo não oficial do Spotify (librespot), diferente da Web
          API oficial — há risco de bloqueio da conta, então use por sua conta e risco. Exige
          Premium e toca em 320 kbps via PipeWire/PulseAudio. O visualizador de espectro (tela de
          reprodução) captura o áudio do sistema e calcula as bandas em tempo real.
        </p>
      </section>

      <section className="set-section">
        <h3>Conta</h3>
        {auth && playbackAuth && (
          <div className="set-row">
            <div>
              <strong>Reprodução interna autorizada</strong>
              <span>Token de streaming (librespot) salvo só neste computador</span>
            </div>
            <button className="ghost" onClick={() => void forgetPlayback()}>
              Esquecer autorização
            </button>
          </div>
        )}
        {auth ? (
          <div className="set-row">
            <div>
              <strong>Spotify conectado</strong>
              <span>
                Client ID {maskedClientId} · tokens salvos só neste computador
              </span>
            </div>
            <button className="ghost danger" onClick={disconnect}>
              Desconectar
            </button>
          </div>
        ) : (
          <p className="set-note">
            Nenhuma conta conectada. Abra <strong>Top</strong> ou <strong>Biblioteca</strong>{" "}
            para colar seu Client ID e entrar com o Spotify.
          </p>
        )}
      </section>

      <section className="set-section">
        <h3>Dados locais</h3>

        <div className="set-row">
          <div>
            <strong>Histórico de buscas</strong>
            <span>{searchHistory.length} buscas salvas</span>
          </div>
          <button
            className="ghost"
            onClick={clearSearchHistory}
            disabled={searchHistory.length === 0}
          >
            Limpar
          </button>
        </div>

        <div className="set-row">
          <div>
            <strong>Tocadas recentemente</strong>
            <span>{recent.length} faixas no histórico</span>
          </div>
          <button className="ghost" onClick={clearRecent} disabled={recent.length === 0}>
            Limpar
          </button>
        </div>

        <div className="set-row">
          <div>
            <strong>Contagem de reproduções</strong>
            <span>{plays.length} faixas contabilizadas no Sonora</span>
          </div>
          <button className="ghost" onClick={clearPlays} disabled={plays.length === 0}>
            Limpar
          </button>
        </div>

        <div className="set-row">
          <div>
            <strong>Favoritas</strong>
            <span>{favorites.length} faixas salvas no app</span>
          </div>
          <button className="ghost" onClick={clearFavorites} disabled={favorites.length === 0}>
            Limpar
          </button>
        </div>

        <p className="set-note">
          Tokens do Spotify, preferências e favoritas ficam no armazenamento local do app
          (localStorage). Letras são buscadas no LRCLIB e ficam em cache só na memória.
        </p>
      </section>

      <section className="set-section">
        <h3>Atalhos</h3>
        <div className="shortcut-grid">
          {SHORTCUTS.map(([keys, action]) => (
            <div key={keys} className="shortcut">
              <kbd>{keys}</kbd>
              <span>{action}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="set-section">
        <h3>Sobre</h3>
        <p className="set-note">
          <strong>Sonora 0.2.0</strong> — player desktop em Tauri + React usando a API oficial
          do Spotify (Web API + Spotify Connect) e letras do LRCLIB. Inspirado em recursos do
          Spotifast. Sem anúncios extras.
        </p>
      </section>
    </div>
  );
}
