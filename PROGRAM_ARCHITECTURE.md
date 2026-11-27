# OmegaCompress (v0.6.0) — Arquitetura Atual e Guia Técnico

> **Nota para IAs e Desenvolvedores (Leitura Rápida):**
> - Este arquivo descreve **exatamente como o OmegaCompress v0.6.0 funciona hoje**, refletindo o estado real do código-fonte após as evoluções das versões `0.1.0 → 0.6.0`.
> - O arquivo original [`ARCHITECTURE.md`](ARCHITECTURE.md) permanece na raiz como referência histórica da especificação inicial (`v0.1.0`). Quando houver divergência (por exemplo: suporte a H.265/HEVC, PNG/JPEG, AVIF Lossless, GIF animado → AVIF animado, CRF adaptativo por resolução no Padrão, 2-pass VBR automático, edição individual por arquivo, sliders com zonas coloridas e alerta `0%`, contêineres `.mp4`/`.mkv`/`.webm`, redução de FPS, `.tar.zst`/`.zst` direto, edição de metadados, Log de Erros, controle de threads e tema cinza claro), **este documento prevalece**.
> - **Regra de Fluxo com o Backlog (`docs/backlog_melhorias.md`):** Ideias e ajustes futuros pedidos pelo usuário são apenas anotados em `docs/backlog_melhorias.md`. **Não implemente itens do backlog sem ordem explícita** para aplicá-los.

---

## 1. Visão Geral do Sistema

O **OmegaCompress** é um aplicativo desktop **100% local e offline** para Windows (com base multiplataforma em Tauri v2) dividido em **Frontend React/TypeScript** e **Backend Rust** orquestrando binários externos (*sidecars*):

- **Stack:**
  - **Backend / Core:** Rust + **Tauri v2** (`tokio`, `serde`, `thiserror`, `tempfile`, `trash`).
  - **Frontend / UI:** **React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Lucide Icons**.
  - **Binários Sidecars (`src-tauri/binaries/*` e `src-tauri/target/release/`):**
    - `ffmpeg` + `ffprobe` (compilação GPL completa com `libsvtav1`, `libx265`, `libvpx-vp9`, `libopus`, `libmp3lame` e encoders GPU `*_qsv`, `*_nvenc`, `*_amf`).
    - `avifenc` (`libavif`) e `cwebp` (`libwebp` *no-wic* para preservar EXIF/XMP).
    - `7z.exe` + `7z.dll` (`mcmilk/7-Zip-zstd`, para `.zst`/`.tar.zst`, `.7z` com Zstd ou LZMA2, `.zip` Deflate e extração/navegação de pacotes).

---

## 2. Mapa de Diretórios e Arquivos

