import { create } from "zustand";

interface CoverViewer {
  cover: { src: string; title: string } | null;
  open(src: string | undefined, title: string): void;
  close(): void;
}

export const useCoverViewer = create<CoverViewer>((set) => ({
  cover: null,
  open(src, title) {
    if (src) set({ cover: { src, title } });
  },
  close() {
    set({ cover: null });
  },
}));
