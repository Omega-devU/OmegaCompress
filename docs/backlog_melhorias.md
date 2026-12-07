# Backlog de Melhorias — OmegaCompress

> Todos os itens abaixo das versões **0.4.0**, **0.5.0**, **0.6.0** e **0.7.0** foram **aplicados e verificados**. Novos pedidos futuros serão anotados aqui antes de qualquer implementação (regra explícita).

## Teste de UX/UI (23/11/2026) — Aplicados

- [x] **[Alta] Aba Entrada / Rodapé (`EntryTab.tsx` / `App.tsx`) — Totais e estimativas divergentes entre cabeçalho e rodapé:** *(Aplicado em 23/11/2026)*
  - Com os 39 arquivos de `Test\Test File` (34 mídias + 5 documentos; 6 AVIF/HEIC mantidos no original por padrão), o topo de `Entrada` exibiu `Entrada: 254 MB -> Estimado Final: ~105 MB–161 MB (-57.6%)` (um percentual único), enquanto o rodapé fixo exibiu `Entrada: 247 MB · Estimativa final 111 MB – 165 MB (-33.3% a -55.0%)`. Também há diferença visual entre `Mídias — 34` na lista, `28 mídia(s) · 5 documento(s) · 6 ignorado(s)` no rodapé e `Ver por arquivo (33)` no card de estimativa.
  - *Aplicado:* `EntryTab.tsx` agora usa `outputFiles` (`247 MB`), passa apenas `wantPack` para `estimateFinalOutputRange` e exibe a faixa de percentuais idêntica ao rodapé.
- [x] **[Alta] Editor Individual (`PerFileMediaEditorModal.tsx`) — Tecla `Esc` não fecha o modal:** *(Aplicado em 23/11/2026)*
  - Pressionar `Escape` com o modal `Edição Individual por Arquivo` aberto não o fecha; é necessário clicar em `X` ou `Concluir`.
  - *Aplicado:* Adicionado listener global de `Escape` enquanto o modal está aberto e não bloqueado.
- [x] **[Alta] Editor Individual (`PerFileMediaEditorModal.tsx`) — Disparo indevido de `"Ajuste FPS"` e AVIF animado na aba Vídeos:** *(Aplicado em 23/11/2026)*
  - No filtro `Vídeos (13)` com `Separar por Resolução`, `avif-animated-smooth.avif` (`24.3 KB`) é classificado como `VÍDEO · AVIF · 480P / SD` exibindo `~194 KB (0% · sem ganho)` (e `~32.5 KB` / `~40.3 KB` na amostra real) e `⚠️ Ajuste FPS`, mesmo usando `Global` (Modo Adaptativo Ponderado) e grupo de apenas `1` item; `cut_corn_farmland_low_flyover.mov` (`49.1 MB`, `30 fps`, grupo de `1` item) também mostrou `⚠️ Ajuste FPS` no `Global`.
  - *Aplicado:* `"Ajuste FPS"` agora ignora arquivos usando Modo Adaptativo Ponderado global (`!videoBatchHomogeneity.isHomogeneous`) e cálculos acima do original exibem o percentual de aumento (`+X% · sem ganho`).
- [x] **[Média] Acessibilidade / Teclado (`App.tsx`, barra de abas e controles):** *(Aplicado em 23/11/2026)*
  - Ao pressionar `Tab` repetidamente, o foco move para os botões de navegação (ex.: `Mídia`), mas não há anel/indicador visual de foco (`focus-visible`) perceptível.
  - *Aplicado:* Adicionada regra `:focus-visible` com contorno verde esmeralda (`#10b981`) em `src/index.css`.
- [x] **[Média] Aba Entrada (`EntryTab.tsx`) e Visualizador (`ArchiveBrowser.tsx`) — Rolagem dupla:** *(Aplicado em 23/11/2026)*
  - A lista de mídias em `Entrada` e a tabela de arquivos no `Visualizador de Pacotes` possuem scrollbar interna própria dentro de uma página que também possui scrollbar vertical.
  - *Aplicado:* Removidos `max-h-64`/`max-h-56 overflow-y-auto` em `EntryTab.tsx` e `max-h-[calc(100vh-305px)] overflow-y-auto` em `ArchiveBrowser.tsx`.
- [x] **[Média] Aba Entrada e Editor Individual (`EntryTab.tsx` / `PerFileMediaEditorModal.tsx`) — Redundância de selos, dois checkboxes lado a lado e `·` órfão:** *(Aplicado em 23/11/2026)*
  - Cada item na `Entrada` traz o checkbox de remoção em lote (`[ ]`) imediatamente ao lado da pílula `[✓] Original mantido` / `[✓] Comprimir mídia` (também visualmente parecida com checkbox), além de 3 selos seguidos em AVIF/HEIC (`Original mantido`, `Formato já otimizado`, `Global · ignorar`). No Editor Individual, quando metadados quebram de linha (`cut_corn...mov`, `forest-path.avif`), a linha seguinte começa com um ponto médio órfão (`· Taxa média...`, `· ignorado na saída`).
  - *Aplicado:* Adicionado separador vertical entre checkbox de remoção e controle de inclusão em `EntryTab.tsx`, consolidado selo único para formatos já otimizados e removidos os `· ` literais iniciais no layout `flex-wrap` de `PerFileMediaEditorModal.tsx`.
- [x] **[Média] Aba Mídia (`MediaTab.tsx`) — Mudança na contagem `"sem ganho previsto"` e estimativa entre modos:** *(Aplicado em 23/11/2026)*
  - Com o mesmo lote, o Modo Padrão mostrou `4 arquivo(s) sem ganho previsto` e o Avançado `6 arquivo(s) sem ganho previsto`; após abrir o Editor Individual (com amostragem rápida automática em parte do lote), passou a exibir `2 arquivo(s)` e a faixa caiu de `118–175 MB` para `94.1–134 MB` sem indicar quantos itens já usam `amostra real`.
  - *Aplicado:* O resumo da categoria exibe a contagem de itens já medidos por amostra real (`N amostra real`).
- [x] **[Média] Editor Individual (`PerFileMediaEditorModal.tsx`) — Descoberta do duplo clique e fragmentação com `Separar por tipo de arquivo`:** *(Aplicado em 23/11/2026)*
  - Os cartões possuem `onDoubleClick` para abrir o arquivo no computador, mas sem `cursor-pointer` nem dica visual informando esse atalho ao usuário. Como `Separar por tipo de arquivo` vem ativo por padrão, `Separar por Resolução` divide vídeos de mesma resolução em extensões diferentes (`.mp4` vs `.webm`) e exibe `"Editar padrão (1)"` / `"para os 1 arquivo(s)"` para grupos unitários.
  - *Aplicado:* Adicionado `cursor-pointer` nas linhas/cartões de `EntryTab.tsx` e `PerFileMediaEditorModal.tsx` e corrigida a concordância singular/plural (`1 arquivo` / `os N arquivos`).
- [x] **[Baixa] Aba Entrada (`EntryTab.tsx`) e Rodapé — Estado vazio, ordenação e rótulos:** *(Aplicado em 23/11/2026)*
  - Na `Entrada` vazia, o texto `"Arraste e solte..."` fica deslocado à esquerda sob o logo centralizado; `"Limpar Lista"` continua visível com baixo contraste sem itens; o botão do rodapé alterna entre `"Configurar Saída"` (Entrada vazia), `"Escolher Saída e Destino"` (Mídia vazia) e `"Configurar Mídia"` (Entrada cheia); na ordenação `Padrão` da Entrada cheia o botão direito mostra `"↑↓ Mais antigos"` (rótulo de data); e falta o divisor superior do primeiro grupo (`IMAGEM · AVIF`) ao ativar `"Separar por tipo de arquivo"`.
  - *Aplicado:* Drop zone centralizada no estado vazio, `"Limpar Lista"` oculto com `0` itens, botão de direção renomeado para `"Ordem original"`/`"Ordem inversa"`, divisor do primeiro grupo exibido em `idx === 0` e rótulo padronizado no rodapé.
- [x] **[Baixa] Aba Mídia e Status (`MediaTab.tsx` / `StatusTab.tsx`) — Polimento visual e duplicidades:** *(Aplicado em 23/11/2026)*
  - Na aba `Mídia`: `"Escala de Resolução"` e `"FPS"` usam `<select>` nativo (`▼`) enquanto `"Formato"` usa dropdown customizado; apenas o card `Áudio` exibe borda superior âmbar destacada (parecendo alerta/seleção); `"Manter original em formatos já otimizados (AVIF, HEIC)"` aparece repetido no card `Imagem` e nas opções gerais abaixo; e no Modo Avançado aparecem dois botões para a mesma função (`Testar amostra` no rodapé e `Estimativa precisa (amostra)` no card de estimativa). Em `Status / Resultado` concluído, a pílula superior `Concluído (-45.2%)` duplica o resumo principal já visível na própria aba, o subtítulo repete o nome do arquivo sem subpasta e `1.2 MB -> 1.2 MB (-4.7%)` perde clareza no arredondamento.
  - *Aplicado:* Suavizada a borda superior do card Áudio, removido o checkbox duplicado das opções gerais, unificado o rótulo `"Testar amostra"` em `EstimationBar.tsx`, oculta a pílula superior na aba `status`, omitido `relativePath` quando igual ao nome do arquivo e adicionadas 2 casas decimais quando `orig` e `output` teriam o mesmo texto em MB.
- [x] **[Baixa] Configurações e Visualizador (`SettingsTab.tsx` / `ArchiveViewerWindow.tsx`) — Alinhamento e arquivos do sistema:** *(Aplicado em 23/11/2026)*
  - Em `Configurações`, `"Restaurar dicas e avisos"` fica solto à direita sem legenda à esquerda; a descrição da pasta automática varia entre `Saída` (`Mesma pasta do primeiro arquivo (/OmegaCompress_Saida)`) e `Configurações` (`Automática (pasta do primeiro arquivo / OmegaCompress_Saida)`). No `Visualizador de Pacotes e Arquivos`, arquivos ocultos de sistema do Windows (ex.: `desktop.ini`) são listados por padrão.
  - *Aplicado:* Card estruturado para `"Dicas e avisos da interface"` em `SettingsTab.tsx`, texto de destino unificado em `OutputTab.tsx` e filtro para ocultar `desktop.ini` / `thumbs.db` em `list_fs_directory_sync` (`src-tauri/src/lib.rs`).

## Notas / Pendentes recentes
- [x] **[Baixa] Mídia / Editor Individual (`MediaTab.tsx`, `PerFileMediaEditorModal.tsx`) — Sobreposição de `"Equilibrado"` sobre `"Mais lento"` no slider `Velocidade`:** *(Aplicado em 07/12/2026 · `GEMINI-0069`)*
  - Quando `presetDefault` fica próximo da extremidade esquerda (ex.: SVT-AV1 `5 · Equilibrado` na faixa `4..9`, em `20%` da largura), o rótulo centralizado `"Equilibrado"` (`data-testid="global-video-preset-balanced-label"`) invade o texto `"Mais lento"` em `left-0`.
  - Corrigir evitando colisão com os rótulos das extremidades (ex.: ocultar/deslocar ou alinhar dinamicamente quando próximo de `< 25%` ou `> 75%`).
  - *Aplicado:* movido o tracinho indicador para a trilha do slider e transformado `Equilibrado` em botão clicável dentro de fila flex `justify-between` (`Mais lento | Equilibrado | Mais rápido`) tanto em `MediaTab.tsx` quanto em `PerFileMediaEditorModal.tsx`, seguindo o padrão de `ZoneRangeSlider.tsx`; validado em varredura geométrica de 62 telas (`0` sobreposições nas 4 escalas).