```text
OmegaCom/
├── package.json / package-lock.json   # Versão 0.6.0, scripts Vite/Tauri
├── index.html                         # Ponto de entrada HTML
├── PROGRAM_ARCHITECTURE.md            # Este guia técnico atualizado (v0.6.0)
├── ARCHITECTURE.md                    # Especificação original (v0.1.0)
├── THIRD_PARTY_LICENSES.md            # Licenças GPL/LGPL/BSD dos sidecars
├── OmegaCompress_0.6.0_x64-setup.exe  # Instalador NSIS gerado
├── OmegaCompress_Portatil.tar.zst     # Pacote portátil compactado (.tar.zst)
├── OmegaCompress_Portatil.zstd        # Pacote portátil (.zstd)
├── OmegaCompress_Portatil/            # Distribuição portátil (Programa/ + Codigo_Fonte/ + docs/)
├── docs/
│   ├── backlog_melhorias.md           # Backlog e histórico de melhorias — aplicar só sob comando
│   ├── calibracao.md                  # Notas de calibração de qualidade/velocidade
│   └── sidecars.md                    # Versões e fontes dos binários auxiliares
├── scripts/
│   ├── fetch-sidecars.ps1             # Download dos sidecars no Windows
│   └── fetch-sidecars.sh              # Download dos sidecars em Linux/macOS
├── src/                               # Frontend React + TypeScript
│   ├── main.tsx                       # Decide entre App principal e ArchiveViewerWindow (?viewer=1)
│   ├── index.css                      # Tema Tailwind v4 + .range-zone-slider (trilha com gradiente direto)
│   ├── types.ts                       # Contratos TypeScript espelhados com structs Rust
│   ├── api.ts                         # Wrappers invoke/listen Tauri + resolveEffectivePackFormat
│   ├── App.tsx                        # Estado global, estimativa por escopo, aviso dispensável no cabeçalho
│   ├── i18n/index.tsx                 # Traduções PT-BR e EN
│   ├── utils/
│   │   ├── eta.ts                     # Cálculo de velocidade/ETA do lote
│   │   ├── format.ts                  # Formatação de bytes, porcentagens e nomes
│   │   └── threads.ts                 # Cálculo de threads (padrão por PC + zonas vermelhas)
│   └── components/
│       ├── EntryTab.tsx               # Aba 1: Seleção, ordenação (padrão/nome/tipo/tamanho), ícone combinado de mídias, tooltip documentos/sistema, barra sticky
│       ├── MediaTab.tsx               # Aba 2: Imagem/Vídeo/Áudio, zonas verdes/vermelhas nos sliders, alerta 0%, botão Editar por arquivo, dica H.265 GPU dispensável
│       ├── PerFileMediaEditorModal.tsx # Modal de edição individual por arquivo (Global / Personalizar / Manter original) no Modo Avançado
│       ├── ZoneRangeSlider.tsx        # Componente reutilizável de slider com zonas ideais/alerta e marcador clicável
│       ├── OutputTab.tsx              # Aba 3: Estratégia (separado/pacote), destino, `.zip` no Padrão, sliders unificados com gradiente na trilha
│       ├── StatusTab.tsx              # Aba 4: Progresso em tempo real, resultados, copiar erro e modal de Log
│       ├── SettingsTab.tsx            # Aba 5: Idioma, tema, pasta padrão, aviso lossy e ErrorLogPanel
│       ├── AboutTab.tsx               # Aba 6: Versão 0.6.0, encoders GPU detectados, esqueleto de feedback, licenças
│       ├── ArchiveViewerWindow.tsx    # Janela independente para abrir/extrair arquivos compactados
│       ├── ArchiveBrowser.tsx         # Navegador interno de arquivos e pacotes (extração e preview)
│       ├── ErrorLogPanel.tsx          # Visualizador compartilhado do omegacompress_errors.log
│       ├── EstimationBar.tsx          # Barra de estimativa prévia total e detalhamento por arquivo
│       ├── HoverTooltip.tsx           # Tooltip padrão (delayMs = 900ms, whitespace-pre-line, normal-case)
│       ├── LossyWarningModal.tsx      # Aviso inicial de otimização lossy com preservação de metadados
│       └── ModeSwitch.tsx             # Alternância Modo Padrão vs Modo Avançado
└── src-tauri/src/                     # Backend Rust (Tauri v2)
    ├── main.rs                        # Entry point Windows (`windows_subsystem = "windows"`)
    ├── lib.rs                         # Setup, janela única TCP, file association CLI, taskbar, comandos FS/janela
    ├── error_log.rs                   # Log persistente em disco (%LOCALAPPDATA%/com.omegacompress.app/omegacompress_errors.log)
    ├── media/
    │   ├── mod.rs                     # Resolução de sidecars (ffmpeg/ffprobe/avifenc/cwebp), exports e CREATE_NO_WINDOW
    │   ├── probe.rs                   # Execução do ffprobe JSON, classificação (Image/Video/Audio/Other), escala e contêiner
    │   ├── gpu.rs                     # Detecção real de encoders AV1/HEVC (NVENC, QSV, AMF) com teste de 1 frame
    │   ├── estimate.rs                # Estimativa matemática de tamanho final antes de rodar
    │   ├── encoder.rs                 # Construtores exatos de argumentos FFmpeg/avifenc/cwebp + metadados
    │   └── anti_inflation.rs          # Execução assíncrona, trava anti-inflação, fallback 10-bit→8-bit→CPU e cancelamento
    └── archive/
        ├── mod.rs                     # Erros tipados (`ArchiveError`) e localização de `7z.exe`
        ├── pack.rs                    # Empacotamento `.zst`/`.tar.zst`, `.7z` (Zstd/LZMA2), `.zip` + senha via stdin + threads `-mmt`
        ├── destination.rs             # Modos `another_folder`, `rename_omega`, `replace_originals` (Lixeira/Recycle Bin)
        └── browser.rs                 # Listagem (`-slt`), preview temporário e extração seletiva/total
```

---

## 3. Como o Programa Funciona (Fluxo Ponta a Ponta)

