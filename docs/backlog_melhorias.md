# Backlog de Melhorias — OmegaCompress

> Todos os itens abaixo das versões **0.4.0**, **0.5.0** e **0.6.0** foram **aplicados e verificados**. Novos pedidos futuros serão anotados aqui antes de qualquer implementação (regra explícita).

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
  - [ ] Validar uma codificação acelerada em hardware compatível. Nesta máquina, o teste no Windows confirmou o retorno à CPU após falha do Quick Sync. As duas distribuições foram verificadas sem codificador ou decodificador HEVC. HEIC/HEIF continuam disponíveis apenas como arquivos comuns.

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


