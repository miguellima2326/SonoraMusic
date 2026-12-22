import { HeartIcon, GearIcon, MusicIcon, SpotifyIcon } from "./Icons";
import type { ViewKind } from "../App";
import { useState } from "react";
import type { SpotifyAlbum, SpotifyPlaylist } from "../lib/spotify-player";
import { Cover } from "./Cover";

interface SidebarProps {
  view: ViewKind;
  onNavigate: (view: ViewKind) => void;
  favoriteCount: number;
  library: SpotifyPlaylist[];
  activeId?: string;
  onOpenPlaylist: (playlist: SpotifyPlaylist) => void;
  albums: SpotifyAlbum[];
  onOpenAlbum: (album: SpotifyAlbum) => void;
}

export function Sidebar({
  view,
  onNavigate,
  favoriteCount,
  library,
  activeId,
  onOpenPlaylist,
  albums,
  onOpenAlbum,
}: SidebarProps) {
  const [tab, setTab] = useState<"playlists" | "albums">("playlists");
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

      {(library.length > 0 || albums.length > 0) && (
        <div className="lib">
          <h3>Sua biblioteca</h3>
          <div className="chips">
            <button
              className={`chip ${tab === "playlists" ? "active" : ""}`}
              onClick={() => setTab("playlists")}
            >
              Playlists
            </button>
            <button
              className={`chip ${tab === "albums" ? "active" : ""}`}
              onClick={() => setTab("albums")}
            >
              Álbuns
            </button>
          </div>
          <div className="lib-list">
            {tab === "playlists"
              ? library.map((item) => (
                  <button
                    key={item.id}
                    className={`lib-item ${activeId === item.id ? "active" : ""}`}
                    onClick={() => onOpenPlaylist(item)}
                    title={item.title}
                  >
                    <Cover src={item.artwork} alt={item.title} iconSize={16} />
                    <span>
                      <strong>{item.title}</strong>
                      <small>Playlist • {item.owner}</small>
                    </span>
                  </button>
                ))
              : albums.map((item) => (
                  <button
                    key={item.id}
                    className={`lib-item ${activeId === item.id ? "active" : ""}`}
                    onClick={() => onOpenAlbum(item)}
                    title={item.title}
                  >
                    <Cover src={item.artwork} alt={item.title} iconSize={16} />
                    <span>
                      <strong>{item.title}</strong>
                      <small>Álbum • {item.artist}</small>
                    </span>
                  </button>
                ))}
          </div>
        </div>
      )}
    </aside>
  );
}