### Etapa 1 — Entrada e Pré-Voo (`EntryTab.tsx` → `probe.rs`)
1. O usuário arrasta ou seleciona arquivos/pastas em `EntryTab.tsx` (ou abre o app via CLI / associação de arquivos do Windows).
2. `collect_input_files` expande pastas preservando caminhos relativos e devolve a lista ao frontend.
3. Cada arquivo passa por `probe_file` (`ffprobe -v quiet -print_format json -show_format -show_streams -show_chapters`), extraindo também a taxa de quadros (`fps`) dos streams de vídeo (ignorando timebases sintéticos VFR `> 240 fps`).
4. `classify` separa em `Image`, `Video`, `Audio` ou `Other` (`Documentos e arquivos de sistema`), protegendo `.txt` e textos simples que o demuxer `tty`/`ansi` do `ffprobe` reporta como pseudo-vídeo para mantê-los sempre em `Other`.
5. `EntryTab.tsx` permite:
   - Ordenar por **Padrão** (ordem de entrada), **Nome**, **Tipo** ou **Tamanho**, em ordem crescente/decrescente.
   - Marcar/desmarcar quais mídias serão otimizadas (`included`) — documentos (`Other`) nunca passam por conversão lossy; são comprimidos apenas no empacotamento (aba Saída).
   - Selecionar linhas para remoção, exibindo uma **barra contextual fixa (`sticky top-2`)** no topo ao selecionar itens.

### Etapa 2 — Configuração de Mídia e Estimativa (`MediaTab.tsx` → `estimate.rs`)
1. **Detecção de GPU (`gpu.rs`):** Na inicialização, `detect_gpu` testa 1 quadro preto em encoders AV1/HEVC compilados (`av1_nvenc`, `av1_qsv`, `av1_amf`, `hevc_nvenc`, `hevc_qsv`, `hevc_amf`). Só entra na UI o que retornar código `0`. No macOS usa sempre CPU.
2. **Direção padronizada e fluidez:** Todos os seletores (`Baixa` / `Média` / `Alta`) e sliders colocam **maior qualidade sempre à direita**; painéis recolhíveis animam em `150 ms`; o indicador `"Atualizando estimativa..."` aparece somente na categoria modificada e em espaço reservado sem saltos verticais.
3. **Opções por Mídia (`MediaConfig` + `file_overrides`):**
   - **Imagem.** Os dois modos oferecem AVIF, WebP, JPEG e PNG. Em AVIF, o slider de qualidade em 100 aciona o modo sem perdas. Para converter GIF ou WebP animado em AVIF, o backend compõe os quadros RGBA antes de enviar a sequência ao `avifenc` com a duração de cada quadro. Em WebP animado, o `cwebp` codifica os quadros e o backend reconstrói o contêiner com as dimensões e a política de metadados escolhidas. O app preserva AVIF e HEIC por padrão. Quando a reconversão de um AVIF animado é habilitada, WebP, AVIF e PNG animado mantêm a animação. JPEG mantém o original por não representar sequências.
   - **Vídeo:** Codecs `AV1`, `H.265 / HEVC` e `VP9`. Toggle explícito **GPU vs CPU** (com fallback automático em runtime e dica dispensável de H.265 GPU).
     - Modo Padrão: níveis `Baixa` / `Média` / `Alta` combinados com ajuste adaptativo por resolução de saída (`+3` em 4K, `+2` em 1440p, `0` em 1080p, `-2` em 720p/900p, `-4` em `<= 540p`); redução leve de ruído (`hqdn3d=1.5:1.5:3:3`) ativa por padrão.
     - Modo Avançado: controle por **Qualidade Constante (CRF/CQ com zona ideal verde)** ou **Taxa Média (VBR)** em **2-pass automático** (CPU: Pass 1 para análise + Pass 2 final; NVENC: `-multipass fullres`) com slider `step=50`, edição numérica ao clicar e alerta vermelho quando o ganho estimado cai para `0%`; slider de preset/velocidade (`5–9` ou `2–4` em VP9); **Escala de Resolução** (`Original`, `MaxClass` ou `StepDown`); redução opcional de **Taxa de Quadros (FPS)** (`Manter original (Padrão)` + reduções abaixo da origem); checkbox de `hqdn3d`; e seletor suspenso de **Contêiner de saída** (`Original` / `.mp4` com aviso / `.mkv` / `.webm` habilitado para `AV1` ou `VP9` + `Opus`).
   - **Áudio:** `Opus` (`libopus`: `64k` / `96k` / `128k` em estéreo no Padrão; slider `32–192 kbps` no Avançado com zona verde em `96k (Ideal)`) ou `MP3` (`libmp3lame`: `96k` / `128k` / `192k` no Padrão; `32–320 kbps` no Avançado). Preserva capas embutidas (`attached_pic` / FLAC `METADATA_BLOCK_PICTURE` no Opus).
   - **Edição Individual (`PerFileMediaEditorModal.tsx`):** Botão **"Editar por arquivo"** no Modo Avançado para definir overrides independentes em `file_overrides` por arquivo de Vídeo, Imagem ou Áudio (Global / Personalizar / Manter original).
   - **Metadados:**
     - **Excluir metadados** disponível em **ambos os modos** (Padrão e Avançado) para Imagem, Vídeo e Áudio, com opção adicional em `MediaTab.tsx` para bloquear o lote (`verify_output_metadata`) caso a remoção solicitada falhe ou tags não permitidas sejam detectadas pelo FFprobe.
     - **Editar metadados** disponível no **Modo Avançado** ao lado de "Excluir metadados", gravando `-metadata title/artist/album/date/comment` via FFmpeg (em imagens funciona quando saída é JPEG/PNG).
