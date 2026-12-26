# Sonora

Player de música para desktop (Windows e Linux) feito com **Tauri 2 + React + TypeScript**.

Feito para rodar o **Spotify Premium** com a **API oficial** ([developer.spotify.com](https://developer.spotify.com)),
sem anúncios extras e sem baixar arquivos: busca no catálogo completo, top do mês, músicas
curtidas, playlists e controles de reprodução.

## Spotify Premium (obrigatório)

O Sonora fala com a **API oficial do Spotify** para catálogo, biblioteca e controles.
Para o áudio, há dois modos:

- **Tocar dentro do Sonora (experimental)** — o player embutido usa o
  [librespot](https://github.com/librespot-org/librespot) e registra o Sonora como um
  dispositivo **Spotify Connect** chamado `Sonora`. O som toca no próprio app (320 kbps,
  PipeWire/PulseAudio), sem precisar do app do Spotify aberto, como no Spotifast.
  Ao ativar nas Configurações (ou no botão **Tocar no Sonora** da aba Spotify), o navegador
  pede uma autorização separada de streaming (`streaming`, identidade do cliente desktop do
  Spotify), guardada só no `localStorage` do app.
  **Aviso:** librespot usa o protocolo não oficial do Spotify — há risco de bloqueio da
  conta, então use por sua conta e risco. Exige Premium.
- **Spotify Connect externo** — o áudio toca no Spotify que estiver aberto (player web no
  navegador ou app desktop) e o Sonora manda nele. Isso contorna o fato de o WebKitGTK
  (Tauri no Linux) não ter DRM Widevine para rodar o Web Playback SDK dentro da janela.

Para ativar a API oficial:

1. Crie um app em <https://developer.spotify.com/dashboard> (nome livre).
2. Em **Redirect URI**, adicione exatamente `http://127.0.0.1:8888/callback`.
3. Marque **Web API** e salve.
4. No Sonora, cole o **Client ID** e clique em **Conectar com Spotify**.
5. Para tocar sem abrir o Spotify, ative **Tocar dentro do Sonora** nas Configurações; senão
   mantenha o Spotify aberto em algum dispositivo (aba do player web já serve).

Escopos usados: `user-read-playback-state`, `user-modify-playback-state`,
`user-read-currently-playing`, `user-read-private`, `user-library-read`, `user-library-modify`,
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
>
> O workflow **Build** (`.github/workflows/build.yml`) gera os instaladores de Linux, Windows e
> macOS a cada PR e a cada push no `main`. Baixe-os na aba **Actions**, no resultado da execução,
> em **Artifacts**.

## Atalhos

| Tecla | Ação |
| --- | --- |
| `Espaço` | Tocar / pausar |
| `Ctrl` + `→` | Próxima |
| `Ctrl` + `←` | Anterior |
| `→` / `←` | Avançar / voltar 5 s |
| `Shift` + `→` / `←` | Avançar / voltar 10 s |
| `Ctrl` + `↑` / `↓` | Volume |
| `B` | Curtir / descurtir |
| `S` / `R` | Aleatório / repetir |
| `Ctrl` + `K` | Focar a busca |
| `+` / `-` | Volume |
| `M` | Silenciar |
| `L` | Letras (painel lateral) |
| `F` | Letras em tela cheia (capa grande + letra sincronizada) |
| `Q` | Fila (painel lateral) |
| `Esc` | Fechar painéis / tela de reprodução |
| `?` | Abrir configurações |

## Controle pelo terminal

Com o Sonora aberto, outro comando controla ele (não abre uma segunda janela):

```bash
sonora play-pause     # também: play, pause, next, prev
sonora volume 40      # volume-up [N], volume-down [N], mute
sonora like           # curtir / descurtir; também: shuffle, repeat
sonora radio          # rádio da música que está tocando (ou: sonora radio spotify:track:ID)
```

## Configurações e recursos (inspirados no Spotifast)

- **Configurações**: tema claro/escuro/sistema, cor de destaque (presets ou personalizada),
  tingir a interface com a capa da música, listas compactas, dispositivo preferido do
  Spotify Connect, dados locais e lista de atalhos.
- **Letras sincronizadas** via [LRCLIB](https://lrclib.net) em painel lateral, com destaque
  da linha atual e clique para pular para o trecho.
- **Fila** (`/me/player/queue`) em painel lateral, com botão "+" nas faixas para adicionar à
  fila.
- **Seletor de dispositivo** Spotify Connect no player.
- **Reprodução no próprio app** (librespot): dispositivo `Sonora` no Spotify Connect, áudio
  em 320 kbps pelo PipeWire/PulseAudio, escolhido automaticamente quando ativado. Reconecta
  sozinho se o player interno cair e pode ser desligado nas Configurações. Com ele ligado, os
  controles e a leitura de playlists, álbuns e faixas usam a sessão do librespot, que não
  gasta o limite de pedidos do seu app na Web API.
- **Busca** em músicas, álbuns e playlists, com histórico de buscas recentes.
- **Biblioteca**: top por período (4 semanas, 6 meses ou desde sempre), **mais ouvidas no
  Sonora** (contagem local de reproduções), tocadas recentemente, curtidas, playlists,
  **álbuns salvos** e abertura de links do Spotify (`open.spotify.com/...` ou
  `spotify:...`).
- **Busca** com abas de filtro (Tudo, Músicas, Álbuns, Artistas, Playlists).
- **Álbuns, playlists e artistas** com botão **Aleatório**; faixas com botão de **copiar
  link** do Spotify.
- **Tela de reprodução** (clique na capa do player ou no botão de expandir): capa grande,
  progresso, **visualizador de espectro** em tempo real, **timer de sono** (15/30/60 min) e
  **modo imersivo / tela cheia** com controles de transporte.
  O espectro captura o áudio que está tocando neste computador pelo monitor do PipeWire
  (`pw-cat`) ou PulseAudio (`parec`), ou por WASAPI loopback no Windows,
  e calcula as bandas com FFT no Rust — não funciona
  quando o som sai só em outro aparelho (celular, por exemplo).
- **Artistas**: a busca também traz artistas, com página de mais ouvidas e álbuns/singles.
- **Curtir** (coração) salva nas curtidas da sua conta do Spotify.
- **Bandeja**: fechar a janela mantém a música; o menu do ícone controla e encerra o app.
- **Teclas de mídia** e controles do sistema (MPRIS, só Linux).
- Preferências, histórico e favoritas ficam no `localStorage`; não há backend.

## Arquitetura

```
src/
├── providers/          # conexão com o Spotify (Interface MusicProvider)
├── store/              # player.ts (fila/transporte) e settings.ts (preferências)
├── lib/
│   ├── spotify-auth.ts     # OAuth PKCE da Web API (app do usuário)
│   ├── playback-auth.ts    # OAuth PKCE do streaming (librespot)
│   ├── spotify-player.ts   # catálogo, biblioteca e controles Connect
│   ├── native-player.ts    # player interno via comandos Tauri
│   ├── native-session.ts   # leituras pela sessão do player interno
│   ├── lyrics.ts           # letras sincronizadas (LRCLIB)
│   └── accent.ts           # cor de destaque (presets + capa)
├── components/         # Sidebar, TrackList, PlayerBar, NowPlaying, painéis...
└── App.tsx             # navegação e orquestração
src-tauri/
├── src/main.rs         # comandos OAuth, captura de áudio + FFT do espectro
├── src/api.rs          # Web API com limite de pedidos
├── src/catalog.rs      # playlists, álbuns e faixas pela sessão do librespot
└── src/native.rs       # player embutido (librespot + PulseAudio)
```

## Próximos passos sugeridos

- Mini player / janela compacta
- Estatísticas de audição por período
- Histórico de dispositivos e menu de contexto (ir para artista/álbum)
- Playlists próprias persistidas localmente