- [x] **[Média] Hardware / Aba Sobre (`gpu.rs`, `encoder.rs`, `AboutTab.tsx`) — Exibir H.264 por GPU no Sobre e avaliar VP9 por hardware (`vp9_qsv`):** *(Aplicado em 06/12/2026 · `GEMINI-0068`)*
  - `gpu.rs` já detecta `h264_nvenc`/`h264_qsv`/`h264_amf` e `encoder.rs` já os utiliza, mas `AboutTab.tsx` exibe apenas cards de `AV1` e `H.265 / HEVC`.
  - O `ffmpeg` embutido também possui `vp9_qsv` (Intel Quick Sync) e `vp9_vaapi`, hoje não testados nem usados (`encoder.rs` usa apenas `libvpx-vp9` por CPU). Avaliar suporte a `vp9_qsv` (e exibição de `VP9` e `H.264` por GPU em `AboutTab.tsx`).
  - *Aplicado:* adicionado suporte completo a `vp9_qsv` e `vp9_vaapi` no backend (`gpu.rs`, `estimate.rs`, `encoder.rs`, `anti_inflation.rs`) e no frontend (`api.ts`, `utils/media.ts`, `MediaTab.tsx`, `PerFileMediaEditorModal.tsx`), mais exibição dos cartões **H.264 / AVC por GPU** e **VP9 por GPU** em `AboutTab.tsx` (testado em hardware Intel real com `TextInMotion-VideoSample-720p.mp4` -> `.webm` em 12,6s).
- [x] **[Baixa] Varredura completa de submenus e seletores segmentados sem animação (`OutputTab.tsx`, `PerFileOutputEditorModal.tsx`, `MediaTab.tsx`, `PerFileMediaEditorModal.tsx`, `src/**`):** *(Aplicado em 05/12/2026 · `GEMINI-0061`)*
  - Aplicar indicador deslizante (`useSlidingIndicator`) e/ou transição suave de abertura nos submenus e seletores segmentados que ainda trocam/abrem de forma seca, incluindo os apontados nas capturas:
    - `PerFileOutputEditorModal.tsx`: seletor segmentado `Pacote padrão | Solto | Pacote próprio | Remover` e abertura de subpainéis/`+ Novo bloco`.
    - `OutputTab.tsx`: seletor `Organização do pacote` (`Padrão | Personalizado`) e expansão de `Dividir pacotes em volumes`.
  - Fazer varredura completa por outros seletores segmentados, submenus e painéis condicionais em todas as abas e modais.
  - *Aplicado:* criado `SlidingPillTrack` (`src/components/SlidingPillTrack.tsx`) + `.segmented-indicator` (`src/index.css`, com suporte a `offsetParent` para `HoverTooltip`/`grid`/modais e `prefers-reduced-motion: reduce`), aplicado em todos os seletores segmentados de `OutputTab.tsx` (`Organização do pacote`), `PerFileOutputEditorModal.tsx` (`Empacotar | Sem empacotar | Remover`, `Arquivo por arquivo | Por tipo | Por extensão`, ações em lote, `Global | Personalizar` por bloco/arquivo e `Pacote padrão | Solto | Pacote próprio | Remover`), `PerFileMediaEditorModal.tsx` (`Global | Personalizar | Manter original` por grupo/arquivo e `CRF | VBR`), `MediaTab.tsx` (`CRF | VBR` e `originalAction`), `QualityPresets.tsx` e `SettingsTab.tsx` (Idioma, Aparência e Tamanho da Interface), além de suavizar `Dividir pacotes em volumes` com `<CollapsibleSection>` e painéis condicionais com `.panel-reveal`.
- [x] **[Baixa] Auditoria geral de animações e micro-transições (`src/**`, `src/index.css`) — Varredura completa na interface:** *(Aplicado em 05/12/2026 · `GEMINI-0060`)*
  - Revisar todas as telas, modais, painéis expansíveis, menus/dropdowns, badges, alertas, trocas de aba/modo e listas do app para identificar animações estranhas, inconsistentes ou abruptas, além de pontos onde a transição ainda acontece de forma seca (sem animação), padronizando duração, curva e suporte a `prefers-reduced-motion`.
  - *Aplicado:* adicionadas `.tooltip-enter` (`140ms`) em `HoverTooltip.tsx`, `.panel-reveal` (`200ms`) nos controles expandidos de `PerFileMediaEditorModal.tsx`, painéis condicionais de destino em `OutputTab.tsx` e banners globais em `App.tsx`, além de suavizar `CollapsibleSection.tsx` para `220ms cubic-bezier(0.22, 1, 0.36, 1)` com respeito a `prefers-reduced-motion: reduce`.
- [x] **[Baixa] Transições entre abas do mesmo grupo (`src/index.css`) — Trocar slide sobreposto por Material 3 *Shared Axis* sequencial:** *(Aplicado em 05/12/2026 · `GEMINI-0060`)*
  - Substituir a sobreposição lateral atual (`±18px` simultâneo com fade) dentro do grupo de fluxo (`Entrada ↔ Mídia ↔ Saída ↔ Status`) pela transição sequencial testada na demo (`M3 Sequencial`): saída rápida (`~95ms`, `opacity: 1 → 0`, `translateX(∓24px)`, `cubic-bezier(0.4, 0, 1, 1)`) seguida da entrada da nova aba (`~200ms`, `delay: 90ms`, `opacity: 0 → 1`, `translateX(±24px → 0)`, `cubic-bezier(0.22, 1, 0.36, 1)`), eliminando o efeito fantasma de dupla exposição e mantendo inalterada a transição entre grupos (`Fluxo ↔ Configurações/Sobre`).
  - *Aplicado:* atualizado `html[data-tab-vt="slide"]` e keyframes `vt-slide-out-*` / `vt-slide-in-*` em `src/index.css` com os parâmetros exatos do `M3 Sequencial`, mantendo intacta a transição `group`.
- [x] **[Média] Vídeo / SVT-AV1 (`encoder.rs`, `estimate.rs`, `anti_inflation.rs`) — Preset adaptativo por resolução (`<= 720p` em `5`, `>= 1080p` em `6`) e ajuste `tune=0` / `variance-boost`:** *(Aplicado em 04/12/2026 · `GEMINI-0054`)*
  - Em `SVT-AV1 4.3.0`, vídeos `<= 720p` ainda rodam acima de tempo real no `preset 5` (~`1,24×`) com ganho claro de tamanho e qualidade em cenas de texto/bordas finas, enquanto `1080p`/`4K` ficam bem mais rápidos no `preset 6`. Aplicar `preset 5` automático para resoluções `<= 720p` (quando usando padrão/automático) e `preset 6` para `>= 1080p`, avaliando também `tune=0` (VQ) e `enable-variance-boost=1` para melhorar nitidez/VMAF sem perder velocidade.
  - *Aplicado:* implementado `svt_av1_default_preset_for_output` em `encoder.rs` (`5` para largura/altura máxima `< 1760`, `6` para `>= 1760`) mantendo `-svtav1-params tune=2` em CRF (após teste empírico em `TextInMotion-VideoSample-720p.mp4` mostrar que `tune=0` aumenta o arquivo de `3,43 MB` para `3,97 MB` e `enable-variance-boost=1` infla para `6,43 MB`, enquanto `preset 5 + tune=2` levou `23,9s` com `3,43 MB` e `VMAF 91,56`).
- [x] **[Média] Editor Individual (`PerFileMediaEditorModal.tsx`, `src/utils/media.ts`, `types.ts`, `api.ts`) — Velocidade/preset individual por arquivo:** *(Aplicado em 04/12/2026 · `GEMINI-0054`)*
  - Adicionar botão/menu compacto por vídeo no Editor Individual (e suporte em lote/grupo) para definir a velocidade de codificação (`Global / Auto` ou manual conforme a faixa do codec: `4..9` em SVT-AV1, `5..9` em H.265/H.264/GPU, `2..4` em VP9).
  - *Aplicado:* adicionado slider compacto `Velocidade` logo abaixo de CRF/VBR em `VideoPerFileControls` (`PerFileMediaEditorModal.tsx`) com faixa/rótulos exatos por codec/GPU (`getVideoPresetSpec` em `src/utils/media.ts`), inicialização adaptativa (`5` em `<= 720p` e `6` em `>= 1080p` ao clicar `Personalizar` se global estiver no padrão), e remoção de mapeamentos duplicados de preset no backend (`x265`/`x264`: `slower/slow/medium/fast/faster`; `QSV`: `slower/slow/medium/fast/veryfast`; `AMF`: `high_quality/quality/balanced/speed` `5..8`) além de desbloqueio de `96..99` em AVIF/WebP (`encoder.rs`).
- [x] **[Baixa] Vídeo / Slider de Velocidade (`MediaTab.tsx`, `PerFileMediaEditorModal.tsx`) — Alinhamento do rótulo `"Equilibrado"` no `SVT-AV1` (`4..9`, padrão `6`):** *(Aplicado em 04/12/2026 · `GEMINI-0054`)*
  - Com a faixa do `SVT-AV1` ampliada para `4..9` e padrão `6`, o texto `"Equilibrado"` no rodapé (`flex justify-between`) fica visualmente no meio geométrico do slider (~`6,5`, alinhado com a posição do `7`), enquanto o marcador padrão `6` fica em `40%` da barra. Alinhar o rótulo/marcador visual do ponto `"Equilibrado"` com o valor padrão real de cada codec (`6` em `4..9`, `7` em `5..9`).
  - *Aplicado:* alinhamento proporcional (`calc(8px + (100% - 16px) * ratio)` com `mr-6`) no slider global e no individual, validado com `thumbDeltaPx = 0` via CDP.
- [x] **[Alta] Classificação / FFprobe 9.1 (`probe.rs`, `estimate.rs`, `src/utils/media.ts`) — WebP animado classificado como Vídeo (`webp_anim`):** *(Aplicado em 04/12/2026 · `GEMINI-0054`)*
  - Sim, WebP animado deve ficar na aba **Imagens** (assim como GIF e AVIF animados). No `FFmpeg 9.1`, o `ffprobe` passou a reportar `format_name: "webp_anim"` e `codec_name: "webp_anim"` para WebP animado (antes reportava `webp_pipe`/fallback). Como `is_image_format_name` em `src-tauri/src/media/probe.rs` não reconhece `"webp_anim"` e `enrich_webp_probe_info` preenche `duration_s > 0`, `classify` acaba classificando o arquivo como `Category::Video`.
  - *Aplicado:* incluídos `"webp_anim"`, `"jpegxl_anim"` e `ends_with("_anim")` em `is_image_format_name` (`probe.rs`), atualizados `estimate.rs` (`is_optimizable_image` / `is_optimizable_image_for_options`) e `isAnimatedImageItem` (`src/utils/media.ts`), com testes unitários + validação E2E real convertendo `2.webp` e `animated-webp-3.webp` para `.avif` na aba **Imagens**.