4. **Estimativa ao vivo:** `estimate_batch` estima tamanhos mínimos/máximos por item (respeitando `file_overrides`), exibidos por categoria nos cartões (com badge vermelho `0% · sem ganho` se não houver redução) e no totalizador inferior (`EstimationBar.tsx`).

### Etapa 3 — Execução Multimídia e Trava Anti-Inflação (`anti_inflation.rs` & `encoder.rs`)
Ao clicar em **Iniciar** (`App.tsx` → `executeUnifiedPipeline`):
1. `optimize_media_batch` processa **Imagens e Áudios em paralelo** (até `cpus / 2`) e **Vídeos em sequência** (1 por vez para estabilidade).
2. **Regras de vídeo (`encoder.rs`):**
   - Cadeia única `-vf`: `[bwdif (só se entrelaçado)] → [scale] → [fps (se max_fps < origem)] → [hqdn3d]`. Se largura ou altura original for ímpar e não houver outro `scale`, injeta `scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos`.
   - Contêiner de saída (`resolve_video_output_container`): mantém `.mp4` para `.mp4/.mov/.m4v` (a menos que haja legendas bitmap/anexos, que mudam para `.mkv`), ou respeita o override do Modo Avançado (`Mp4`, `Mkv` com `-c:s copy`, ou `Webm` com `libopus` + `webvtt`).
   - **Fallback automático em Vídeo GPU:** tenta `10-bit (p010le)` (se fonte 10-bit) → se falhar, tenta `8-bit (nv12)` na GPU → se ainda falhar, registra `[WARN]` no log de erros e executa fallback automático para o encoder de CPU correspondente (`HevcCpu` / `Av1Cpu`).
3. **Trava Anti-Inflação (`evaluate_anti_inflation`):**
   - Verifica código de saída `0`, arquivo temporário `> 0 bytes` e variação de duração (`<= 1.0s` para A/V).
   - **Aceita apenas se `final_bytes < original_bytes`.** Caso contrário, apaga o temporário e marca `kept_original` (mantendo o arquivo original intacto).
   - Em qualquer erro real de execução, grava os detalhes completos em `error_log.rs` e retorna um resumo curto das últimas linhas do `stderr`.

### Etapa 4 — Saída, Empacotamento e Destino (`OutputTab.tsx` → `pack.rs` & `destination.rs`)
1. **Estratégia (`wantPack`):**
   - **Manter arquivos separados:** salva apenas as mídias otimizadas/copiadas na pasta de destino.
   - **Empacotar tudo em um único arquivo:**
     - **Modo Padrão:** usa `.zst` (1 arquivo) ou `.tar.zst` (vários) em Zstd nível `7`; se senha for ativada, troca automaticamente para `.7z (Zstd + AES-256)`. Possui também a checkbox **Compatibilidade universal (.zip)** (com alerta claro de que `.zip` demora mais e compacta menos).
     - **Modo Avançado:** permite escolher contêiner (`.zst`/`.tar.zst`, `.7z`, `.zip`), algoritmo (`Zstd` nível `1–19` ou `LZMA2` nível `1–9`), **Threads de compressão** (`1` até `total - 1`, com preset automático por PC em `threads.ts` e destaque em vermelho nas zonas muito baixas/altas) e senha AES-256 (passada via **stdin** ao `7z.exe`, nunca exposta em argumentos CLI).
2. **Destinos (`destination.rs`):**
   - `another_folder`: recria estrutura relativa de subpastas na pasta escolhida.
   - `rename_omega`: salva ao lado dos originais com sufixo `_omega`.
   - `replace_originals`: exige confirmação explícita no app, registra `SourceStamp` via `snapshot_batch_sources`, publica/verifica o pacote (`7z t`) ou arquivo final (com backup em `.omega-recovery-*` para mesmo nome) antes de mover os originais para a **Lixeira** (`trash`). Se a Lixeira não estiver disponível na unidade (ex.: pendrives/rede), oferece modal interativo perguntando se deseja manter os originais ou chamar `permanently_delete_recoverable_originals`.

