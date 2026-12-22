# Sonora

Player de música para desktop (Windows e Linux) feito com **Tauri 2 + React + TypeScript**.

Toca streaming de três fontes abertas, sem login, sem anúncio e sem baixar arquivos:

| Fonte | O que oferece | Precisa de chave? |
| --- | --- | --- |
| [Audius](https://audius.co) | Milhões de faixas de artistas independentes | Não |
| [Internet Archive](https://archive.org) | Domínio público, netlabels, shows ao vivo | Não |
| [Radio Browser](https://www.radio-browser.info) | ~50 mil rádios web do mundo | Não |
| [Spotify](https://developer.spotify.com) | Catálogo completo, curtidas, playlists, top | Client ID + Premium |

## Spotify Premium (opcional)

O Sonora fala com a **API oficial do Spotify** e controla a reprodução via **Spotify
Connect**: o áudio toca no Spotify que estiver aberto (player web no navegador ou app
desktop) e o Sonora manda nele. Isso contorna o fato de o WebKitGTK (Tauri no Linux) não
ter DRM Widevine para rodar o Web Playback SDK dentro da janela.

Para ativar:

1. Crie um app em <https://developer.spotify.com/dashboard> (nome livre).
2. Em **Redirect URI**, adicione exatamente `http://127.0.0.1:8888/callback`.
3. Marque **Web API** e salve.
4. No Sonora, aba **Spotify**, cole o **Client ID** e clique em **Conectar com Spotify**.
5. Mantenha o Spotify aberto em algum dispositivo (aba do player web já serve) para o
   Sonora poder iniciar a reprodução.

Escopos usados: `user-read-playback-state`, `user-modify-playback-state`,
`user-read-currently-playing`, `user-read-private`, `user-library-read`,
`playlist-read-private`, `user-top-read`. Os tokens ficam só no `localStorage` do app;
não há backend.

## Rodando

Pré-requisitos:

- Node 18+ e npm
- Rust (stable) — instale com <https://rustup.rs>
- Linux: `webkit2gtk-4.1`, `libsoup3`, `gtk3`, `librsvg`, `libxdo`, ferramentas de build
  **e os codecs do GStreamer** (sem eles o app abre mas não toca MP3)
  ```bash
  # Arch
  sudo pacman -S --needed base-devel webkit2gtk-4.1 libsoup3 gtk3 librsvg libxdo openssl \
    gst-plugins-good gst-plugins-ugly gst-libav
  # Debian/Ubuntu
  sudo apt install build-essential libwebkit2gtk-4.1-dev libsoup-3.0-dev libgtk-3-dev \
    librsvg2-dev libxdo-dev libssl-dev gstreamer1.0-plugins-good \
    gstreamer1.0-plugins-ugly gstreamer1.0-libav
  ```

  Teste rápido: `gst-inspect-1.0 mpg123audiodec` deve responder algo (e não "No such element").

Depois:

```bash
npm install
npm run tauri dev      # desenvolvimento com hot reload
npm run tauri build    # gera o instalador da sua plataforma
```

Os artefatos saem em `src-tauri/target/release/bundle/`:

- Linux: `.deb`, `.rpm` e `.AppImage`
- Windows: `.msi` e `.exe` (NSIS)

> O build de Windows precisa ser feito no Windows (ou via CI). O Tauri não faz cross-compile de WebView2.

## Atalhos

| Tecla | Ação |
| --- | --- |
| `Espaço` | Tocar / pausar |
| `Shift` + `→` | Próxima |
| `Shift` + `←` | Anterior |

## Arquitetura

```
src/
├── providers/          # uma pasta por fonte de música
│   ├── types.ts        # interface MusicProvider (contrato comum)
│   ├── audius.ts
│   ├── archive.ts
│   ├── radio.ts
│   └── index.ts        # busca agregada em paralelo
├── store/player.ts     # fila, shuffle, repeat, volume, favoritas (zustand)
├── lib/audio.ts        # elemento <audio> único
├── components/         # Sidebar, TrackList, CardGrid, PlayerBar...
└── App.tsx             # navegação e orquestração
src-tauri/              # casca nativa (Rust)
```

A regra de ouro: **a UI só conhece `Track` e `Album`**. Nenhum componente importa uma API
diretamente. Para adicionar uma fonte nova, crie um arquivo em `src/providers/` que
implemente `MusicProvider` e registre em `providers/index.ts`.

```ts
export interface MusicProvider {
  id: Source;
  label: string;
  search?(query: string): Promise<Track[]>;
  trending?(): Promise<Track[]>;
  searchAlbums?(query: string): Promise<Album[]>;
  albumTracks?(albumId: string): Promise<Track[]>;
}
```

## Sobre "todas as músicas, de graça, sem anúncio"

Não existe API legal que entregue o catálogo das grandes gravadoras de graça. Este app usa
catálogos abertos e licenciados. Para cobrir músicas que você já possui, o próximo passo
natural é adicionar um provider local (pasta do computador) ou um servidor
[Navidrome](https://www.navidrome.org/) via API Subsonic — o contrato de provider já
permite isso sem mexer na UI.

## Próximos passos sugeridos

- Provider de biblioteca local (arrastar pasta → escanear MP3/FLAC)
- Provider Subsonic/Navidrome
- Playlists próprias persistidas em SQLite
- Cache offline das faixas favoritas
- Equalizador e crossfade