- [x] **Vídeo / SVT-AV1 (`MediaTab.tsx`, `types.ts`, `encoder.rs`, `App.tsx`) — Avaliar preset padrão `6` vs `7`:** *(Aplicado em 04/12/2026 · `GEMINI-0053`)*
  - Após atualizar o `ffmpeg`/`libsvtav1` (e liberar o mínimo `4`), rodar benchmarks comparando os presets `6` e `7` (tempo de codificação vs. ganho de compressão/qualidade); se a diferença de velocidade for pequena, alterar o padrão do SVT-AV1 de `7` para `6`.
  - *Aplicado:* benchmark real com `SVT-AV1 v4.3.0-139-gd0d5c7e01` (`FFmpeg 9.1`) em 5 vídeos reais (`cut_corn_farmland_low_flyover.mov`, `video-20mb-30s.mp4`, `TextInMotion-VideoSample-720p.mp4`, `Cargo test 264.mp4` e `download.mp4`) mediu razão média de tempo `T(6)/T(7) = 1,254×` (`+25,4%` de tempo; `+27,5%` no tempo agregado `309,39s vs 242,59s`) com redução média de tamanho de `-10,44%` (`-5,49%` no total agregado, menor em todos os 5 arquivos); alterado o padrão do `SVT-AV1` CPU de `7` para **`6`** (`SVT_AV1_DEFAULT_PRESET = 6` em `encoder.rs`, `App.tsx` e `MediaTab.tsx`), mantendo `7` como padrão para HEVC, H.264 e GPU.
- [x] **Sidecars / Codecs (`scripts/fetch-sidecars.ps1`, `src-tauri/binaries`, `src-tauri/target/release`) — Atualizar FFmpeg e codecs para versões mais recentes:** *(Aplicado em 04/12/2026 · `GEMINI-0053`)*
  - Atualizar o `ffmpeg`/`ffprobe` empacotado (atualmente `7.0.2` com `libsvtav1 v2.1.2` de 2024) e verificar demais sidecars (`avifenc`, `cwebp`, `7z`) para trazer versões recentes (SVT-AV1 3.x/4.x, x265, x264, libvpx, libopus, etc.), respeitando as regras de sidecars próprios da edição local vs. edição pública (`docs/builds.md`).
  - *Aplicado:* atualizado `scripts/fetch-sidecars.ps1` para **`ffmpeg-9.1-full_build`** (`gyan.dev`, SHA-256 verificado) e sincronizados `src-tauri/binaries/*` + `src-tauri/target/release/{ffmpeg,ffprobe,7z,avifenc,cwebp}.exe` (`SVT-AV1 v4.3.0-139-gd0d5c7e01`, `x265 4.3+107-0aa41217`, `avifenc 1.4.2` / `aom 3.14.1` / `dav1d 1.5.3`, `cwebp 1.6.0` / `libsharpyuv 0.4.2`, `7-Zip-zstd v26.05-v1.5.7-R1`). Edição pública em `github/` preservada sem alteração.
- [x] **Vídeo / SVT-AV1 (`MediaTab.tsx`, `types.ts`, `encoder.rs`, `anti_inflation.rs`, `estimate.rs`, `api.ts`) — Permitir velocidade mínima `4`:** *(Aplicado em 04/12/2026 · `GEMINI-0053`)*
  - Reduzir o limite mínimo do preset/velocidade de CPU do `SVT-AV1` de `5` para `4` (faixa `4..9`), permitindo compressão ainda mais eficiente quando o usuário quiser priorizar tamanho/qualidade.
  - *Aplicado:* faixa `4..9` liberada para `Av1Cpu` (`SVT_AV1_MIN_PRESET = 4`) no backend (`encoder.rs`, `anti_inflation.rs`, `estimate.rs`) e no frontend (`api.ts`, `MediaTab.tsx`, `types.ts`), mantendo fallbacks seguros (`<= 5` -> `slow` / `p7` / `quality`) caso o usuário troque do SVT-AV1 preset `4` para x265/x264/GPU.
- [x] **Editor Individual (`PerFileMediaEditorModal.tsx`, `src/utils/media.ts`) — Exibir codec original do vídeo:** *(Aplicado em 04/12/2026 · `GEMINI-0053`)*
  - Mostrar nos metadados do cartão individual de vídeo qual é o codec original do arquivo (ex.: `H.264`, `H.265/HEVC`, `AV1`, `VP9`, etc.).
  - *Aplicado:* adicionada `formatVideoCodecLabel` em `src/utils/media.ts` e selo de codec original (`[data-testid="per-file-original-video-codec"]`, ex. `H.264`, `H.265 / HEVC`, `AV1`, `VP9`, `VP8`) nos metadados do cartão de vídeo em `PerFileMediaEditorModal.tsx`.
- [x] **Status / Resultado (`StatusTab.tsx`) — Cursor de clique ausente em `Mostrar na pasta`:** *(Aplicado em 04/12/2026 · `GEMINI-0053`)*
  - O botão `Mostrar na pasta` em `src/components/StatusTab.tsx` (linha 746) não possui `cursor-pointer`, mantendo a seta padrão ao passar o mouse em vez do cursor de mão indicando que é clicável.
  - *Aplicado:* adicionados `cursor-pointer` e estilos `hover` ao botão `Mostrar na pasta` em `src/components/StatusTab.tsx`, validado via `getComputedStyle(btn).cursor === "pointer"` no CDP.
- [x] **Vídeo / Codec (`MediaTab.tsx`, `PerFileMediaEditorModal.tsx`, `encoder.rs`, `estimate.rs`) — Adicionar modo H.264 legado:** *(Aplicado em 03/12/2026 · `GEMINI-0050`)*
  - Disponibilizar opção de vídeo `H.264 (Legado)` para casos em que seja necessária máxima compatibilidade, deixando claro na interface/aviso que comprime menos ou entrega menor qualidade por bitrate em comparação aos codecs modernos (AV1, HEVC, VP9).
  - *Aplicado:* adicionados `H264Cpu` (`libx264` 8-bit `yuv420p` / `-profile:v high` / 2 passes) e variantes GPU (`h264_nvenc`, `h264_qsv`, `h264_amf` em `nv12`) com CRF/estimativa/VBR/ETA calibrados, aviso explícito na aba `Mídia` e no editor individual, e bloqueio do contêiner `.webm` para H.264.
- [x] **QA / Testes — Realizar mais testes de interface e tipos de mídia:** *(Aplicado em 04/12/2026 · `GEMINI-0053`)*
  - Rodar bateria adicional de testes exploratórios e funcionais cobrindo a interface (layout, fluxos, estados e modais) e diferentes tipos/formatos de mídia (vídeos, imagens, áudios e casos mistos).
  - *Aplicado:* suíte Rust completa (`103 passed; 0 failed` com sidecars FFmpeg `9.1` reais) + bateria CDP E2E (`4/4 PASS`, `0` erros JS) cobrindo layout `1080×700 @120%` nas 6 abas, Modo Padrão/Avançado, slider SVT-AV1 `4..9` / padrão `6` / HEVC / H.264 / VP9, `PerFileMediaEditorModal` com codecs `H.264` e `VP9`, codificação real mista (`SVT-AV1 preset 4`, `AVIF`, GIF animado e `Opus`) validada via `ffprobe 9.1` e cursor em `Mostrar na pasta`.
- [x] **Editores Individuais — Persistir ordenamento e organização ao fechar/reabrir.** *(Aplicado em 01/12/2026 · CODEX-0062)*
  - Ordenação, direção e organização dos editores são lembradas durante a sessão junto da rolagem e da expansão dos grupos. Reiniciar o aplicativo ou usar o reset global restaura os padrões.
- [x] **Editores Individuais (`PerFileMediaEditorModal.tsx`, `PerFileOutputEditorModal.tsx`, `modalScrollMemory.ts`) — Persistir grupos recolhidos na sessão:** *(Aplicado em 01/12/2026 · `GEMINI-0048`)*
  - Ao fechar e reabrir o modal individual, os grupos/categorias minimizados não são lembrados; com isso, a posição salva do scroll não volta exatamente ao mesmo ponto visual. Persistir na sessão os grupos minimizados/expandidos (resetando apenas ao reiniciar o app ou no Reset Global).
  - *Aplicado:* `modalScrollMemory.ts` passou a armazenar `collapsedKeys` (`PerFileMediaEditorModal`) e `expandedKeys` (`PerFileOutputEditorModal`) preservando a leitura síncrona na abertura e limpando tudo em `resetModalScrollMemory()`.
- [x] **Editor Individual (`PerFileMediaEditorModal.tsx`) e UI geral — Espaçamento entre `Redução de ruído` e `Excluir metadados` + auditoria de textos apertados:** *(Aplicado em 01/12/2026 · `GEMINI-0048`)*
  - Na tela de edição individual de imagem, o rótulo `Redução de ruído` encosta no checkbox de `Excluir metadados` (conforme capturas). Revisar também outros pontos da interface onde textos fiquem colados ou cobrindo controles.
  - *Aplicado:* checkboxes de `ImagePerFileControls` envolvidos em `<div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">` (`gapX = 16px` verificado via CDP), sem outras colisões encontradas nos modais e abas auditadas.
- [x] **Imagem / WebP Lossless (`estimate.rs`, `PerFileMediaEditorModal.tsx`) — Amostragem lenta e estimativa prévia superotimista:** *(Aplicado em 01/12/2026 · `GEMINI-0048`)*
  - No editor individual em WebP Lossless, a medição automática de amostra (`medindo...`) demora muito em imagens grandes.
  - Melhorar o algoritmo de estimativa pré-amostra (ex.: `forest-path.avif` em WebP Q 57 estimou `~101 KB (-78.0%)` antes da amostra real, mas a amostra real mostrou `~459 KB (sem ganho)`).
  - *Aplicado:* amostragem rápida estática (`apply_fast_lossless_sample_args`) reduz WebP lossless para `-q 25 -m 1` (`× 0.95`) e AVIF lossless para `-s 6` (`× 0.97`) apenas durante a amostra (~16.5x mais rápido no benchmark de `3 MB` PNG: `1.72s` vs `28.43s`), e `estimate_item` para imagens considera `SourceImageKind` (`avif`/`heic`/`webp`/`png`/`bmp`/`jpg`), `source_bpp` e expansão de perda -> sem perdas.
- [x] **Interface geral (`MediaTab.tsx`, `PerFileMediaEditorModal.tsx`, etc.) — Remover textos `"passe o mouse"`:** *(Aplicado em 01/12/2026 · `GEMINI-0048`)*
  - Remover das legendas e avisos da UI os trechos `"passe o mouse por cima"` / `"passe o mouse para detalhes"` / `"(passe o mouse)"` (mantendo as tooltips funcionando normalmente no hover).
  - *Aplicado:* removidos todos os 4 avisos em `MediaTab.tsx` e `PerFileMediaEditorModal.tsx`, preservando os `<HoverTooltip>`.
