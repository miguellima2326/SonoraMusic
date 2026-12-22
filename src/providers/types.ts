import type { Album, Source, Track } from "../types";

/**
 * Todo provedor de música implementa esta interface.
 * A UI nunca fala com uma API específica: ela só consome Track/Album.
 */
export interface MusicProvider {
  id: Source;
  label: string;
  /** Busca faixas tocáveis na hora. */
  search?(query: string): Promise<Track[]>;
  /** Lista de destaques / populares. */
  trending?(): Promise<Track[]>;
  /** Busca itens que precisam ser abertos antes de virar faixa. */
  searchAlbums?(query: string): Promise<Album[]>;
  albumTracks?(albumId: string): Promise<Track[]>;
}
