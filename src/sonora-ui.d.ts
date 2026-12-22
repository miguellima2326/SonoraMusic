import type { DetailedHTMLProps, HTMLAttributes } from "react";

type SonoraFaceState = "tocando" | "pausado" | "carregando" | "curtida" | "offline" | "pronto";

// Elementos do pacote de marca (public/sonora-ui.js).
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "sonora-face": DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        estado?: SonoraFaceState;
      };
      "sonora-eq": DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        tocando?: boolean | "";
      };
    }
  }
}
