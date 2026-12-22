import type { ReactNode } from "react";

export function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="section">
      <div className="section-head">
        <h3>{title}</h3>
        {hint && <span>{hint}</span>}
      </div>
      {children}
    </section>
  );
}

export function Loader({ label }: { label: string }) {
  return (
    <div className="loader">
      <sonora-face estado="carregando" />
      <span>{label}</span>
    </div>
  );
}

/** Tela vazia com o fantasminha da marca. */
export function Empty({
  children,
  estado = "pronto",
}: {
  children: ReactNode;
  estado?: "pronto" | "offline";
}) {
  return (
    <div className="empty">
      <sonora-face estado={estado} />
      <p>{children}</p>
    </div>
  );
}
