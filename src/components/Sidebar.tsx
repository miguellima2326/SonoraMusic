import { HeartIcon, GearIcon, MusicIcon, SpotifyIcon } from "./Icons";
import type { ViewKind } from "../App";

interface SidebarProps {
  view: ViewKind;
  onNavigate: (view: ViewKind) => void;
  favoriteCount: number;
}

export function Sidebar({ view, onNavigate, favoriteCount }: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="4" y="10" width="3" height="8" rx="1.5" fill="currentColor" />
            <rect x="10.5" y="5" width="3" height="13" rx="1.5" fill="currentColor" />
            <rect x="17" y="8" width="3" height="10" rx="1.5" fill="currentColor" />
          </svg>
        </div>
        <div>
          <h1>Sonora</h1>
          <span>seu Spotify, do seu jeito</span>
        </div>
      </div>

      <nav className="nav">
        <button className={view === "home" ? "active" : ""} onClick={() => onNavigate("home")}>
          <MusicIcon size={18} /> Top
        </button>
        <button className={view === "spotify" ? "active" : ""} onClick={() => onNavigate("spotify")}>
          <SpotifyIcon size={18} /> Biblioteca
        </button>
        <button
          className={view === "favorites" ? "active" : ""}
          onClick={() => onNavigate("favorites")}
        >
          <HeartIcon size={18} filled /> Favoritas
          {favoriteCount > 0 && <span className="count">{favoriteCount}</span>}
        </button>
        <button
          className={view === "settings" ? "active" : ""}
          onClick={() => onNavigate("settings")}
        >
          <GearIcon size={18} /> Configurações
        </button>
      </nav>

      <div className="sidebar-foot">
        Catálogo oficial do Spotify.
        <br />
        Letras via LRCLIB. Sem anúncios extras.
      </div>
    </aside>
  );
}
