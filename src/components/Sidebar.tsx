import { HeartIcon, GearIcon, MusicIcon, PinIcon, SearchIcon, SpotifyIcon } from "./Icons";
import type { ViewKind } from "../App";
import { useMemo, useState } from "react";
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
  onOpenArtist: (artist: { id: string; name: string; image?: string }) => void;
  onCreatePlaylist: (name: string) => void;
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
  onOpenArtist,
  onCreatePlaylist,
}: SidebarProps) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [tab, setTab] = useState<"playlists" | "albums" | "artists">("playlists");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<"recent" | "name">("recent");
  const [pinned, setPinned] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("sonora:pinned") ?? "[]") as string[];
    } catch {
      return [];
    }
  });
  const togglePin = (key: string) => {
    const next = pinned.includes(key) ? pinned.filter((k) => k !== key) : [...pinned, key];
    setPinned(next);
    localStorage.setItem("sonora:pinned", JSON.stringify(next));
  };

  const items = useMemo(() => {
    type Item = {
      key: string;
      id: string;
      title: string;
      sub: string;
      artwork?: string;
      open: () => void;
    };
    let list: Item[];
    if (tab === "playlists") {
      list = library.map((p) => ({
        key: `p:${p.id}`,
        id: p.id,
        title: p.title,
        sub: `Playlist • ${p.owner}`,
        artwork: p.artwork,
        open: () => onOpenPlaylist(p),
      }));
    } else if (tab === "albums") {
      list = albums.map((a) => ({
        key: `a:${a.id}`,
        id: a.id,
        title: a.title,
        sub: `Álbum • ${a.artist}`,
        artwork: a.artwork,
        open: () => onOpenAlbum(a),
      }));
    } else {
      const seen = new Set<string>();
      list = [];
      for (const a of albums) {
        if (!a.artistId || seen.has(a.artistId)) continue;
        seen.add(a.artistId);
        const name = a.artist.split(", ")[0];
        list.push({
          key: `r:${a.artistId}`,
          id: a.artistId,
          title: name,
          sub: "Artista",
          artwork: a.artwork,
          open: () => onOpenArtist({ id: a.artistId!, name, image: a.artwork }),
        });
      }
    }
    const term = filter.trim().toLowerCase();
    if (term) list = list.filter((i) => `${i.title} ${i.sub}`.toLowerCase().includes(term));
    if (sort === "name") list = [...list].sort((x, y) => x.title.localeCompare(y.title, "pt-BR"));
    // fixados sempre no topo, mantendo a ordem escolhida
    return [...list.filter((i) => pinned.includes(i.key)), ...list.filter((i) => !pinned.includes(i.key))];
  }, [tab, library, albums, filter, sort, pinned, onOpenPlaylist, onOpenAlbum, onOpenArtist]);
  return (
    <aside className="sidebar">
      <div className="brand">
        <img className="brand-mark" src="/sonora-icone.svg" alt="" width="38" height="38" />
        <div>
          <h1>Sonora</h1>
          <span>seu Spotify, do seu jeito</span>
        </div>
      </div>

      <nav className="nav">
        <button className={view === "home" ? "active" : ""} onClick={() => onNavigate("home")}>
          <MusicIcon size={18} /> Início
        </button>
        <button
          className={view === "search" ? "active" : ""}
          onClick={() => {
            onNavigate("search");
            document.getElementById("search-input")?.focus();
          }}
        >
          <SearchIcon size={18} /> Buscar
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
            {(
              [
                ["playlists", "Playlists"],
                ["albums", "Álbuns"],
                ["artists", "Artistas"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                className={`chip ${tab === key ? "active" : ""}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
            <button
              className="chip add"
              onClick={() => setCreating(!creating)}
              title="Nova playlist"
              aria-label="Nova playlist"
            >
              +
            </button>
          </div>
          {creating && (
            <form
              className="lib-new"
              onSubmit={(event) => {
                event.preventDefault();
                const name = newName.trim();
                if (!name) return;
                onCreatePlaylist(name);
                setNewName("");
                setCreating(false);
                setTab("playlists");
              }}
            >
              <input
                className="lib-search"
                autoFocus
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="Nome da playlist"
              />
            </form>
          )}
          <div className="lib-tools">
            <input
              className="lib-search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Buscar na biblioteca"
              aria-label="Buscar na biblioteca"
            />
            <button
              className="chip"
              onClick={() => setSort(sort === "recent" ? "name" : "recent")}
              title="Ordenar"
            >
              {sort === "recent" ? "Recentes" : "A–Z"}
            </button>
          </div>
          <div className="lib-list">
            {items.map((item) => (
              <div key={item.key} className={`lib-item ${activeId === item.id ? "active" : ""}`}>
                <button className="lib-open" onClick={item.open} title={item.title}>
                  <Cover src={item.artwork} alt={item.title} iconSize={16} />
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.sub}</small>
                  </span>
                </button>
                <button
                  className={`lib-pin ${pinned.includes(item.key) ? "on" : ""}`}
                  onClick={() => togglePin(item.key)}
                  aria-label={pinned.includes(item.key) ? "Desafixar" : "Fixar no topo"}
                  title={pinned.includes(item.key) ? "Desafixar" : "Fixar no topo"}
                >
                  <PinIcon size={14} />
                </button>
              </div>
            ))}
            {items.length === 0 && <div className="lib-empty">Nada encontrado.</div>}
          </div>
        </div>
      )}
    </aside>
  );
}
