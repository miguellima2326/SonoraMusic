import { useEffect } from "react";
import { useCoverViewer } from "../store/cover";

/** Capa em tamanho grande. Clique fora, ou Esc, para fechar. */
export function CoverViewer() {
  const cover = useCoverViewer((state) => state.cover);
  const close = useCoverViewer((state) => state.close);

  useEffect(() => {
    if (!cover) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [cover, close]);

  if (!cover) return null;
  return (
    <div className="cover-viewer" onClick={close} role="dialog" aria-label={cover.title}>
      <img src={cover.src} alt={cover.title} onClick={(event) => event.stopPropagation()} />
      <span>{cover.title}</span>
    </div>
  );
}