### Etapa 5 — Navegador de Pacotes, Log de Erros e Janela Única
- **Visualizador de Pacotes (`ArchiveViewerWindow.tsx` / `ArchiveBrowser.tsx` / `browser.rs`):** pode ser aberto pelo botão no cabeçalho ou abrindo diretamente um arquivo `.7z`, `.zip`, `.zst`, `.tar.zst`, `.rar`, `.tar` no Windows. Lista conteúdos via `7z l -slt -ba -p...`, extrai tudo ou itens selecionados e cria previews temporários limpos ao fechar.
- **Instância Única (`lib.rs`):** listener TCP em `127.0.0.1:47831` encaminha novos arquivos abertos por linha de comando para a instância principal já aberta.
- **Log de Erros Persistente (`error_log.rs` / `ErrorLogPanel.tsx`):** arquivo `%LOCALAPPDATA%\com.omegacompress.app\omegacompress_errors.log` (rotação em `2 MiB`). Pode ser visualizado, copiado, aberto no Explorer ou limpo em **Configurações > Log de Erros** ou direto pela aba **Status / Resultado**.
- **Tema Claro/Escuro (`src/index.css`):** tema escuro em tons `zinc` (`#1e2026`/`#272a32`) e tema claro calibrado em **cinza bem claro** (`--color-paper: #eceff4`, `--color-slate-50: #e2e6ee`, sem branco puro `#ffffff` ofuscante).

---

## 4. Comandos Tauri (IPC) e Eventos

### Comandos (`invoke` em `src/api.ts` ↔ `tauri::generate_handler!` em `src-tauri/src/lib.rs`)
| Módulo | Comandos |
| :--- | :--- |
| Sistema / Janela (`lib.rs`) | `collect_input_files`, `open_folder_in_explorer`, `open_external_url`, `open_archive_viewer_window`, `take_pending_viewer_target`, `take_startup_cli_paths`, `get_system_threads`, `open_main_window`, `reveal_window`, `list_fs_directory`, `get_default_browse_dir`, `open_file_with_os`, `send_paths_to_compressor` |
| Mídia (`media/*`) | `probe_file`, `cancel_file_probe`, `verify_output_metadata`, `detect_gpu`, `estimate_batch`, `optimize_media_batch`, `cancel_media_batch`, `cleanup_media_temps` |
| Pacotes (`archive/*`) | `finalize_batch_output`, `permanently_delete_recoverable_originals`, `snapshot_batch_sources`, `preview_archive_name`, `inspect_archive`, `extract_archive`, `preview_archive_entry`, `cleanup_preview_temp` |
| Diagnóstico (`error_log.rs`) | `get_error_log`, `clear_error_log`, `open_error_log_folder`, `append_frontend_error_log` |

### Eventos (`emit` Backend → `listen` Frontend)
- `media-progress` (`{ path, percent, out_time_us }`)
- `archive-progress` (`{ percent }`)
- `main-add-paths` (`string[]`)
- `viewer-open-archive` (`{ archive_path, password }`)

---

## 5. Build, Testes e Empacotamento (Windows PowerShell)

*Atenção no PowerShell 5.1:* usar `; if ($?) { ... }` em vez de `&&`.

1. **Verificação rápida (TypeScript + Vite + Testes Rust):**
   ```powershell
   npm run build
   cargo test --manifest-path src-tauri/Cargo.toml --offline
   ```
   *(Atualmente: 69 testes unitários e de integração E2E reais com os sidecars).*

2. **Compilar executável Release e Instalador NSIS:**
   ```powershell
   .\node_modules\.bin\tauri.cmd build --bundles nsis --no-sign -- --offline
   ```
   Saídas principais:
   - `src-tauri\target\release\omegacompress.exe`
   - `src-tauri\target\release\bundle\nsis\OmegaCompress_0.6.0_x64-setup.exe`

3. **Atualizar versão portátil e gerar `.tar.zst` / `.zstd`:**
   - Copiar `src-tauri\target\release\omegacompress.exe` para `.\OmegaCompress_Portatil\Programa\OmegaCompress.exe`.
   - Sincronizar `src/`, `src-tauri/src/`, `package*.json`, `Cargo.toml`, `Cargo.lock` e `tauri.conf.json` em `.\OmegaCompress_Portatil\` e `.\OmegaCompress_Portatil\Codigo_Fonte\`.
   - Empacotar com `.\src-tauri\target\release\7z.exe` (`-ttar` seguido de `-tzstd -mx=7`) para `OmegaCompress_Portatil.tar.zst` e `OmegaCompress_Portatil.zstd` e validar ambos com `7z.exe t`.
