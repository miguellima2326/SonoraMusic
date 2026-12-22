import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copyText } from "../lib/clipboard";
import { addToQueue } from "../lib/spotify-player";
import { useCoverViewer } from "../store/cover";
import { usePlayer } from "../store/player";
import type { Track } from "../types";

interface TrackMenuProps {
  track: Track;
  x: number;
  y: number;
  onClose: () => void;
  onArtist?: (track: Track) => void;
  onAlbum?: (track: Track) => void;
}

interface Item {
  label: string;
  run: () => void;
}

/** Menu "…" (ou botão direito) de uma música. */
export function TrackMenu({ track, x, y, onClose, onArtist, onAlbum }: TrackMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const setError = usePlayer((state) => state.setError);
  const setNotice = usePlayer((state) => state.setNotice);

  // Mantém o menu inteiro dentro da janela
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - box.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - box.height - 8)),
    });
  }, [x, y]);

  useEffect(() => {
    const close = () => onClose();
    const onKey = (event: KeyboardEvent) => {
      if (event.code === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    document.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [onClose]);

  const copy = (text: string, notice: string) => {
    void copyText(text).then((ok) => {
      if (ok) setNotice(notice);
      else setError("Não consegui copiar para a área de transferência.");
    });
  };

  const items: Item[] = [];
  if (track.uri) {
    items.push({
      label: "Adicionar à fila",
      run: () => {
        addToQueue(track.uri!)
          .then(() => setNotice(`Na fila: ${track.title}`))
          .catch((err: unknown) =>
            setError(err instanceof Error ? err.message : "Não consegui adicionar à fila."),
          );
      },
    });
  }
  if (onArtist && track.artistId) {
    items.push({ label: "Ir para o artista", run: () => onArtist(track) });
  }
  if (onAlbum && track.albumId) {
    items.push({ label: "Ir para o álbum", run: () => onAlbum(track) });
  }
  if (track.artwork) {
    items.push({
      label: "Ver capa",
      run: () => useCoverViewer.getState().open(track.artwork, track.albumName ?? track.title),
    });
  }
  if (track.permalink) {
    items.push({
      label: "Copiar link",
      run: () => copy(track.permalink!, `Link copiado: ${track.title}`),
    });
  }
  items.push({
    label: "Copiar título e artista",
    run: () => copy(`${track.title} — ${track.artist}`, "Copiado"),
  });

  return createPortal(
    <div className="menu-backdrop" onMouseDown={onClose} onContextMenu={(e) => e.preventDefault()}>
      <div
        ref={ref}
        className="track-menu"
        style={{ left: pos.left, top: pos.top }}
        role="menu"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="track-menu-title">
          <strong>{track.title}</strong>
          <span>{track.artist}</span>
        </div>
        {items.map((item) => (
          <button
            key={item.label}
            role="menuitem"
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