- [x] **Imagem / WebP (`ZoneRangeSlider.tsx`, `MediaTab.tsx`, `PerFileMediaEditorModal.tsx`, `api.ts`, `encoder.rs`, `estimate.rs`) — Adicionar modo Lossless ao WebP:** *(Implementado na v0.7.0 em 01/12/2026)*
  - Habilitado `100 · Lossless` no slider de WebP (aba Mídia e Edição Individual), enviando `avif_lossless` em `buildBackendImageOptions` (`src/api.ts`), emitindo `-lossless` no `cwebp` (estático) e `-lossless 1` no `libwebp_anim` (animado), desativando redução de ruído e ajustando a estimativa de tamanho sem perdas.
- [x] **Saída / Finalização (`App.tsx`, `StatusTab.tsx`) — Não copiar arquivos com falha para a saída por padrão:** *(Implementado na v0.7.0 em 01/12/2026)*
  - Itens com `status === "failed"` são filtrados antes de `finalizeBatchOutput` em `runFinalizeStep` (pulando a finalização caso todos falhem para não criar pacote vazio), e `StatusTab` exibe `"Falha na otimização · original mantido na origem"`.
- [x] **Aba Entrada (`EntryTab.tsx`) — Hover parcial no cabeçalho de grupo (`EntryGroupHeader`):** *(Implementado na v0.7.0 em 01/12/2026)*
  - Classes `hover:bg-...` e `transition-colors` movidas para o `<div>` externo de `EntryGroupHeader`, iluminando o bloco inteiro de ponta a ponta inclusive sob o botão `Remover`.
- [x] **Pacote de correções de UX/UI, diagnósticos e edição individual (`EntryTab.tsx`, `PerFileMediaEditorModal.tsx`, `PerFileOutputEditorModal.tsx`, `ArchiveViewerWindow.tsx`, `ArchiveBrowser.tsx`, `OutputTab.tsx`, `ZoneRangeSlider.tsx`, `App.tsx`, `probe.rs`):** *(Implementado na v0.7.0 em 01/12/2026)*
  - *Entrada:* busca integrada à barra `Ordenar`, ocultação de seções vazias (com contagem `visíveis/totais`) durante busca, botões `Remover` neutros até o hover, omissão de subtítulo duplicado em arquivos na raiz com pasta pai exibida para nomes repetidos, arquivos de mídia `0 B` desmarcados por padrão com selo `Arquivo vazio (0 B)`, `aria-label` e rótulo `"Remover da fila"` no `×`, e contador da aba `Entrada (N)` usando `files.length`.
  - *Editores Individuais & Sliders:* poda automática de `selectedPaths` ao trocar aba/busca em `Seleção múltipla`, cabeçalho compacto durante `multiSelectMode`, `Personalizar` em lote na `Saída` sem pré-selecionar `Pacote padrão`, e área clicável ampliada nos marcadores dos sliders (`ZoneRangeSlider` e `OutputTab`).
  - *Visualizador de Pacotes, Responsividade & Log:* sincronia de `omega_ui_scale` e `installScrollbarDoubleClickJump()` em `ArchiveViewerWindow`, limpeza de microssegundos crus `.7z` e rótulo `Sólido` em `ArchiveBrowser`, folga no `<nav>` em `1080×700` a `120%`, e supressão de falsos `WARN` no `error_log` em `probe.rs` para arquivos comuns (`Category::Other`).

- [x] **Aba Entrada (`EntryTab.tsx`) — Remover opções em massa no topo (`Marcar/Desmarcar todas as mídias` e `Selecionar todos para remover`):** *(Implementado na v0.7.0 em 30/11/2026)*
  - Removidos da barra superior da `Entrada` os botões `Marcar/Desmarcar todas as mídias` e `Selecionar todos para remover` (mantendo apenas a busca e os controles de remoção por seleção individual/grupo).
- [x] **Ordenação por status de compressão (`EntryTab.tsx` / `PerFileMediaEditorModal.tsx`):** *(Implementado na v0.7.0 em 30/11/2026)*
  - Adicionada opção de ordenar as mídias por marcada para comprimir (`Comprimir primeiro` / `Original primeiro`) em `EntryTab.tsx` e `PerFileMediaEditorModal.tsx`.
- [x] **Persistência de rolagem e atalho de duplo clique na barra de scroll (`modalScrollMemory.ts`, `scrollbarJump.ts`, `PerFileMediaEditorModal.tsx`, `PerFileOutputEditorModal.tsx`, `App.tsx`):** *(Implementado na v0.7.0 em 30/11/2026)*
  - Posição da rolagem (`scrollTop` + `renderBudget`) mantida durante a sessão ao fechar e reabrir os editores individuais (Mídia e Saída), zerando apenas ao reiniciar o aplicativo ou clicar em resetar configurações globais (`resetModalScrollMemory`).
  - Atalho global de duplo clique rápido nos botões de extremidade da barra de scroll para ir direto ao topo ou à base (incluindo expansão automática de `renderBudget` até o fim real da lista).

- [x] **Consistência visual dos cabeçalhos e barra de seleção múltipla (`PerFileMediaEditorModal.tsx`, `PerFileOutputEditorModal.tsx`):** *(Implementado na v0.7.0 em 30/11/2026)*
  - Botão `Seleção múltipla` movido da barra de título para a direita da linha de busca/ordenação em ambos os modais (junto ao contador na Saída).
  - Barra `Separar por:` no editor de Mídia fixada sempre em linha própria abaixo da busca/ordenação (mesmo em `Vídeos` e `Imagens`).
  - Barra `.bulk-bar-enter` reorganizada em duas linhas nos dois modais: contagem + `Selecionar todos` à esquerda e botões somente ícone `✓` (`Aplicar alterações`) / `✕` (`Cancelar seleção`) com `<HoverTooltip>` na extrema direita da Linha 1; botões de ação na Linha 2 com botão somente ícone `🗑` (`Remover selecionados do lote`) separado à direita.
  - Removido o texto `(Shift+clique para intervalo)` e padronizados os rótulos `Ordenar` e `N arquivo(s) selecionado(s)`.

- [x] **Denoise simples, Seleção múltipla aprimorada, Detecção de Pasta de Programa e Otimização na Saída (`programFolder.ts`, `MediaTab.tsx`, `PerFileMediaEditorModal.tsx`, `PerFileOutputEditorModal.tsx`, `EntryTab.tsx`, `App.tsx`, `index.css`):** *(Implementado na v0.7.0 em 29/11/2026)*
  - Simplificado o denoise de imagem para um único checkbox (`Redução de ruído`), exibindo o aviso apenas quando ativado com botão `X` para parar de exibir (persistido no `localStorage`); rótulo em vídeo ajustado para `Redução de ruído` (mantendo *leve* só na tooltip) e removidas menções a extremos removidos nos tooltips de velocidade.
  - Corrigida a origem da animação de `<select>` quando abre para cima (`pointerenter`/`pointerdown` + cálculo dinâmico da altura da lista e `@starting-style` explícito em `[data-drop-up="true"]`).
  - Nos editores individuais (`PerFileMediaEditorModal` e `PerFileOutputEditorModal`): cabeçalho elevado destacado visualmente da área de rolagem; barra compacta `Separar por:` (`Resolução`, `FPS`, `Animadas / Estáticas`); botão `Seleção múltipla` com ícone quadrado vazio/marcado; `Selecionar todos`; remoção de `Limpar` e adição de `✕ Cancelar` (desfaz alterações em seleção múltipla) e `✓ Aplicar` (exibido após qualquer alteração); checkboxes nos cabeçalhos de subdivisões/blocos; na Saída, remoção de `Manter original`, botão `Personalizar` para ações em lote (`Pacote padrão | Solto | Pacote próprio | Remover da saída`), retorno automático para `Global` ao clicar em `Pacote padrão` no cartão e otimização com pré-indexação, memoização e renderização progressiva na aba `Arquivo por arquivo`.
  - Menu contextual (botão direito) estendido para seleção múltipla: exibe `Cancelar seleção` no lugar de `Seleção múltipla`, `Remover do lote (N)` com confirmação, e `Abrir pasta dos arquivos` (1 pasta única) ou `Abrir pastas (K)` (pastas distintas).
  - Adicionado detector automático de pastas de programas (`src/utils/programFolder.ts`): identifica projetos/aplicativos (ex.: `kdenlive-26.11.80`), desmarca as mídias internas por padrão na `Entrada`, ativa o empacotamento e exibe aviso caso o usuário marque as mídias internas indicando risco de quebrar o layout do programa.

- [x] **Imagem (Denoiser, Preset de Velocidade, WebP Padrão) + Editores Individuais + Entrada e Animações (`encoder.rs`, `animation.rs`, `estimate.rs`, `probe.rs`, `anti_inflation.rs`, `MediaTab.tsx`, `PerFileMediaEditorModal.tsx`, `PerFileOutputEditorModal.tsx`, `EntryTab.tsx`, `App.tsx`, `Modal.tsx`, `index.css`):** *(Implementado na v0.7.0 em 29/11/2026)*
  - Adicionado denoiser de imagem (`Desligado` padrão / `Leve` / `Moderado`) no Modo Avançado para imagens estáticas (`bilateral`) e animações GIF/WebP/AVIF (`hqdn3d` preservando alfa) com aviso recomendando manter desativado sem ruído aparente; adicionado preset de velocidade (`AVIF` `3..8` ideal `5..6`; `WebP` `2..6` ideal `4..6`) sem extremos inúteis; WebP promovido a `Padrão · Rápido` ao lado do AVIF.
  - Em `PerFileMediaEditorModal`: separação de imagens animadas (GIF, WebP animado, AVIF animado via enriquecimento `nb_frames` em `probe.rs`) vs. estáticas; `Editar padrão` liberado em todos os agrupamentos com escolha `Global | Personalizar | Manter original`; persistência da aba selecionada ao fechar/reabrir; e correção da persistência do aviso de GIF ao trocar abas globais.
  - Em `DetectedMediaPanel` (`Ver mídias selecionadas`): exibição do tamanho final esperado (`→ ~...`) no canto dos itens junto ao tamanho original.
  - Seleção múltipla com checkboxes em `PerFileMediaEditorModal` e `PerFileOutputEditorModal` (`Selecionar vários`, atalho no menu de contexto com botão direito ao lado de `Abrir pasta do arquivo` + `Remover do lote`), ações em massa (incluindo `Personalizar selecionados` quando há apenas uma categoria selecionada e `Colocar em novo bloco` na Saída) e botão direto `+ Novo bloco` nos cartões de saída.
  - Áreas de clique ampliadas nas checkboxes individuais em todo o app; ocultação automática dos botões `Remover` por grupo/seção e `X` por linha na `Entrada` durante seleção de remoção; e animações suaves de abertura de modal/menu, pop nas checkboxes, entrada da barra de lote e slide-out na remoção (`prefers-reduced-motion` respeitado).

