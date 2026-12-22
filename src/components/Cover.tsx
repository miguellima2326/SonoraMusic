import { useEffect, useState } from "react";
import { MusicIcon } from "./Icons";

interface CoverProps {
  src?: string;
  alt: string;
  className?: string;
  iconSize?: number;
}

export function Cover({ src, alt, className, iconSize = 20 }: CoverProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div className={`cover ${className ?? ""}`}>
      {src && !failed ? (
        <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <MusicIcon size={iconSize} />
      )}
    </div>
  );
}
