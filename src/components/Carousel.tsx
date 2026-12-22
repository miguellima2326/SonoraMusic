import { useRef, type ReactNode } from "react";
import { BackIcon, ForwardIcon } from "./Icons";

/** Fileira de cards com rolagem horizontal e setas. */
export function Carousel({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const scroll = (dir: number) =>
    ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: "smooth" });
  return (
    <div className="carousel-wrap">
      <button className="carousel-arrow left" onClick={() => scroll(-1)} aria-label="Anterior">
        <BackIcon size={18} />
      </button>
      <div className="carousel" ref={ref}>
        {children}
      </div>
      <button className="carousel-arrow right" onClick={() => scroll(1)} aria-label="Próximo">
        <ForwardIcon size={18} />
      </button>
    </div>
  );
}
