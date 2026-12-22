import { useSettings } from "../store/settings";
import { usePlayer } from "../store/player";
import { ExpandIcon, CloseIcon } from "./Icons";
import { LyricsBody } from "./LyricsPanel";
import { QueueBody } from "./QueuePanel";

/** Painel único da direita: Fila, Recentes e Letras em abas. */
export function SidePanel() {
  const lyricsOpen = useSettings((state) => state.lyricsOpen);
  const panelTab = useSettings((state) => state.panelTab);
  const setPanelTab = useSettings((state) => state.setPanelTab);
  const closePanels = useSettings((state) => state.closePanels);
  const toggleLyricsFull = useSettings((state) => state.toggleLyricsFull);
  const track = usePlayer((state) => state.current());
  const tab = lyricsOpen ? "lyrics" : panelTab;

  return (
    <aside className="panel">
      <div className="panel-head">
        <div className="panel-tabs">
          {(
            [
              ["queue", "Fila"],
              ["recent", "Recentes"],
              ["lyrics", "Letras"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              className={`chip ${tab === key ? "active" : ""}`}
              onClick={() => setPanelTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "lyrics" && (
          <button
            className="icon-btn"
            onClick={() => toggleLyricsFull(true)}
            aria-label="Letras em tela cheia"
            title="Letras em tela cheia (F)"
          >
            <ExpandIcon size={17} />
          </button>
        )}
        <button className="icon-btn" onClick={closePanels} aria-label="Fechar painel">
          <CloseIcon size={17} />
        </button>
      </div>

      {tab === "lyrics" ? (
        <>
          <LyricsBody track={track} />
          <div className="panel-foot">Letra via LRCLIB</div>
        </>
      ) : (
        <QueueBody tab={tab} />
      )}
    </aside>
  );
}
