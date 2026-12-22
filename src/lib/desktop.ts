import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { usePlayer } from "../store/player";
import { applyEq, loadEq } from "./equalizer";
import { startRadio } from "./spotify-player";
import { useSettings } from "../store/settings";

function onCommand(command: string) {
  const player = usePlayer.getState();
  if (command.startsWith("radio:")) {
    startRadio(command.slice(6)).catch((err: unknown) => player.setError(String(err)));
    return;
  }
  const [verb, value] = command.split(":");
  const amount = Number(value);
  if (verb === "volume") player.setVolume(amount / 100);
  else if (verb === "volume-up") player.setVolume(player.volume + amount / 100);
  else if (verb === "volume-down") player.setVolume(player.volume - amount / 100);
  else if (verb === "mute") player.toggleMute();
  else if (verb === "radio") {
    const uri = player.current()?.uri;
    if (uri) startRadio(uri).catch((err: unknown) => player.setError(String(err)));
  }
  else if (verb === "shuffle") player.toggleShuffle();
  else if (verb === "repeat") player.cycleRepeat();
  else if (verb === "like") {
    const track = player.current();
    if (track) player.toggleFavorite(track);
  } else onKey(verb === "play-pause" ? "toggle" : verb === "previous" ? "prev" : verb);
}

function onKey(key: string) {
  const player = usePlayer.getState();
  if (key === "toggle") player.toggle();
  else if (key === "play" && !player.playing) player.toggle();
  else if (key === "pause" && player.playing) player.toggle();
  else if (key === "next") player.next();
  else if (key === "prev") player.prev();
}

/** Liga a bandeja e as teclas de mídia ao player. */
export function startDesktopIntegration() {
  applyEq(loadEq());
  if (!("__TAURI_INTERNALS__" in window)) return;

  void listen<string>("media-key", (event) => onKey(event.payload));
  void listen<string>("cli-command", (event) => onCommand(event.payload));

  const applyTray = (enabled: boolean) => void invoke("set_close_to_tray", { enabled });
  applyTray(useSettings.getState().closeToTray);
  useSettings.subscribe((state, previous) => {
    if (state.closeToTray !== previous.closeToTray) applyTray(state.closeToTray);
  });

  // Não deixa o computador suspender enquanto toca
  let awake: boolean | null = null;
  const syncAwake = () => {
    const want = usePlayer.getState().playing && useSettings.getState().keepAwake;
    if (want === awake) return;
    awake = want;
    void invoke("set_keep_awake", { enabled: want }).catch(() => undefined);
  };
  usePlayer.subscribe(syncAwake);
  useSettings.subscribe(syncAwake);

  let last = "";
  usePlayer.subscribe((state) => {
    const track = state.current();
    if (!track) return;
    // Só avisa o sistema quando muda a faixa, o estado ou a cada 5 s.
    const key = `${track.id}|${state.playing}|${Math.floor(state.position / 5)}`;
    if (key === last) return;
    last = key;
    void invoke("media_update", {
      title: track.title,
      artist: track.artist,
      artwork: track.artwork ?? null,
      duration: state.duration,
      position: state.position,
      playing: state.playing,
    });
  });
}