- [x] **Botões de reset (`ResetButton.tsx`, `App.tsx`, `SettingsTab.tsx`, `MediaTab.tsx`, `OutputTab.tsx`, `ZoneRangeSlider.tsx`, modais) — Animação breve de giro no ícone de reset:** *(Implementado na v0.7.0 em 29/11/2026)*
  - Adicionada rotação anti-horária suave (`reset-ccw-spin`, `420 ms`, `0deg -> -360deg`) e saída gradual (`reset-btn-exit`) em todos os ícones `RotateCcw` de restauração ao clicar ou logo após confirmar os modais de reset (reset global no cabeçalho/Configurações e *Restaurar todos* nos editores individuais), mantendo `prefers-reduced-motion: reduce`.

- [x] **Entrada (`src/components/EntryTab.tsx`, `src/index.css`) — Indicador de carregamento personalizado ao redor do logotipo:** *(Implementado na v0.7.0 em 29/11/2026)*
  - Substituído o spinner genérico (`Loader2`) sobreposto ao centro do logotipo na área de arrastar/soltar da aba **Entrada** por uma borda luminosa orbital contínua (`omega-orbit` com gradiente cônico verde-água oficial, brilho difuso `omega-logo-glow` e respiração sutil `omega-logo-breathe`), nas variantes vazia (`/logo-full.png`) e compacta (`/logo-icon.png`), com fallback estático em `prefers-reduced-motion: reduce`.

- [x] **Mídia → Editar por arquivo (`src/components/PerFileMediaEditorModal.tsx`) — Otimizar rolagem em lotes grandes:** *(Implementado na v0.7.0 em 29/11/2026)*
  - Pré-computadas as chaves de ordenação em `filteredFiles`, memorizado o agrupamento `groups`, aplicada renderização progressiva inicial de `50` cartões (`+50` ao rolar perto do fim + botões *Carregar mais* / *Mostrar todas*) mantendo cabeçalhos e busca intactos, e adicionado `[content-visibility:auto] [contain-intrinsic-size:auto_92px]` nos cartões individuais. Validação com 247 mídias abriu em `242 ms` (`50` cartões iniciais).

- [x] **Navegação principal (`src/App.tsx`) — Animação sutil ao passar o mouse nas abas superiores:** *(Implementado na v0.7.0 em 29/11/2026)*
  - Adicionado efeito `hover:scale-[1.04] active:scale-[0.98]` (`transition-all duration-150 ease-out`, com `motion-reduce` respeitado e espaçamento `py-1 px-1` na `<nav>`) nos botões das abas principais do cabeçalho.

- [x] **Entrada — Recolher documentos e remover arquivos da fila por tipo.** *(Implementado na v0.7.0 em 29/11/2026)*
  - Recolhimento independente em 3 níveis na seção **Documentos e Outros Arquivos** (seção, 7 categorias: *Textos e leitura*, *Planilhas*, *Apresentações*, *Dados e configuração*, *Código e projetos*, *Legendas*, *Outros*, e extensão individual), preservando estados internos e configurações ao recolher/reabrir e ao trocar de aba (`src/utils/entryGroups.ts`, `src/components/EntryTab.tsx`, `src/App.tsx`).
  - Botão **Remover** com ícone de lixeira e modal de confirmação mostrando a quantidade exata do grupo/categoria/extensão (em Mídias e Documentos), removendo apenas da fila sem alterar nem excluir os originais no disco.

- [x] **Desempenho — Reduzir a demora ao abrir Entrada e Mídia com lotes grandes.** *(Implementado na v0.7.0 em 29/11/2026)*
  - Virtualização da lista da `Entrada` vinculada à área `.tab-scroll` (sem rolagem dupla), indexação/ordenação memorizada sem `localeCompare` repetitivo, curto-circuito de `MediaThumbnail` em `Other` + carregamento lazy por `IntersectionObserver` com cache síncrono (`src/api.ts`), desmontagem tardia de painéis fechados em `CollapsibleSection`, fatiamento progressivo de 50 itens em `DetectedMediaPanel` e montagem sob demanda de `PerFileMediaEditorModal` (`MediaTab.tsx`).
  - **Medição real com 1.948 arquivos (`Test/Test File`: 247 mídias + 1.701 documentos):** `Saída -> Entrada` caiu de `1.599,6 ms` (`42.430` nós DOM) para `71,2 ms` (`580` nós); `Mídia -> Entrada` de `1.664,9 ms` para `59,3 ms`; `Sobre -> Entrada` de `1.354,1 ms` para `50,4 ms`; `Entrada -> Mídia` de `547,3 ms` (`11.057` nós) para `206,6 ms` (`6.799` nós); `Saída -> Mídia` de `362,4 ms` para `133,2 ms`.

- [x] **Triagem de eficiência (`src-tauri/src/media/avif_density.rs`, `src/utils/media.ts`, `src/utils/mediaEfficiency.ts`) — Reavaliar imagens AVIF lossless/12-bit/RGB e demais mídias que se beneficiam de compressão:** *(Implementado em 28/11/2026)*
  - Caso observado: `sunset-avif-lossless-12bit.avif` (`2048×2048`, `1,3 MB`, `pix_fmt: gbrp12le`) é preservado por padrão como `"Preservar original"` / já otimizado porque `avif_density::assess` só avalia `yuv420p | yuv422p | yuv444p` e descarta `quantizer == 0` (lossless), mesmo ocupando 1,3 MB e caindo para `~417 KB (-69,3%)` mesmo em Q 99.
  - Atualizado `avif_density::assess` para avaliar AVIFs SDR (`yuvj*`, `10le`/`12le`, RGB `gbrp*`) e quadros lossless (`base_q_idx == 0`) pelo limiar de bytes por pixel.

- [x] **Mídia / Vídeo (`src/components/MediaTab.tsx`, `src-tauri/src/media/encoder.rs`) — Corrigir tooltip de velocidade do VP9 e revisar mapeamento de preset CPU no H.265:** *(Implementado em 28/11/2026)*
  - Em `MediaTab.tsx`, para `vp9` na CPU, o tooltip agora detalha `cpu-used` (`2..4`, com `4` marcado como `Padrão`) e exibe os rótulos da faixa abaixo do slider; para `hevc` (`libx265`), o tooltip especifica o mapeamento `5: slow`, `6–7: medium`, `8: fast`, `9: faster` compatível com `encoder.rs`.

- [x] **Saída padrão (`src/App.tsx`, `src/components/OutputTab.tsx`, `src-tauri/src/`) — Evitar saída em `AppData\Local\Temp\omega*`:** *(Implementado em 28/11/2026)*
  - Adicionado `isTempDirectoryPath` em `App.tsx`, fallback via `getDefaultBrowseDir` e sanitização de pasta persistida/diretório pai para evitar que a saída automática aponte para `AppData\Local\Temp\omega*`, direcionando para `OmegaCompress_Saida` em pasta de usuário acessível (ex.: Área de Trabalho).

- [x] **Rodapé (`src/App.tsx`) — Remover completamente o botão "Iniciar com ajustes atuais":** *(Implementado em 28/11/2026)*
  - Removido o botão `Iniciar com ajustes atuais` do rodapé nas abas `Entrada` e `Mídia`, mantendo o fluxo padrão (`Mídia` → `Saída e Compactação`) antes de iniciar.

- [x] **App global (`src/App.tsx` e painéis de mídias/arquivos) — Bloquear menu de contexto padrão do navegador e oferecer "Abrir pasta do arquivo" nas mídias:** *(Implementado em 28/11/2026)*
  - Bloqueado o menu de contexto nativo globalmente (`App.tsx` e `ArchiveViewerWindow.tsx`) e adicionado menu contextual único `"Abrir pasta do arquivo"` (compatível inclusive com modais `<dialog open>`) via `data-context-file-path` em `EntryTab`, `MediaTab`, `PerFileMediaEditorModal`, `PerFileOutputEditorModal` e `StatusTab`.

- [x] **App global (`src/App.tsx`) — Indicador global de carregamento/sondagem de arquivos ao trocar de aba:** *(Implementado em 28/11/2026)*
  - Adicionado indicador global persistente no cabeçalho (`probing && activeTab !== "entry"`) e ponto pulsante na aba `Entrada` enquanto a análise em segundo plano estiver ativa.

- [x] **Sobre (`src/components/AboutTab.tsx`) — Ativar botão/link do Ko-fi na próxima versão:** *(Implementado em 28/11/2026)*
  - Substituído o selo estático `"Ko-fi · Em breve"` / `"Ko-fi · Coming soon"` pelo botão funcional `"Apoiar no Ko-fi"` / `"Support on Ko-fi"` abrindo `https://ko-fi.com/omega_dev` via `openExternalUrl`. (O link do Ko-fi nos READMEs públicos de `github/` já havia sido incluído anteriormente.)

- [x] **Mídia — editar ou remover metadados sem recomprimir.** Em Manter original, a caixa Excluir metadados e o botão Editar alteram os metadados preservando o conteúdo codificado. Suporta JPEG, PNG, WebP, MP4, MOV, MKV, WebM, MP3, M4A, FLAC, OGG e Opus. Nas imagens, edições são gravadas em XMP e a limpeza preserva a orientação e o perfil de cor.
- [x] **Saída avançada — liberar espaço após cada arquivo.** Na substituição de originais com arquivos separados, grava e valida cada saída e exclui permanentemente o original antes de processar o próximo. Exibe aviso e pede confirmação antes de iniciar. Ao cancelar, os arquivos ainda não substituídos são preservados.

- [x] **[Média] Mídia e Saída (`PerFileMediaEditorModal.tsx`, `PerFileOutputEditorModal.tsx` e demais cartões) — Tooltip do bloco pai vazando sobre controles internos:** *(Anotado em 25/11/2026)*
  - Ao passar o mouse sobre botões/controles internos (ex.: `Exclude` / `Excluir` na Saída personalizada, ou `Global · skip` / `Global · ignorar` em Mídia → `Editar por arquivo`), aparece o `title` do cartão inteiro (`"Double-click card to open in default app"` / `"Clique duplo no cartão para abrir no aplicativo padrão"`) sobrepondo o próprio tooltip do controle, assim como acontecia antes na aba Entrada.
  - Restringir o `title` / dica de duplo clique apenas à região da miniatura e do nome do arquivo (não no container inteiro do cartão/linha), revisando todos os lugares em Mídia e Saída (e demais abas/modais) onde o `title` do bloco pai vaza para controles filhos.

- [x] **Entrada — recolher e expandir grupos por extensão.**
  - Adicionar uma seta em cada cabeçalho de grupo, como **Imagem · AVIF**, para abrir ou fechar somente aquele bloco. Manter nome e contagem visíveis e preservar a seleção e os ajustes dos arquivos.

