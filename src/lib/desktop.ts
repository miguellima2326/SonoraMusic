import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { usePlayer } from "../store/player";
import { useSettings } from "../store/settings";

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
  if (!("__TAURI_INTERNALS__" in window)) return;

  void listen<string>("media-key", (event) => onKey(event.payload));

  const applyTray = (enabled: boolean) => void invoke("set_close_to_tray", { enabled });
  applyTray(useSettings.getState().closeToTray);
  useSettings.subscribe((state, previous) => {
    if (state.closeToTray !== previous.closeToTray) applyTray(state.closeToTray);
  });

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
