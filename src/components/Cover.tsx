import { useEffect, useState } from "react";
import { useCoverViewer } from "../store/cover";
import { MusicIcon } from "./Icons";

interface CoverProps {
  src?: string;
  alt: string;
  className?: string;
  iconSize?: number;
  /** Clicar na capa abre ela em tamanho grande. */
  zoom?: boolean;
}

export function Cover({ src, alt, className, iconSize = 20, zoom = false }: CoverProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div
      className={`cover ${zoom && src ? "zoomable" : ""} ${className ?? ""}`}
      onClick={
        zoom && src
          ? (event) => {
              event.stopPropagation();
              useCoverViewer.getState().open(src, alt);
            }
          : undefined
      }
      title={zoom && src ? "Ver capa em tamanho grande" : undefined}
    >
      {src && !failed ? (
        <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <MusicIcon size={iconSize} />
      )}
    </div>
  );
}
