import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copyText } from "../lib/clipboard";
import {
  addToPlaylist,
  addToQueue,
  createPlaylist,
  editablePlaylists,
  startRadio,
  type SpotifyPlaylist,
} from "../lib/spotify-player";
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
  /** Quando a lista é uma playlist editável: tira esta faixa dela. */
  onRemove?: (track: Track) => void;
}

interface Item {
  label: string;
  run: () => void;
}

/** Menu "…" (ou botão direito) de uma música. */
export function TrackMenu({ track, x, y, onClose, onArtist, onAlbum, onRemove }: TrackMenuProps) {
  const [step, setStep] = useState<"main" | "playlists">("main");
  const [lists, setLists] = useState<SpotifyPlaylist[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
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

  useEffect(() => {
    if (step !== "playlists" || lists) return;
    editablePlaylists()
      .then(setLists)
      .catch((err: unknown) => setListError(err instanceof Error ? err.message : String(err)));
  }, [step, lists]);

  const addTo = (list: SpotifyPlaylist) => {
    onClose();
    addToPlaylist(list.id, [track.uri!])
      .then(() => setNotice(`Adicionada a “${list.title}”`))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  const addToNew = () => {
    const name = window.prompt("Nome da nova playlist:", track.title)?.trim();
    if (!name) return;
    onClose();
    createPlaylist(name)
      .then((list) => addToPlaylist(list.id, [track.uri!]).then(() => list))
      .then((list) => setNotice(`Criada “${list.title}” com a música`))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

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
  if (track.uri?.startsWith("spotify:track:")) {
    items.push({ label: "Adicionar à playlist…", run: () => setStep("playlists") });
  }
  if (track.uri) {
    items.push({
      label: "Iniciar rádio da música",
      run: () => {
        startRadio(track.uri!)
          .then(() => setNotice(`Rádio de ${track.title}`))
          .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
      },
    });
  }
  if (track.artistId) {
    items.push({
      label: "Iniciar rádio do artista",
      run: () => {
        startRadio(`spotify:artist:${track.artistId}`)
          .then(() => setNotice(`Rádio de ${track.artistName ?? track.artist}`))
          .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
      },
    });
  }
  if (onRemove) {
    items.push({ label: "Remover desta playlist", run: () => onRemove(track) });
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
        {step === "playlists" ? (
          <>
            <button role="menuitem" onClick={() => setStep("main")}>
              ← Voltar
            </button>
            <button role="menuitem" onClick={addToNew}>
              + Nova playlist
            </button>
            <div className="track-menu-scroll">
              {listError ? (
                <div className="lib-empty">{listError}</div>
              ) : !lists ? (
                <div className="lib-empty">Carregando…</div>
              ) : lists.length === 0 ? (
                <div className="lib-empty">Nenhuma playlist sua encontrada.</div>
              ) : (
                lists.map((list) => (
                  <button key={list.id} role="menuitem" onClick={() => addTo(list)}>
                    {list.title}
                  </button>
                ))
              )}
            </div>
          </>
        ) : (
          items.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              onClick={() => {
                if (item.label === "Adicionar à playlist…") {
                  item.run();
                  return;
                }
                onClose();
                item.run();
              }}
            >
              {item.label}
            </button>
          ))
        )}
      </div>
    </div>,
    document.body,
  );
}