- [x] **Entrada e Mídia — manter arquivos já eficientes ou reotimizar tudo.**
  - Oferecer **Manter os já otimizados** como padrão e **Reotimizar tudo** como opção global, com escolha individual. Aplicar a decisão a imagens, vídeos e áudios elegíveis e refletir o mesmo estado no editor e na execução. Preservar um arquivo mantém o original disponível para a saída.
  - Na importação, comparar tamanho por pixel em imagens, bitrate da faixa de vídeo por codec, resolução e FPS, e bitrate de áudio por codec e canais. Usar os dados disponíveis, sem recodificar na importação. Considerar as faixas como referências de triagem e usar amostras para casos limítrofes. Em documentos e pacotes, avaliar o ganho de empacotamento por amostra. [Pesquisa, faixas e exemplos](referencias_compactacao.md)
  - [x] Na edição local, a sondagem de fotos AVIF usa faixas por resolução. Em **800 × 800**, preserva até **129.600 bytes** da imagem principal, oferece **Testar amostra** no editor individual na faixa intermediária e tenta reotimizar a partir de **200.000 bytes**. Perfis especiais ou incertos seguem a preservação padrão. A execução respeita a trava anti-inflação e a escolha individual.
  - Na edição local, a triagem cobre JPEG, WebP, HEIC, AV1, HEVC, VP9, AVC e os codecs de áudio da tabela de referências. Perfis com dados insuficientes seguem o fluxo de compressão e amostragem disponível para o formato. A calibração de fidelidade visual e de faixas para HDR ou FPS altos continua aberta.

- [x] **Saída personalizada — expandir grupos para baixo sem deslocar os controles.**
  - Ao agrupar **Por tipo de arquivo**, manter o topo do quadro e o cabeçalho do grupo na mesma posição ao alternar **Global → Personalizar** ou abrir **Ver mídias**. Inserir opções e itens abaixo dos botões para manter o controle sob o ponteiro.
  - Se necessário, reservar uma altura inicial maior para o quadro. Limitar a altura da lista expandida e usar rolagem interna para os itens extras. Aplicar o mesmo comportamento aos grupos por extensão quando usarem o mesmo painel.

- [x] **Entrada — duas dicas sobrepostas ao passar o mouse sobre o destino do original.**
  - Ao passar o mouse sobre **Global · ignorar** em uma linha de mídia, aparecem ao mesmo tempo a dica do seletor de destino e a dica **Clique duplo para abrir no aplicativo padrão** da linha.
  - Mostrar apenas a dica do controle sob o ponteiro. Restringir a dica de duplo clique à região do nome e da miniatura do arquivo.

- [x] **Mídia → Editar por arquivo — recolher grupos individualmente.**
  - Com **Separar por tipo de arquivo** ativo, tornar cada cabeçalho, como **Imagem · AVIF**, um botão com seta para recolher ou expandir aquele grupo. Manter o nome e a contagem visíveis para facilitar a navegação.
  - Recolher um grupo oculta suas linhas sem alterar a seleção, os ajustes individuais ou o destino dos arquivos. Os demais grupos mantêm seu estado.

- [x] **Mídia → Imagem — aviso dispensável e compactação do PNG.**
  - Adicionar um botão **Fechar aviso** ao alerta sobre a baixa redução de tamanho do PNG, mantendo a explicação disponível na dica do formato.
  - Renomear **Qualidade (PNG)** para **Compactação (PNG)**. No modo sem perdas, o slider **Nível de compactação** ajusta o esforço do encoder e pode alterar o tamanho e o tempo de processamento, preservando os pixels.
  - Adicionar a caixa **PNG sem perdas**, marcada por padrão. Ao desmarcá-la, oferecer PNG com perdas e mostrar um segundo slider para controlar a intensidade da redução de cores. Explicar que esse segundo ajuste altera a fidelidade e manter o controle de compactação disponível.

- [x] **Codificação AV1 por GPU na edição pública.** O Windows oferece NVENC, Quick Sync e AMF, e o Flatpak oferece VA-API e NVENC. O aplicativo testa o codificador com a GPU e o driver da máquina e mantém AV1 por CPU disponível.
  - [ ] Validar uma codificação acelerada em hardware compatível. Nesta máquina, o teste no Windows confirmou o retorno à CPU após falha do Quick Sync. Em 01/12/2026, o teste de um clipe com o FFmpeg da versão portátil pública voltou a falhar no Quick Sync da Intel Iris Xe com `Current codec type is unsupported`. As duas distribuições foram verificadas sem codificador ou decodificador HEVC. HEIC/HEIF continuam disponíveis apenas como arquivos comuns.

