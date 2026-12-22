import { useEffect } from "react";
import { useSettings } from "../store/settings";
import { usePlayer } from "../store/player";
import { Cover } from "./Cover";
import { CloseIcon } from "./Icons";
import { LyricsBody } from "./LyricsPanel";

function isTauri(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

/** Capa grande de um lado e a letra sincronizada do outro. */
export function LyricsFullscreen() {
  const track = usePlayer((state) => state.current());
  const toggleLyricsFull = useSettings((state) => state.toggleLyricsFull);

  // Também coloca a janela em tela cheia (e devolve ao sair)
  useEffect(() => {
    if (!isTauri()) return;
    void import("@tauri-apps/api/window").then(({ getCurrentWindow }) =>
      getCurrentWindow().setFullscreen(true),
    );
    return () => {
      void import("@tauri-apps/api/window").then(({ getCurrentWindow }) =>
        getCurrentWindow().setFullscreen(false),
      );
    };
  }, []);

  return (
    <div className="lyrics-full">
      <div
        className="np-backdrop"
        style={track?.artwork ? { backgroundImage: `url(${track.artwork})` } : undefined}
      />
      <div className="np-shade" />
      <button
        className="icon-btn lyrics-full-close"
        onClick={() => toggleLyricsFull(false)}
        aria-label="Sair da tela cheia"
        title="Sair (Esc ou F)"
      >
        <CloseIcon size={20} />
      </button>
      <div className="lyrics-full-art">
        <Cover src={track?.artwork} alt={track?.title ?? ""} iconSize={60} />
        <strong>{track?.title ?? "Nada tocando"}</strong>
        <span>{track?.artist}</span>
      </div>
      <LyricsBody track={track} className="lyrics-full-body lyrics-body" />
    </div>
  );
}