- [x] **[Alta] Redesenho completo da Saída Personalizada no Modo Avançado (`OutputTab.tsx` / `PerFileOutputEditorModal.tsx` / `output.ts` / `App.tsx`):** *(Aplicado e verificado no Windows em 24/11/2026. [Plano](plano_saida_personalizada.md) · [Verificação](alteracoes_codex.md#codex-0020--2026-11-24--concluído).)*
  - **Problemas da versão anterior:**
    1. A seção aparecia mesmo sem ativar empacotamento e o botão `"1 pacote por tipo de mídia"` parecia já selecionado por ter fundo roxo, não tinha como desselecionar e pulava da direita para a esquerda quando o badge/botão `Limpar` aparecia.
    2. No modal, o campo de nível mostrava apenas um número solto (ex.: `6`) sem indicação/rótulo do que cada parâmetro é; havia texto `"Atalhos por tipo de imagem"` (não é só imagem, e sim tipo de arquivo/mídia) e excesso de controles juntos.
  - **Especificação aplicada:**
    1. **Visibilidade na aba `Saída e Compactação`:** A seção só aparece no **Modo Avançado** **e** quando **Empacotar** estiver selecionado.
    2. **2 opções fixas (sem mudar botões de posição e permitindo desselecionar facilmente):**
       - **Padrão:** mantém tudo em um único pacote, igual ao comportamento padrão atual.
       - **Personalizado:** quando selecionado, exibe o botão para abrir a navegação/edição dos arquivos (sem empurrar layout). Voltar para **Padrão** desativa na hora.
    3. **Dentro do menu/modal de Saída Personalizada:**
       - **Por padrão:** todos os arquivos continuam mantidos normais em um único pacote (seguindo as opções globais fora do menu) e exibidos em uma **lista vertical** embaixo para edição individual, com **todos os parâmetros claramente rotulados** (`Nome do pacote`, `Formato`, `Nível`, `Senha`).
       - **2 botões de separação (mutuamente exclusivos — só um ativo por vez, podendo desativar para voltar à lista):**
         - **Por tipo de arquivo** (`Imagens`, `Vídeos`, `Áudios`, `Documentos`, etc.)
         - **Por extensão de arquivo** (`.jpg`, `.png`, `.mp4`, `.pdf`, etc. — sem exibir tipo e extensão ao mesmo tempo).
       - **Modo em blocos (quando `Por tipo de arquivo` ou `Por extensão` estiver selecionado):**
         - Os arquivos não ficam em lista solta, e sim agrupados em **blocos de tipo/extensão**.
         - Em cada bloco, é possível escolher:
           - **Global:** segue as configurações globais definidas fora do menu (formato, nível, senha), ainda gerando o pacote separado daquele bloco;
           - **Personalizado:** permite escolher empacotamento próprio ou deixar sem empacotar, renomear pacote, trocar formato/nível (com rótulos), criptografar com senha ou remover o bloco da saída.
         - Em cada bloco há um botão para abrir/ver os arquivos **dentro daquele bloco** e poder **tirar arquivos individualmente do bloco** — arquivos retirados vão para fora dos blocos, onde podem ser editados manualmente (ou devolvidos ao bloco), mantendo a interface simples.

- [x] **[Alta] Botão `"Testar amostra"` com empacotamento ativo e amostragem de pacotes (`App.tsx` / `pack.rs` / `estimate.rs`):** *(Aplicado e verificado em 24/11/2026)*
  - `detectGpu()` ao concluir na inicialização cancelava uma amostragem ativa quando o lote não tinha vídeos, o rodapé ocultava `(amostra real)` sempre que `wantPack` estava ligado e documentos/arquivos empacotados ficavam apenas na heurística.
  - *Aplicado:* Guarda de categoria afetada em `App.tsx`, remoção da supressão de `(amostra real)` em pacotes e novo comando `sample_archive_estimate` (`pack.rs`) para amostrar documentos/arquivos empacotados no formato/nível ativos.
- [x] **[Média] Modo Avançado em `Saída e Compactação` — Seleção individual de saída + pacotes por tipo de mídia e imagem (`PerFileOutputEditorModal.tsx` / `output.ts` / `OutputTab.tsx` / `destination.rs` / `StatusTab.tsx`):** *(Aplicado e verificado em 24/11/2026)*
  - Adicionado modal **`Editar saída por arquivo`** no Modo Avançado permitindo seguir global, incluir no pacote principal, deixar separado, atribuir a pacote próprio (`.zip`/`.zst`/`.7z` Zstd/`.7z` LZMA2 com nível e senha opcional) ou excluir da saída final, além de atalhos rápidos (`1 pacote por tipo de mídia`, `1 pacote por tipo de imagem` e chips por extensão) e suporte multipacotes no backend e em `StatusTab`.
- [x] **[Alta] Falha ao converter HEIC com tiles e mapa auxiliar `gray` de dimensões diferentes (`probe.rs` / `encoder.rs` / `estimate.rs` / `anti_inflation.rs`):** *(Aplicado em 24/11/2026)*
  - `greyhounds-looking-for-a-table.heic` e `old-safe-wall.heic` (`48` tiles `512×512` em `Tile Grid` + stream `2016×1512` com `pix_fmt=gray`) falhavam ao converter (`-22 Invalid argument` no `alphamerge` entre dimensões diferentes).
  - *Aplicado:* `probe_file`/`parse_ffprobe_json` lê `-show_stream_groups` e preenche `TileGridInfo` (`effective_image_dimensions`); `build_static_image_decode_png_args` reconstrói `concat` + `tile={cols}x{rows},crop={w}:{h}:0:0` para HEIC em grid e restringe `alphamerge` a faixas `gray` de mesma largura e altura da primária. Verificado em ambas as imagens (`4032×3024` colorido em `.avif` e `.jpg`).
- [x] **[Média] Aviso incorreto de `.mkv` em saída `.webm` de VP9 com contêiner `Auto` (`encoder.rs` / `anti_inflation.rs`):** *(Aplicado em 24/11/2026)*
  - Ao converter `MP4 -> VP9` com `output_container: "auto"`, o arquivo saía em `.webm`, mas disparava o aviso de extensão alterada para `.mkv`.
  - *Aplicado:* `resolve_video_output_container_for_codec` agora retorna `(OutputContainer::Webm, false)` (`notice: null` verificado no executável final).
- [x] **[Média] Arquivos vetoriais `.svg` classificados como `Image` em `probe_file` (`probe.rs`):** *(Aplicado em 24/11/2026)*
  - `sample-2.svg` retornava `category: "Image"` em vez de `Category::Other`.
  - *Aplicado:* `.svg` incluído em `is_known_document_or_text_extension` e no fast-path de `probe_file` (`category: "Other"` verificado no executável final).
- [x] **[Baixa] Bitrate escalado por 6 canais antes do downmix estéreo em MP3 multicanal (`estimate.rs`):** *(Aplicado em 24/11/2026)*
  - Em áudios `5.1` convertidos para MP3 `192 kbps`, a taxa subia para `320 kbps` mesmo com saída estéreo (`2` canais).
  - *Aplicado:* `audio_target_kbps`, `audio_effective_kbps` e o ramo `VideoAudioCodec::Mp3` limitam os canais efetivos com `channels.min(2)` (`192000 bps` em `2` canais verificado no executável final).
- [x] **[Média] Amostra AVIF estático usando `-s 9` inflamava estimativa 3,1× e polimentos UX (`estimate.rs` / `StatusTab.tsx` / `MediaTab.tsx`):** *(Aplicado em 24/11/2026 após suíte Fase A)*
  - Em `transparent-overlay-1920x1080.png` (AVIF Q78), o override `-s 6 -> -s 9` em `sample_estimate_item_in_dir` produzia `241 KB` (vs `131 KB` original e `77 KB` real), gerando falso selo vermelho `0% · sem ganho`. Na interface (`qa3_status_done.png` e `qa3_narrow_1080x700.png`), havia barra de rolagem dupla em `StatusTab`, borda superior âmbar apenas no card `Áudio` e truncamento `...` nos rótulos do slider de áudio em `1080×700`.
  - *Aplicado:* Amostragem AVIF mantida em `-s 6` (`sample = 77.353 B` exato), removida `max-h-[42vh] overflow-y-auto` em `StatusTab.tsx`, removida `border-t-4` do card `Áudio` e encurtados os rótulos extremos do slider de áudio em `MediaTab.tsx`.
- [x] **[Alta] Verificação estrita de metadados falha em imagens AVIF (`probe.rs` — `verify_output_metadata`):** *(Aplicado em 24/11/2026)*
  - No cenário `09b_strict_metadata_vp9_opus_avif`, `avifenc` grava as tags técnicas `title: "Color"` e `title: "Alpha"` nos streams de vídeo do contêiner AVIF (especialmente visível em RGBA). Como `verify_output_metadata` só aceita `title` nos streams se coincidir com o override do usuário, **retornava `false`** e bloqueava o lote com falso alarme de metadados residuais.
  - *Aplicado:* `verify_metadata_report_json` / `verify_output_metadata` (`probe.rs`) agora aceita `key == "title"` com valor `"Color"` ou `"Alpha"` nos streams de arquivos `.avif` / `major_brand == "avif"`, preservando a rejeição de tags pessoais (validado por teste unitário).
- [x] **[Média] Estimativa matemática vs. amostra em vídeos curtos / QSV CQ (`estimate.rs`):** *(Aplicado em 24/11/2026)*
  - Em clipes curtos `1080p` de `3 s` (`588 KB`), as estimativas heurísticas com CRF alto (`AV1 CRF 28`, `HEVC CRF 20`, `HEVC QSV CQ 20`) superestimavam os tamanhos reais, e a amostra de `hevc_qsv CQ 20` ficou ~65% acima do real.
  - *Aplicado:* Ajustada a janela da amostra para clipes curtos (`dur <= 4.5` usa `(dur * 0.5).clamp(0.8, 1.5)`) e adicionado fator `0.78` para amostras não-VBR de `hevc_qsv` em `sample_estimate_item_in_dir` (`estimate.rs`).
- [x] **[Baixa] VP9 em contêiner `Auto` gera `.mp4` e MP3 reduz áudio `5.1` silenciosamente (`encoder.rs` / `anti_inflation.rs`):** *(Aplicado em 24/11/2026)*
  - Ao escolher **VP9** com contêiner `Original (Automático)` a partir de um `.mp4`, a saída saía como `VP9 + Opus` em `.mp4`, e áudios multicanal convertidos para **MP3** sofriam downmix silencioso para `stereo`.
  - *Aplicado:* `resolve_video_output_container_for_codec` (`encoder.rs`) direciona `VP9 + Auto` de `.mp4` para `.webm` (ou `.mkv` quando houver legendas bitmap/anexos, espelhado em `App.tsx` e `estimate.rs`), e `anti_inflation.rs` + `api.ts` emitem o aviso traduzido `mp3_multichannel_downmix` quando MP3 faz downmix de áudio > 2 canais.
- [x] **[Alta] AVIF Lossless (`encoder.rs`) — PNG com perfil ICC grava `CICP 2/2/0` e corrompe cores no FFmpeg/thumbnails:** *(Aplicado em 24/11/2026)*
  - `avifenc -l` gravava `CICP 2/2/0` quando o PNG possuía perfil ICC, distorcendo a interpretação por FFmpeg/`dav1d`.
  - *Aplicado:* `build_image_args_with_scale` (`encoder.rs`) passa `["-l", "--cicp", "1/13/0"]` no modo AVIF Lossless (validado por teste unitário).
- [x] **[Alta] Recompressão de AVIF estático com transparência (`anti_inflation.rs` / `estimate.rs` / `encoder.rs`) — Canal alpha perdido no PNG intermediário:** *(Aplicado em 24/11/2026)*
  - O caminho de PNG intermediário para AVIF/HEIF estático ignorava o stream auxiliar `gray` de transparência.
  - *Aplicado:* Adicionado `build_static_image_decode_png_args` (`encoder.rs`) aplicando `-filter_complex [0:v:primary][0:v:alpha]alphamerge[out] -map [out]` na conversão (`anti_inflation.rs`), na amostragem (`estimate.rs`) e validado por teste unitário.
- [x] **[Média] Fontes 16-bit em AVIF Lossless (`anti_inflation.rs` / `src/api.ts`) — Truncamento para 12-bit (`Lossy`) no `avifenc -l`:** *(Aplicado em 24/11/2026)*
  - `avifenc -l` quantiza entradas 16-bit (`rgb48`/`rgba64`/`gray16`) para 12-bit.
  - *Aplicado:* `anti_inflation.rs` registra aviso (`avif_lossless_12bit_limit`) traduzido na aba Status via `src/api.ts` sempre que entrada 16-bit é convertida para AVIF Lossless.
- [x] **[Média] GIF estático de 1 quadro convertido como animação (`animation.rs`):** *(Aplicado em 24/11/2026)*
  - Quando um GIF possuía apenas `1` quadro (`count == 1`), `animation::prepare` adicionava `--timescale`, `--repetition-count` e `--duration`, gerando AVIF animado em vez de estático.
  - *Aplicado:* `animation::prepare` (`animation.rs`) delega `count == 1` para `build_image_args` estático sobre `0.png` sem flags temporais (validado por teste unitário).
- [x] **[Média] PNG intermediário ignora erro e cancelamento do FFmpeg (`anti_inflation.rs`):** *(Aplicado em 24/11/2026)*
  - O resultado de `run_sidecar_monitored` ao decodificar PNG intermediário era descartado sem checar falha/cancelamento.
  - *Aplicado:* `anti_inflation.rs` trata explicitamente `Err`, `dec_run.cancelled` e `dec_run.exit_code != Some(0) || !inter.is_file()` antes de chamar o codificador final.
- [x] **Melhorar cálculo de Tempo Restante Estimado (ETA) (`eta.ts`):** *(Aplicado em 24/11/2026)*
  - O ETA subia devagar passo a passo no início da codificação apesar de velocidade quase constante devido à inércia da suavização inicial.
  - *Aplicado:* `EtaTracker` / `recordProgressSample` (`src/utils/eta.ts`) registra `firstSampleMs`/`firstSamplePercent` para medir taxa acumulada desde a primeira amostra e acelera a convergência na fase de warmup (`alpha = 0.72` quando o ritmo desacelera).
- [x] **Estimativa por amostra em modo VBR (bitrate escolhido manualmente) (`estimate.rs`):** *(Verificado e ajustado em 24/11/2026)*
  - A amostra de trecho curto em modo VBR não deve substituir o cálculo analítico do bitrate fixo escolhido pelo usuário.
  - *Aplicado:* Confirmado `base.is_exact_vbr` preservando a fórmula VBR sem sobrescrita por amostra em `sample_estimate_item_in_dir`, e atualizado `total_video_audio_kbps_for_probe` (`estimate.rs`) para contabilizar com precisão o codec e bitrate da faixa de áudio do vídeo.
- [x] **Áudio dos vídeos — Codec e bitrate configuráveis no Modo Avançado + padrão Opus 96 kbps para AV1 no Modo Padrão:** *(Aplicado em 24/11/2026)*
  - *Aplicado:* Adicionado `VideoAudioCodec` (`auto`, `opus`, `aac`, `mp3`, `copy`) e `audio_bitrate_kbps` em `estimate.rs`, `encoder.rs`, `types.ts`, `api.ts`, `App.tsx`, `MediaTab.tsx` e `PerFileMediaEditorModal.tsx` (restringindo `.webm` a Opus). Vídeos em **AV1** usam **Opus a 96 kbps** por padrão no Modo Padrão e no automático (`effective_video_audio_spec` + `buildBackendVideoOptions`; validado por teste unitário).
- [x] **Abrir mídia no PC com duplo clique:** *(Anotado em 23/11/2026; aplicado)*
  - Permitir abrir o arquivo diretamente no aplicativo padrão do computador ao dar **duplo clique** em uma mídia nas listas (Entrada, Mídia e Editor Individual).
- [x] **Configurações — Permitir resolução maior que a fonte (Upscale):** *(Anotado em 23/11/2026; aplicado)*
  - Adicionar opção em **Configurações** (desmarcada por padrão) explicando brevemente por que aumentar acima da fonte normalmente não faz sentido (não recupera detalhes reais e aumenta tamanho/tempo).
  - Quando ativada, desbloqueia o ajuste global de resolução de **Foto e Vídeo** para **fixar uma resolução** (em vez de apenas limitar como teto) e faz o ajuste individual manter a resolução escolhida mesmo se a fonte for menor.
- [x] **Aba Mídia (`MediaTab.tsx`) — Limpar card do Modo Ponderado e alinhar linha do Índice:** *(Anotado em 23/11/2026; aplicado)*
  - Ocultar o texto branco longo (`"CRF e VBR fixos foram ocultados..."`) e exibir essa explicação apenas ao passar o mouse (`HoverTooltip`), deixando o card compacto com o aviso curto e o botão `"Ir por Resolução no Editor Individual"`.
  - Corrigir a quebra de layout na linha do **`Índice de Compressão Ponderada`**, deixando a indicação de nível (`Equilibrado Ponderado · 50/90`) em uma linha separada para não espremer o ícone `?`.
- [x] **AVIF Lossless no slider em 100 (`MediaTab.tsx` / `PerFileMediaEditorModal.tsx`):** *(Anotado em 23/11/2026; aplicado)*
  - Remover o checkbox separado de **AVIF Lossless** e estender o slider de qualidade AVIF até **100**; ao colocar em **100**, ativar o modo **Lossless** automaticamente e exibir o alerta explicativo já existente.
- [x] **Estimativa heurística vs. Amostra real em vídeos já muito comprimidos / baixa resolução (`estimate.rs` / `PerFileMediaEditorModal.tsx`):** *(Anotado em 23/11/2026; aplicado)*
  - Em `Small_Short_854_480_480p_SD_1a723cf198.mp4` (`854×480`, `289 kbps`, `1.5 MB`), a estimativa matemática rápida (antes de concluir a `amostra real`) previu `~1.1 MB (-27.4%)`, enquanto a `amostra real` mostrou `~1.5 MB (0% · sem ganho)` ao trocar a resolução para `540p` (teto `960px`, que mantém `854×480` por ser menor que o teto).
  - Ajustar a heurística para vídeos já com BPP/bitrate muito baixo (ex.: `~289 kbps` em `480p`) não prometer economia falsa de `~27%` antes da amostra real, e garantir que a `amostra real` dispare consistentemente também no estado inicial (`Resolução original`) sem depender de alterar o seletor.
- [x] **Editor Individual (`PerFileMediaEditorModal.tsx`) — Editar padrões em lote por Resolução (e FPS) em Imagens e Vídeos:** *(Anotado em 23/11/2026; aplicado)*
  - Adicionar botão para abrir painel/aba com as opções de edição aplicadas a todo um padrão/grupo de resolução (em imagens e vídeos).
  - **Escopo da edição por padrão:** se a subdivisão por FPS estiver **ativada**, a configuração vale apenas para vídeos com **o mesmo FPS e a mesma resolução**; se **não** estiver ativada, vale para toda a **resolução**.
  - **Alerta inteligente de FPS divergente (quando a subdivisão por FPS não está ativada):** caso algum vídeo fique com taxa de bits (VBR) ou CRF muito alta ou muito baixa para o seu FPS, exibir alerta com tooltip orientando:
    - Se houver apenas **1 vídeo** com aquele FPS: ajustar o ideal para ele **individualmente**.
    - Se houver **mais de 1 vídeo** com aquele mesmo FPS: ajustar **individualmente** ou **ativar a subdivisão por FPS** e editar o subgrupo.
- [x] **Editor Individual (`PerFileMediaEditorModal.tsx`) — Ocultar FPS em Imagens:** As opções `"Separar por FPS"` e `"Subdividir por FPS"` não devem aparecer quando o filtro está em **Imagens** (nem em **Áudios** / quando não há vídeos). *(Anotado em 23/11/2026; já aplicado no código e executável local).*

## Ajustes de interface

- [x] **Seletor de modo e cartões estáveis.** Na janela principal, só o conteúdo da aba rola. O espaço para a barra é simétrico, os botões de modo mantêm sua largura e a linha do título da aba Mídia acomoda “Editar por arquivo”. Verificado no executável Windows usado pelo atalho do projeto.
- [x] **Pacotes com os ajustes de interface.** Instalador NSIS Windows x64, pasta portátil, arquivos `.tar.zst` e `.zstd` e Flatpak Linux x86_64 gerados e verificados.

- [x] **Transição ao ativar o modo Avançado.** Os controles que aparecem em Mídia e em Saída e Compactação usam uma animação de entrada de 120 ms. A animação respeita a preferência de movimento reduzido.

## Ajustes de mídia aplicados

- [x] **Mídia → Modo Avançado — Limitar threads da CPU.** A caixa mostra um slider quando marcada. O limite vale para os processadores lógicos disponíveis aos codificadores no Windows e no Linux, incluindo SVT-AV1. Desmarcada, mantém a seleção automática. O texto de ajuda informa que limitar threads pode melhorar a resposta do PC e prolongar a codificação.
- [x] **Mídia → Vídeo — Estimativa inicial de tempo para AV1 por CPU.** Acrescentada uma margem inicial de até 25%, reduzida conforme o lote avança. O relato que motivou o ajuste foi de 1 h prevista contra 1 h 20 min reais para dois vídeos de cerca de 200 MB cada. A calibração ainda precisa ser comparada com mais lotes longos.
- [x] **Mídia → Imagem — Aviso de AVIF Lossless.** O texto explica que a caixa marcada preserva o GIF original. Com a caixa desmarcada, o app pode converter o GIF para AVIF com perdas e só usa a saída se ela for menor.

## Histórico Aplicado — Versão 0.6.0
- [x] **Áudio Opus (`192 kbps` máx.) + Sliders com Zonas Coloridas (`MediaTab.tsx` / `ZoneRangeSlider.tsx` / `api.ts` / `estimate.rs`):** Limite de `32–192 kbps` no Opus (mantendo até `320 kbps` para MP3), zona verde em **`96 kbps (Ideal)`** e alertas visuais para extremos sem ganho ou perda severa.
- [x] **Indicadores de Qualidade Ideal em Imagem e Vídeo (`MediaTab.tsx` / `ZoneRangeSlider.tsx`):** Faixa verde e marcador clicável **Ideal** por codec em Imagem (`AVIF Q 78`, `WebP Q 82`, `JPEG Q 85`, `PNG Nível 8`) e Vídeo CRF (`AV1 CPU 40`, `AV1 GPU 34`, `HEVC 28`, `VP9 36`).
- [x] **Alerta Vermelho para Ganho `0%` (`MediaTab.tsx` / `PerFileMediaEditorModal.tsx`):** Barra do slider e marcador destacados em vermelho + badge **`0% · sem ganho`** quando a estimativa iguala ou supera o arquivo original.
- [x] **CRF/CQ Adaptativo por Resolução no Modo Padrão (`estimate.rs` / `encoder.rs` / `MediaTab.tsx`):** Cálculo individual por vídeo combinando `QualityTier` escolhido pelo usuário (`Baixa` / `Média` / `Alta`) com offset da resolução efetiva de saída (`+3` 4K, `+2` 1440p, `0` 1080p, `-2` 720p/900p, `-4` `<= 540p`).
- [x] **GIF Animado → AVIF Animado (`estimate.rs` / `encoder.rs` / `anti_inflation.rs`):** Conversão automática de GIFs animados para AVIF animado via `ffmpeg` (`libsvtav1` + `-loop 0 -f avif`) quando AVIF está ativo, protegida pela trava anti-inflação.
- [x] **Edição Individual por Arquivo no Modo Avançado (`PerFileMediaEditorModal.tsx` / `MediaTab.tsx` / `types.ts` / `api.ts` / `App.tsx` / `estimate.rs` / `anti_inflation.rs`):** Modal dedicado no Modo Avançado (`"Editar por arquivo"`) para sobrescrever configurações por mídia (Global / Personalizar / Manter original) com atualização em tempo real na estimativa e execução em lote.
- [x] **Opção Padrão de FPS Simplificada (`MediaTab.tsx` / `probe.rs`):** Exibição limpa de **`"Manter original (Padrão)"`** sem `~1000 fps`, além de rejeitar timebases sintéticos `> 240 fps` no `probe.rs`.
- [x] **Aviso Amarelo de GPU H.265 Dispensável e Corrigido (`MediaTab.tsx`):** Texto alterado para `"Selecione H.265 acima para usar a GPU."` com botão **×** persistido em `localStorage` (`omegacompress_hide_hevc_gpu_tip`).
- [x] **Taxa Média (VBR) em 2 Passadas por Padrão (`encoder.rs` / `anti_inflation.rs` / `MediaTab.tsx`):** Execução automática em **2-pass VBR** para encoders CPU (`libsvtav1` com `tune=0`, `libx265` com caminho escapado em `stats=`, `libvpx-vp9`) com limpeza de arquivos de log e fallback seguro para 1 passada, mais `-multipass fullres` em NVENC.
- [x] **Entrada — Tooltip de Documentos (`src/components/EntryTab.tsx`):** Texto atualizado para **`"Documentos e arquivos de sistema..."`**.
- [x] **Sobre — Esqueleto de Feedback (`src/components/AboutTab.tsx`):** Seção visual de **Feedback e Sugestões de Melhorias** (`Em breve`, offline/desabilitada até implementação futura).

---

## Histórico Aplicado — Versão 0.5.0
- [x] **Entrada — Classificação `.txt` / `tty` (`src-tauri/src/media/probe.rs`):** Textos `.txt` / fluxos pseudo-vídeo (`tty`/`ansi`) agora são sempre classificados como `Other`, com teste de regressão dedicado.
- [x] **Entrada (`src/components/EntryTab.tsx`):** Ícone combinado próprio para mídias no grupo Mídias + ordenação por **Tamanho**.
- [x] **Cabeçalho (`src/App.tsx`):** Aviso curto de conclusão com botão **×** de dispensa e botão de pasta somente com ícone (`FolderOpen` + tooltip **"Abrir pasta de saída"**).
- [x] **Tooltips (`src/components/HoverTooltip.tsx` / `MediaTab.tsx`):** Delay reduzido para `900 ms`, suporte a múltiplas linhas (`whitespace-pre-line`) e alerta `.mp4` no item inteiro.
- [x] **Imagem e Áudio no Modo Avançado (`MediaTab.tsx` / `estimate.rs` / `encoder.rs`):** Sliders contínuos de qualidade/bitrate, **AVIF Lossless** (`-l`) com alerta de tamanho, descrição `"Redução de tamanho muito inferior"` em PNG e destaque amarelo no bloco de Áudio.
- [x] **Padronização de Qualidade (`MediaTab.tsx`):** Rótulos corrigidos e ordem padronizada (**maior qualidade sempre à direita**) em todos os seletores e sliders (incluindo CRF invertido).
- [x] **Vídeo no Modo Avançado (`MediaTab.tsx` / `probe.rs` / `encoder.rs` / `estimate.rs`):** Contêiner em dropdown vertical (`FormatDropdownSelect`) com `.webm` (AV1/VP9 + Opus), redução opcional de FPS abaixo da taxa detectada, slider de VBR (`step=50`) com edição numérica ao clicar e estimativa em linha.
- [x] **Fluidez e Estabilidade (`MediaTab.tsx` / `App.tsx`):** Estimativa por escopo apenas na categoria alterada, altura fixa em `CategoryEstimateSummary` e transições suaves (`~150 ms`) ao expandir/recolher painéis.
- [x] **Saída e Compactação (`OutputTab.tsx` / `index.css`):** Gradiente colorido embutido na trilha dos sliders de Zstandard e Threads (sem barra superior extra) e frase `"ganho diminuto de espaço"`.

---

## Histórico Aplicado — Versão 0.4.0
- [x] Barra contextual sticky ao selecionar itens em `EntryTab.tsx`.
- [x] Opção de compatibilidade `.zip` no Modo Padrão e layout horizontal no bloco de empacotamento em `OutputTab.tsx`.
- [x] Janela maior (`1280×850`, mínimo `1080×700`), redução de textos estáticos longos substituídos por tooltips `HoverTooltip` e tema cinza claro confortável.

---

## Ajustes aplicados no executável local em 22/11/2026

- [x] **Botões de "Restaurar padrões" (solicitado em 19/11/2026):**
  - **Visibilidade condicional:** cada botão de reset (por categoria de mídia, no empacotamento e global em Configurações) **só aparece quando alguma configuração correspondente diferir do padrão**.
  - **Por tipo de mídia (`MediaTab.tsx`):** um botão em cada card (Imagem, Vídeo, Áudio) que restaura as configurações daquela categoria ao padrão (inclui metadados e overrides por arquivo da categoria).
  - **No Empacotamento (`OutputTab.tsx`):** botão ao final da seção de configurações do pacote para restaurar formato, nível, threads, senha e nome ao padrão.
  - **Global (`SettingsTab.tsx`):** botão na aba Configurações que restaura o app inteiro (mídia, empacotamento, destino, preferências e avisos dispensados), com confirmação antes de aplicar.

- [x] **Pendências de UX:** busca, atalhos e cancelamento de extração no Visualizador, senha visível sob demanda, foco e Esc nos diálogos, alerta de estimativa sem ganho e feedback que pode ser copiado. A revisão está detalhada em [Análise de UX](analise_ux.md).


