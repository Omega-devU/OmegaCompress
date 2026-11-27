# Análise Completa de UX — OmegaCompress (v0.6.0)

> As primeiras partes registram o diagnóstico original. A Parte 5 descreve os ajustes mais recentes no executável local.
> Consolida a revisão inicial de UX focada na aba **Mídia / v0.6.0** (Parte 1) e a continuação completa nas demais abas, modais, barra global e **Visualizador de Pacotes** (Parte 2).

---

## Parte 1 — Aba Mídia, Sliders e Fluxos da v0.6.0 *(análise anterior consolidada)*

### 🔴 Problemas reais (alto impacto)
1. **Barra de progresso volta para `0%` no meio de um vídeo em VBR 2-pass (`anti_inflation.rs`):** Pass 1 chega perto de 100% e o backend envia `percent: 0.0` ao iniciar Pass 2, dando impressão de reinício ou travamento.
   - *Sugestão:* Mapear Pass 1 em `0–35%` ("Analisando…") e Pass 2 em `35–100%` ("Codificando…").
2. **ETA impreciso em VBR 2-pass (`utils/eta.ts`):** `estimateMediaItemWeight` não considera que 2-pass leva cerca de `1,6×–2×` mais tempo.
3. **AVIF animado automático pode quebrar compatibilidade de GIFs (`estimate.rs`, `anti_inflation.rs`):** Fotos do Windows (algumas versões), WhatsApp, Discord e editores antigos exibem apenas o 1º quadro ou falham ao abrir AVIF animado.
   - *Sugestão:* Tornar opt-in com aviso de compatibilidade ou manter GIF intacto por padrão no Modo Padrão.
4. **Ajustes por arquivo (`fileOverrides`) somem silenciosamente ao voltar ao Modo Padrão (`api.ts`, `MediaTab.tsx`):** `api.ts` ignora `fileOverrides` no Modo Padrão, mas o badge `"Personalizado"` continua visível em `DetectedMediaPanel`.
   - *Sugestão:* Ocultar o badge no Padrão e exibir aviso claro de que os overrides individuais estão pausados.
5. **"Personalizar" congela uma cópia inteira da configuração global (`PerFileMediaEditorModal.tsx`):** Alterações posteriores no codec/config global não se propagam aos itens personalizados, sem informar isso ao usuário.
   - *Sugestão:* Explicar esse comportamento no modal ou armazenar apenas um diff dos campos modificados.

### 🟠 Clareza e consistência visual
6. **Vermelho usado com 3 significados distintos (`ZoneRangeSlider.tsx`):** Qualidade baixa demais, desperdício de bitrate e `"0% de ganho"` competem pela mesma cor. Usar âmbar para extremos e reservar vermelho para `"sem ganho"`.
7. **Botão `"Ideal"` centralizado em vez de posicionado sobre o valor exato na trilha (`ZoneRangeSlider.tsx`):** Um marcador/tique posicionado matematicamente sobre o valor ideal (como feito no Zstd da aba Saída) é mais intuitivo.
8. **Rótulo vs. ação no VBR (`MediaTab.tsx`):** O botão mostra `"Origem ~8000k"`, mas ao clicar aplica 65% desse valor (`~5200k`). Rótulo mais honesto: `"Sugerido ~5200k (origem 8000k)"`.
9. **Slider VBR linear (`150–20.000 kbps`) e teto divergente do campo numérico (`50.000 kbps`):** A faixa prática (`800–8000 kbps`) fica espremida; escala logarítmica melhora o controle fino e alinha slider + input.
10. **CRF como jargão técnico puro (`MediaTab.tsx`):** Manter o número, acompanhado de um rótulo qualitativo (`Equilibrado`, `Alta fidelidade`, `Compacto`).
11. **`0%` em um arquivo específico fica escondido no card da categoria:** Quando 1 de 20 vídeos não tem ganho, o total da categoria continua verde. Um sub-aviso `"1 arquivo sem ganho"` dá visibilidade imediata.
12. **Estimativas fixas em MB/s nos tooltips (`MediaTab.tsx`, `OutputTab.tsx`):** Variam drasticamente por hardware; comparações relativas (`~5× mais rápido que CPU`) envelhecem melhor.

### 🟡 Acessibilidade e interação
13. **Foco de teclado invisível nos sliders (`index.css:48-54`):** `.range-zone-slider` usa `outline: none` sem `:focus-visible`. Baixa cobertura geral de `aria-label` e estilos de foco.
14. **Modal `"Editar por arquivo"` e demais modais sem `Esc` nem focus trap.**
15. **`"Restaurar todos"` limpa overrides sem confirmação nem `"Desfazer"`.**
16. **Dica de GPU H.265 dispensada permanentemente sem meio de restaurá-la na UI.**
17. **Modal `"Editar por arquivo"` sem busca/ordenação** e usando `estimate.items.find(...)` linearmente dentro do `.map()` (degrada com 200+ itens).

### 🟢 Polimento
18. **Esqueleto de Feedback na aba Sobre parece recurso quebrado:** Controles desabilitados com `"Em breve"` transmitem sensação de obra inacabada; um botão offline de `"Copiar modelo de feedback"` ou envio por e-mail já seria útil.
19. **Terminologia inconsistente:** `"Personalizar"` vs. `"Personalizado"`, `"Manter original"` vs. `"Manter Original"`, `"Sem metadados"` vs. `"Excluir metadados"`.
20. **Nomes internos invertidos de `QualityTier` (`high` = `"Baixa"`):** Armadilha silenciosa para futuras traduções e tooltips.

---

## Parte 2 — Demais Abas, Barra Global e Visualizador de Pacotes

### 1. Aba Entrada (`src/components/EntryTab.tsx`)

- 🔴 **Bug de seleção fantasma ao remover item individual (`EntryTab.tsx:543-546`, `624-627`):** Se o usuário selecionar itens clicando nas linhas (`selectedForRemoval`) e depois remover um deles clicando no botão `X` da própria linha, o arquivo sai de `files`, mas o caminho **permanece dentro do `Set` `selectedForRemoval`**. A barra vermelha sticky continua mostrando uma contagem errada de itens selecionados para arquivos que já não existem.
- 🔴 **Duas seleções concorrentes na mesma linha (`EntryTab.tsx:480-514`):** Cada item de mídia possui um checkbox verde (`Comprimir mídia`) e clicar no restante da linha marca a linha em vermelho (`selectedForRemoval`). Usuários confundem o checkbox de compressão com seleção para remoção (e vice-versa). Além disso, diferentemente do `ArchiveBrowser`, não há `Shift+Click`, `Delete` no teclado ou `"Selecionar todos para remover"`.
- 🟠 **Botão `"Remover Selecionados"` duplicado (`EntryTab.tsx:250-260` e `299-310`):** Quando há seleção ativa, o botão aparece tanto na barra sticky vermelha quanto logo abaixo na toolbar normal.
- 🟠 **`"Limpar Lista"` destrutivo sem confirmação nem `"Desfazer"` (`EntryTab.tsx:311-322`):** Fica encostado em `"Remover Selecionados"`. Um clique acidental apaga toda a fila e todos os overrides personalizados configurados na aba Mídia.
- 🟡 **Drop Zone não clicável (`EntryTab.tsx:327-376`):** A área tracejada central parece interativa (especialmente vazia), mas clicar nela não abre o seletor de arquivos.
- 🟡 **Listas curtas (`max-h-64` / `max-h-56`) sem busca nem ação em lote (`EntryTab.tsx:474`, `586`):** Com dezenas ou centenas de itens, falta filtro rápido por nome/tipo e botão `"Marcar / Desmarcar todas as mídias"`.

---

### 2. Aba Saída e Compactação (`src/components/OutputTab.tsx` e `src/api.ts`)

- 🔴 **Contradição na validação de senha no Modo Padrão (`api.ts:432`, `OutputTab.tsx:230-238`, `App.tsx:1101-1108`):**
  1. Em `resolveEffectivePackFormat`, quando `mode === "basic"`, a condição é `config.encrypt && config.password ? "7z" : "zst"`.
  2. Ao marcar **"Proteger pacote com senha"** antes de digitar a senha, o banner diz *"Formato ajustado para .7z"*, mas `"Arquivo final:"` ainda mostra **`.tar.zst`**, o aviso `"Digite uma senha..."` (`passwordEmpty`) **não aparece**, e o botão **"Iniciar Processamento"** continua habilitado — só estourando erro após o clique.
  3. Se o usuário preencher apenas o 1º campo de senha e deixar `"Confirme a senha"` em branco (no Avançado ou `.zip`), `passwordsMismatch` continua `false` (pois exige `passwordConfirm.length > 0`), nenhum erro aparece na tela, e o botão **"Iniciar Processamento"** fica desabilitado silenciosamente sem explicar o motivo.
- 🔴 **Campos de senha sem botão Mostrar/Ocultar (`Eye`/`EyeOff`) (`OutputTab.tsx:761-783`):** Alto risco de criptografar pacotes AES-256 com erro de digitação (Caps Lock ligado ou tecla trocada) sem poder conferir visualmente.
- 🟠 **Conflito silencioso em `.zip` + senha (`OutputTab.tsx:679`, `742-744`):** O badge exibe `AES-256` mesmo quando `"Compatibilidade universal (.zip)"` está marcado. ZIP com criptografia AES-256 **não abre nativamente no Windows Explorer padrão**, contradizendo a promessa de compatibilidade universal — falta deixar explícito qual método de criptografia está sendo usado ou avisar sobre essa limitação.
- 🟠 **Lote somente com documentos + `"Manter arquivos separados"` sem atalho de correção (`OutputTab.tsx:449-459`):** O aviso amarelo informa que os documentos não serão comprimidos, mas não oferece um botão de 1 clique `"Empacotar tudo"` ali mesmo, e permite iniciar um processamento que apenas copia arquivos sem comprimir nada.
- 🟠 **Caminho da pasta de saída truncado sem tooltip (`OutputTab.tsx:579`, `SettingsTab.tsx:136`):** O `div` usa `truncate` sem `title={effectiveTargetDir}` (nem opção de colar caminho ou botão para abrir/verificar a pasta).
- 🟠 **Perda silenciosa de escolhas do Modo Avançado ao voltar para o Padrão (`OutputTab.tsx:228`):** Se o usuário escolheu `.7z (LZMA2)`, Zstd nível 12 ou threads manuais no Avançado e alternou para o Padrão, o pacote volta silenciosamente para `.tar.zst` nível 7 sem aviso visual.
- 🟡 **Slider Zstandard inconsistente e redundante (`OutputTab.tsx:1027-1131`):**
  - Acima do nível 11, o texto alerta `"Muito lento"`, mas a trilha continua cinza neutro (sem faixa âmbar/vermelha como no slider de Threads logo abaixo).
  - A mesma explicação de faixas/velocidades aparece repetida 4 vezes (cabeçalho, marcadores sob o slider, 6 cartões clicáveis e parágrafo inferior), inflando a altura da aba.

---

### 3. Aba Status / Resultado (`src/components/StatusTab.tsx` e `src/api.ts`)

- 🔴 **Impossível cancelar durante `"Empacotando e Finalizando..."` (`StatusTab.tsx:209`):** O botão **"Cancelar"** só é renderizado quando `stage === "media"`. Em empacotamentos longos (ex.: vários GB em Zstd nível 19 ou LZMA2 nível 9), o usuário fica preso sem botão de cancelamento.
- 🔴 **Avisos importantes do backend (`item.warning`) são descartados na UI (`api.ts:414`, `StatusTab.tsx:505-599`):** `api.ts` popula `warning` para itens `optimized` (ex.: *"Extensão alterada para .mkv para preservar legendas em bitmap ou anexos"* e *"Capa não pôde ser mantida"* no Opus), mas `StatusTab.tsx` **nunca renderiza `item.warning`** — apenas `item.errorDetail`. O usuário nunca vê esses avisos.
- 🟠 **Progresso de `"Arquivo atual"` salta caoticamente em processamento paralelo (`StatusTab.tsx:194-198`, `287-309`):** Como imagens e áudios rodam em paralelo (`cpus / 2`), o rótulo e a barra secundária saltam entre múltiplos arquivos simultâneos a cada evento, passando impressão de instabilidade.
  - *Sugestão:* Exibir lista compacta dos arquivos ativos em paralelo (ou indicar `"Processando N arquivos em paralelo"`).
- 🟠 **Lista de resultados sem filtros, busca ou ação por arquivo (`StatusTab.tsx:494-625`):** Em lotes grandes com poucas falhas misturadas entre centenas de sucessos, falta filtro rápido (`Todos`, `Otimizados`, `Mantidos`, `Falhas`), busca por nome e botão para revelar o arquivo específico no Explorer.
- 🟠 **`"Novo Lote"` limpa tudo imediatamente sem confirmação (`StatusTab.tsx:433-440`):** Fica lado a lado com `"Voltar para Entrada"` com exatamente o mesmo peso visual. Um clique acidental apaga resultados, estatísticas e toda a fila antes de o usuário revisar erros ou abrir a pasta.
- 🟡 **Card `"Economia Total"` sempre verde mesmo em `0%` (`StatusTab.tsx:467-476`):** Quando o resultado é `0% (Originais mantidos)`, o destaque verde esmeralda (`bg-emerald-500/10 text-emerald-600`) contraria a linguagem visual de alerta usada na aba Mídia.
- 🟡 **Modal de Log de Erros (`StatusTab.tsx:628-655`) não fecha com `Esc` e o botão `X` não tem `aria-label`.**

---

### 4. Aba Configurações (`src/components/SettingsTab.tsx`) e Log de Erros (`src/components/ErrorLogPanel.tsx`)

- 🟠 **Botão `"Aviso Ativo"` / `"Reativar Aviso"` ambíguo (`SettingsTab.tsx:182-194`):** Um botão escrito `"Aviso Ativo"` não deixa intuitivo que clicá-lo vai *desativar* o aviso. Um switch/checkbox rotulado pela ação (`"Mostrar aviso antes da otimização"`) é muito mais claro.
- 🟠 **Falta seção `"Restaurar dicas e avisos"` (`SettingsTab.tsx`):** Não há onde reativar dicas dispensadas com `"Não mostrar novamente"` (como a dica de GPU H.265) nem escolher preferências persistentes úteis (ex.: iniciar no Modo Avançado).
- 🟡 **`"Limpar"` no Log de Erros sem confirmação nem feedback (`ErrorLogPanel.tsx:108-116`):** Apaga o histórico de diagnóstico imediatamente sem confirmação ou toast `"Log limpo"`.
- 🟡 **Caminho da Pasta de Saída Padrão truncado sem `title` (`SettingsTab.tsx:136`).**

---

### 5. Aba Sobre (`src/components/AboutTab.tsx`)

- 🟢 **Ícone de café duplicado no botão Ko-fi (`AboutTab.tsx:83-84`):** Renderiza `<Coffee />` seguido do texto `"☕ Apoiar o OmegaCompress no Ko-fi"`, mostrando duas xícaras lado a lado.
- 🟢 **Esqueleto de Feedback totalmente desabilitado (`AboutTab.tsx:210-276`):** Como destacado na Parte 1, controles travados com `cursor-not-allowed` parecem bug/recurso quebrado em vez de um canal real offline (ex.: copiar texto estruturado ou abrir `mailto:` / página de issues).

---

### 6. Visualizador de Pacotes (`src/components/ArchiveViewerWindow.tsx` & `src/components/ArchiveBrowser.tsx`)

- 🔴 **Progresso de extração quase invisível e sem botão de Cancelar (`ArchiveBrowser.tsx:877-888`, `ArchiveViewerWindow.tsx:485-525`):** Durante extrações pesadas, a única indicação é uma linha de `4px` (`h-1`) sem percentual textual, sem nome do arquivo sendo extraído e sem forma de cancelar.
- 🔴 **Botão `"Selecionar Pacote"` / `"Abrir Outro"` duplicado na mesma tela (`ArchiveViewerWindow.tsx:428-437` e `ArchiveBrowser.tsx:554-565`):** Aparece em verde no cabeçalho da janela e repete quase igual logo abaixo no cabeçalho interno do `ArchiveBrowser`.
- 🟠 **Falta de atalhos de teclado e botão `"Atualizar"` em um explorador de arquivos (`ArchiveBrowser.tsx`):** Usuários de Windows/7-Zip esperam `Backspace` / `Alt+←` (voltar), `Enter` (abrir pasta/pacote/preview), `Ctrl+A` (selecionar todos), `F5` / botão Atualizar (recarregar diretório após criar/mover arquivos fora do app) e `Esc` no modal de senha.
- 🟠 **`"Extrair Tudo Aqui"` ambíguo quanto à criação de subpasta (`ArchiveBrowser.tsx:775-783`):** Não informa previamente se vai extrair diretamente na pasta atual (risco de espalhar dezenas de arquivos no Desktop) ou em uma subpasta dedicada com o nome do pacote.
- 🟠 **Sem busca/filtro dentro de pacotes ou pastas (`ArchiveBrowser.tsx`):** Difícil localizar um arquivo específico dentro de pacotes grandes ou diretórios cheios.
- 🟠 **`"Compactar Selecionados"` sem confirmação visual (`ArchiveViewerWindow.tsx:558-560`):** Dispara `sendPathsToCompressor(paths)` silenciosamente; se a janela principal estiver minimizada ou atrás, o usuário não recebe feedback (`"X itens enviados para o Compressor"`).
- 🟡 **Drag-and-drop no Visualizador descarta múltiplos itens sem avisar (`ArchiveViewerWindow.tsx:291`):** Usa apenas `payload.paths[0]`.
- 🟡 **Modal de senha do pacote (`ArchiveBrowser.tsx:1096-1153`):** Não mostra o nome do arquivo sendo desbloqueado, não tem botão Mostrar/Ocultar senha, não fecha com `Esc` e desabilita `"Desbloquear"` apenas para string vazia sem feedback de carregamento enquanto `7z` testa a senha.

---

### 7. Navegação Global, Barra Inferior e Modais (`src/App.tsx`, `EstimationBar.tsx`, `LossyWarningModal.tsx`)

- 🔴 **Contraste/inconsistência do alerta `0%` entre `MediaTab`, `EstimationBar` e Barra Inferior (`App.tsx:1492-1512`, `EstimationBar.tsx:38-46`):** Na aba Mídia o `0%` aparece em vermelho (`0% · sem ganho`), mas logo abaixo na `EstimationBar` e no rodapé fixo o mesmo lote exibe `(-0%)` em **verde esmeralda**. Além disso, `EstimationBar.tsx:88` calcula o `%` individual usando `max_bytes`, divergindo pontualmente da exibição de faixa.
- 🟠 **Botão `"Iniciar Processamento"` desabilitado sem explicação (`App.tsx:1544-1554`):** Quando `canStart` é `false` (ex.: confirmação de senha pendente, fila vazia ou análise em andamento), não há tooltip nem mensagem explicando o que falta para liberar o botão.
- 🟠 **Modal `"Substituir Arquivos Originais?"` genérico demais (`App.tsx:1578-1618`):** Não informa **quantos arquivos** serão movidos para a Lixeira nem distingue se o modo é pacote único ou arquivos separados; também não fecha com `Esc` nem clique no fundo.
- 🟡 **Ícones Lucide declarados mas substituídos por emojis nas abas (`App.tsx:1170-1184`, `1315`):** `tabs` instancia `Icon: FolderInput/Film/Save/...` e nunca os usa, renderizando emojis (`📥`, `🎛️`, `💾`, `📊`, `⚙️`, `ℹ️`) que variam visualmente entre versões do Windows e destoam do resto da interface baseada em Lucide.
- 🟡 **Fluxo obrigatório por 3 abas mesmo ao repetir lotes (`App.tsx:1516-1554`):** Em `Entrada` e `Mídia`, o rodapé só avança aba por aba; usuários recorrentes que já deixaram suas preferências definidas apreciariam um atalho secundário `"Iniciar com configurações atuais"`.

---

## Top 10 Prioridades Consolidadas (App Inteiro)

1. **Corrigir validação e preview de senha no Modo Padrão + confirmação vazia** (`api.ts:432`, `OutputTab.tsx:230-238`, `App.tsx:1101-1108`) + adicionar botão **Mostrar/Ocultar senha**.
2. **Corrigir progresso voltando para `0%` no VBR 2-pass** (`anti_inflation.rs`) + ajustar peso de ETA (`eta.ts`).
3. **Exibir `item.warning` na aba Status** (`StatusTab.tsx`, ex.: troca para `.mkv` e aviso de capa perdida no Opus).
4. **Permitir cancelar empacotamento (`StatusTab`) e extração (`ArchiveViewerWindow`)**, com progresso numérico legível na extração.
5. **Corrigir `selectedForRemoval` fantasma + clarificar seleção vs. compressão na aba Entrada** (`EntryTab.tsx`).
6. **Tornar GIF → AVIF animado opt-in (ou avisar sobre compatibilidade)** (`MediaTab.tsx` / `estimate.rs`).
7. **Sincronizar o alerta vermelho de `0%`** também na `EstimationBar`, no rodapé fixo (`App.tsx`) e no card `Economia Total` (`StatusTab.tsx`), reservando vermelho para "sem ganho" e âmbar para extremos.
8. **Sinalizar claramente quando `fileOverrides` e ajustes avançados de Saída estão suspensos no Modo Padrão** (`MediaTab.tsx`, `OutputTab.tsx`).
9. **Remover botão duplicado no Visualizador de Pacotes e adicionar atalhos de teclado + busca/refresh** (`ArchiveViewerWindow.tsx`, `ArchiveBrowser.tsx`).
10. **Padronizar acessibilidade global:** `Esc` e focus trap em todos os modais, `:focus-visible` nos sliders `.range-zone-slider`, confirmação/`Desfazer` em ações destrutivas (`Limpar Lista`, `Novo Lote`, `Restaurar todos`) e controle `"Restaurar dicas e avisos"` em Configurações.

> **Status após correções finais de consistência (19/11/2026):**
> - **Resolvidos:** item **1** (bug do Modo Padrão permitindo iniciar pacote com senha em branco gerando `.tar.zst` sem senha corrigido em `resolveEffectivePackFormat`), item **2** (progresso contínuo `0–50%` e `50–100%` no VBR 2-pass em `anti_inflation.rs` + peso `1.65x` em `eta.ts`), item **3** (`item.warning` em `StatusTab.tsx`), item **4 parcial** (cancelamento durante empacotamento em `pack.rs`/`destination.rs`/`StatusTab.tsx`), item **5 parcial** (`selectedForRemoval` limpo em `EntryTab.tsx`), item **9 parcial** (botão duplicado removido de `ArchiveViewerWindow.tsx`). Também restaurada a opção interativa de exclusão permanente quando a Lixeira falha (`TrashUnavailable`), corrigida a prévia de extensão `.zst` para arquivo único de mídia e integrado o controle estrito de metadados dentro de `MediaTab.tsx` com whitelist de tags técnicas de muxers.
> - **Pendências daquela rodada, tratadas na Parte 5:** atalhos de teclado e busca, cancelamento de extração, visibilidade da senha, destaque de estimativa sem ganho e acessibilidade dos diálogos.

---

## Parte 3 — Revisão complementar da v0.6.0 (19/11/2026)

Revisão do código do compressor e do Visualizador de Pacotes, com inspeção da interface no Windows. O problema de correção de caminho foi reproduzido na interface. Os demais achados abaixo foram identificados pelos fluxos de código.

### Prioridade alta — Preservação dos arquivos e confiança no resultado

- **Publicar o pacote antes de mover os originais para a Lixeira** (`src-tauri/src/archive/destination.rs:599–613`). Em **Substituir originais** com pacote único, o app envia os originais à Lixeira antes de renomear o pacote temporário para o nome final. Se um dos arquivos falhar no meio, os anteriores já podem ter saído da origem e o código remove o pacote temporário. Publicar e validar o pacote primeiro. Se a etapa de substituição ficar incompleta, informar o caminho do pacote e quais originais foram movidos ou ficaram onde estavam.
- **Oferecer uma escolha para conflitos ao extrair para uma pasta existente** (`src/components/ArchiveBrowser.tsx:432`, `src-tauri/src/archive/browser.rs:503`, `:627`). Na extração de itens selecionados, o destino escolhido é usado diretamente e o 7-Zip roda com `-y`. Arquivos existentes com o mesmo caminho podem ser sobrescritos sem aviso. Usar uma opção que preserve o existente por padrão e apresentar **Manter ambos**, **Pular** ou **Substituir** quando houver conflito.
- **Manter o resultado vinculado às opções do lote concluído** (`src/App.tsx:1404–1420`, `src/components/StatusTab.tsx:120–127`). Se o usuário gerar um pacote, voltar à aba Saída e escolher arquivos separados para o próximo lote, o resultado anterior pode passar a exibir a soma dos tamanhos individuais no lugar do tamanho real do pacote. A ação **Abrir Pacote** também consulta a senha que está no formulário atual. Usar os dados da execução concluída para o resumo e pedir a senha no visualizador quando ela for necessária.
- **Distinguir conclusão parcial de sucesso integral** (`src/App.tsx:849`, `:1232–1236`, `src/components/StatusTab.tsx:353–373`). Quando a etapa de saída termina, o cabeçalho fica verde com **Concluído** mesmo com falhas individuais de conversão. A contagem de falhas aparece só no resumo da aba Status. Mostrar **Concluído com falhas** no cabeçalho e na aba Status, com a contagem e a indicação de quais originais foram usados na saída.

### Prioridade média — Entrada, estimativa e retorno de erros

- **Preservar a estratégia de saída escolhida ao adicionar documentos** (`src/App.tsx:507–516`, `:597–601`). Adicionar qualquer item classificado como `Other` ativa o empacotamento automaticamente. Se a opção era **Renomear com _omega**, a inclusão também troca o destino para **Pasta escolhida**. Sugerir **Empacotar tudo** na Entrada e deixar a mudança sob controle do usuário depois de uma escolha explícita.
- **Informar o que aconteceu com arquivos enviados enquanto o compressor está ocupado** (`src/App.tsx:647–651`, `:672–680`, `src-tauri/src/lib.rs:569–588`). O compressor descarta envios do visualizador durante um lote e descarta arquivos soltos durante a análise da fila. Durante a análise, a interface ainda pode mostrar o convite para soltar. Aceitar esses arquivos para o próximo lote ou informar de imediato que eles ficaram fora da fila e quando tentar novamente.
- **Manter os arquivos legíveis quando uma pasta tem itens inacessíveis** (`src-tauri/src/lib.rs:598–660`). Um caminho cuja leitura de metadados falha é pulado sem aviso, enquanto uma falha na varredura de uma subpasta interrompe a importação daquela seleção inteira. Importar o que estiver acessível e mostrar um resumo dos itens ignorados com o motivo e uma forma de consultar os caminhos.
- **Identificar o que a estimativa realmente mede** (`src/api.ts:345–376`, `src/App.tsx:485–491`, `:1483–1510`). O rodapé usa **Estimativa Final** mesmo ao empacotar, mas o cálculo soma tamanhos estimados de mídia e tamanhos originais dos demais itens, sem calcular o efeito do ZIP, 7z ou Zstd. Se o cálculo falhar, o total de entrada aparece no mesmo lugar. Em modo pacote, mostrar **Estimativa antes do empacotamento**. Se o cálculo falhar, mostrar **Estimativa indisponível**.
- **Distinguir o tempo do lote do tempo da etapa** (`src/App.tsx:825–827`, `src/components/StatusTab.tsx:94–105`). O relógio **Tempo decorrido** volta a zero quando passa da otimização ao empacotamento e o resumo final volta a usar o tempo total. Manter o tempo do lote contínuo ou rotular o relógio como **Tempo nesta etapa**.
- **Manter o endereço digitado quando a navegação falha** (`src/components/ArchiveBrowser.tsx:615–630`, `:738–742`, `src/components/ArchiveViewerWindow.tsx:132–151`). No visualizador, digitar um caminho inexistente e clicar em **Ir** exibe o erro e fecha o campo. Ao reabri-lo, o valor volta ao diretório anterior, exigindo colar ou digitar o caminho de novo para corrigir um caractere. Manter o campo e o texto digitado, com erro junto ao campo, até a navegação ter sucesso ou o usuário cancelar.

### Acessibilidade transversal

- **Expor estados dinâmicos a leitores de tela** (`src/App.tsx:1220–1272`, `:1298–1324`, `src/components/StatusTab.tsx:271–311`). A aba ativa é indicada pelo estilo visual, as barras de progresso são elementos visuais e o aviso de conclusão aparece sem uma região de anúncio. Expor a aba ativa e o valor do progresso à tecnologia assistiva e anunciar mudanças de etapa, conclusão e falha sem ler cada atualização percentual.
- **Associar as dicas aos controles que elas descrevem** (`src/components/HoverTooltip.tsx:72–93`). O componente já reage ao foco quando o conteúdo interno é focável, mas as dicas com ícone informativo estático ficam fora da navegação por teclado, e `role="tooltip"` está sem vínculo com o controle. Tornar focáveis os acionadores avulsos e associar a descrição com `aria-describedby`.

---

## Parte 4 — Verificação geral do frontend e do backend (19/11/2026)

Revisão feita após os ajustes da Parte 3. Na rodada de diagnóstico, o build de produção do frontend concluiu e os 65 testes Rust passaram. A verificação manual usou o executável local v0.6.0 no Windows e arquivos temporários.

Os ajustes desta parte foram aplicados após a revisão. Na substituição de arquivos separados, o app preserva o original em caso de falha da Lixeira e informa a pasta de recuperação quando necessário. O modo estrito confere as tags que o FFprobe expõe. O cache do Visualizador guarda um TAR por vez até o limite de 4 GiB.

### Frontend — Reproduzido na interface

1. **O resultado esconde quando o pacote fica maior.** Dois documentos de 1 B viraram um `.tar.zst` de 101 B. O resumo mostrou **0% (Originais mantidos)**, embora tenham sido acrescentados 99 B ao tamanho da saída. O cálculo zera qualquer economia negativa. Mostrar **Aumento de 99 B** nesse caso e reservar **Originais mantidos** para os estados de arquivo que realmente significam isso. É um erro no valor informado, além do alerta de cor já registrado na Parte 2. (`src/components/StatusTab.tsx:126–128`, `:489–498`)
2. **O Visualizador confunde espaço no TAR com tamanho comprimido no TAR.ZST.** No mesmo pacote de 101 B, cada entrada de 1 B apareceu como **512 B (+51100,0%)** na coluna **Tamanho Comprimido**. A listagem vem do TAR intermediário e mede seus blocos, enquanto o Zstd comprime o contêiner inteiro. Mostrar o tamanho comprimido no nível do pacote e **—** por entrada quando o tamanho individual não estiver disponível. (`src-tauri/src/archive/browser.rs:337–342`, `src/components/ArchiveBrowser.tsx:1007–1010`, `:1062–1065`)
3. **A extração anuncia sucesso quando todos os itens foram pulados.** Selecionei um arquivo já existente, usei **Pular** e confirmei pelo SHA-256 que o destino foi preservado. Nenhum novo arquivo apareceu, mas o visualizador disse **Itens selecionados extraídos para...**. Retornar o resultado efetivo da extração e informar quantos itens foram extraídos, renomeados ou pulados. Quando todos forem pulados, explicitar **0 extraídos**. (`src-tauri/src/archive/browser.rs:639–672`, `src/components/ArchiveViewerWindow.tsx:502–516`)

### Frontend — Achados na leitura do código

4. **Alta — A promessa de excluir metadados pode ser descumprida sem aviso.** A interface diz que tags originais serão apagadas. Se a conversão falhar, ficar maior ou for pulada para um formato que o app preserva, a saída ainda pode conter os metadados originais, inclusive quando o arquivo vai para um pacote. Informar por item se a remoção foi aplicada. Para uso de privacidade, oferecer uma forma de exigir remoção verificada antes de incluir o arquivo. (`src/components/MediaTab.tsx:2437–2438`, `src-tauri/src/media/anti_inflation.rs:928–948`, `:1057–1099`, `:1186–1195`, `src/api.ts:447–454`)
5. **Alta — “AVIF Lossless” usa conversão com perdas para GIF animado.** O caminho de animação usa CRF 12 quando `avif_lossless` está ativo, converte para `yuv420p` e ajusta dimensões ímpares. A trava de tamanho pode aceitar esse arquivo. Impedir essa combinação com uma explicação ou disponibilizar um caminho realmente sem perdas, validado quadro a quadro. Este ponto é diferente da compatibilidade de AVIF animado já registrada na Parte 1. (`src/components/MediaTab.tsx:1298–1316`, `src-tauri/src/media/anti_inflation.rs:1101–1111`, `src-tauri/src/media/encoder.rs:1092–1140`)
6. **Alta — A fila pode mudar entre a abertura do aviso e a confirmação de substituição.** O envio pelo Visualizador ou por outra invocação do app é aceito enquanto o lote ainda está no diálogo, pois o bloqueio depende de `isRunning`. A confirmação inicia com o estado atual. Fixar a lista e o destino no momento em que a confirmação é apresentada, ou invalidar a confirmação se mudarem. (`src/App.tsx:534–551`, `:661–665`, `:1086–1093`, `:1655–1685`)
7. **Média — A confirmação do nome do pacote diverge do nome que será gravado.** A prévia acrescenta uma extensão ao texto digitado. O backend remove extensões já informadas, pode inserir a extensão da mídia no `.zst` de arquivo único e acrescenta um sufixo se o destino já existir. Validar que o campo contém um nome de arquivo válido no Windows e compartilhar a regra de nome entre a prévia e a gravação. A validação no Rust deve manter o pacote dentro da pasta escolhida. (`src/components/OutputTab.tsx:629–654`, `src-tauri/src/archive/destination.rs:512–576`)
8. **Média — A janela de senha pode fechar sem confirmar a senha nem retomar a ação.** Algumas listagens, como ZIP com AES, permitem ler o índice sem a senha. Confirmei isso com o 7-Zip do projeto e um ZIP de teste. Se a senha for pedida ao extrair ou pré-visualizar, o botão **Desbloquear** só repete a listagem. Ela pode ter sucesso mesmo com senha incorreta, e a extração ou prévia não é retomada. Validar no contexto da ação pendente e retomar a mesma ação, preservando seleção, destino e política de conflitos. (`src/components/ArchiveViewerWindow.tsx:156–184`, `:468–474`, `:484–536`)

### Backend — Integridade, concorrência e diagnóstico

9. **Alta — A substituição de arquivos separados ainda pode deixar operações pela metade.** O backend move o original para a Lixeira ou o exclui antes de publicar a saída individual. Uma falha na gravação deixa o original fora do caminho esperado. Se itens anteriores já tiverem sido gravados, o retorno por erro perde seus resultados. A tentativa de continuar após falha da Lixeira infere o caminho pelo nome esperado, o que falha quando a saída tem a mesma extensão e pode apontar para outro arquivo em caso de colisão. Registrar o caminho efetivo e o estado de cada item, preparar a saída antes de tocar no original e implementar recuperação específica para a substituição no mesmo caminho. (`src-tauri/src/archive/destination.rs:322–409`, `src/App.tsx:875–894`, `:1703–1732`)
10. **Alta — O original pode mudar entre conversão e substituição.** A análise, a conversão e a remoção operam pelo mesmo caminho em momentos diferentes. A etapa que manda o original à Lixeira não confirma que ele continua sendo o arquivo que foi processado. Uma edição ou troca do arquivo durante um lote longo pode colocar uma versão mais recente na Lixeira. Conferir a identidade e a alteração do arquivo antes de qualquer remoção. Em caso de divergência, manter o original e relatar a saída já produzida. (`src-tauri/src/media/probe.rs:635–662`, `src-tauri/src/archive/destination.rs:147–164`, `:394–395`, `:633–650`)
11. **Alta — A leitura de saída do 7-Zip pode gerar um panic com texto UTF-8.** Compactação, verificação e extração limitam a cauda de `stdout` cortando uma `String` em um índice calculado em bytes. Se o corte cair no meio de um caractere, Rust aborta essa tarefa. Guardar a cauda em bytes com limite ou ajustar o corte para um limite de caractere. Testar saída extensa com nomes acentuados. (`src-tauri/src/archive/pack.rs:322–339`, `src-tauri/src/archive/browser.rs:571–588`)
12. **Alta — A falha ao registrar o progresso pode travar a tela do lote.** Os dois fluxos principais já mudaram o estado para **Processando** quando fazem `await` da inscrição de progresso, fora do bloco que trata erro. Se a camada Tauri rejeitar a inscrição, a etapa não começa e a tela pode ficar marcada como ocupada. Acompanhar o registro dentro do tratamento de erros ou permitir que a operação prossiga sem progresso. (`src/App.tsx:843–862`, `:929–983`)
13. **Média — As duas janelas recebem o progresso uma da outra.** Compactação e extração emitem globalmente o mesmo evento `archive-progress`, com apenas o percentual. Se ambas estiverem ocupadas, o progresso da extração pode alterar a barra e o ETA do compressor, e vice-versa. Destinar o evento à janela de origem e associá-lo à operação correspondente. (`src-tauri/src/archive/destination.rs:697–701`, `src-tauri/src/archive/browser.rs:655–665`, `src/App.tsx:852–854`, `src/components/ArchiveViewerWindow.tsx:249–253`)
14. **Média — Abrir ou pré-visualizar um TAR.ZST grande pode recriar o TAR inteiro a cada ação.** A listagem expande o contêiner em um temporário. A prévia ou a extração repete essa etapa, mesmo para um único item. Isso aumenta espera e uso de disco mesmo para um arquivo pequeno. Reaproveitar o TAR durante a sessão, com limite de espaço e invalidação se o pacote mudar, ou usar um caminho de leitura que dispense materializar o contêiner para cada operação. (`src-tauri/src/archive/browser.rs:267–319`, `:337–342`, `:507–516`, `:680–705`)
15. **Média — “Limpar” o log deixa a cópia rotacionada.** A rotação conserva `omegacompress_errors.old.log`, e o comando de limpeza só zera o log atual. Os caminhos e detalhes históricos continuam no disco, enquanto a interface passa a mostrar um log vazio. Limpar os dois arquivos sob o mesmo bloqueio ou explicitar na interface o alcance da ação. (`src-tauri/src/error_log.rs:104–106`, `:148–162`, `:189–199`)
16. **Média — Documentos comuns geram ruído no log de diagnóstico.** Todos os itens passam pelo `ffprobe`, e um retorno diferente de zero é registrado como aviso antes de o documento ser tratado como `Other`. O PDF de teste do repositório retornou código 1 no binário incluído, embora seja uma entrada normal de empacotamento. Tratar formatos documentais conhecidos sem emitir erro de mídia e manter o diagnóstico quando uma extensão de mídia falhar. (`src-tauri/src/media/probe.rs:635–688`, `src/App.tsx:590–608`)
17. **Média — Abrir arquivos por outra instância pode falhar silenciosamente.** O segundo processo encerra após conectar à porta local, sem confirmar se o envio foi recebido, e ignora erros de escrita. Uma porta ocupada por outro processo ou uma falha de entrega pode deixar o usuário sem janela nova e sem os arquivos na fila. Usar encaminhamento com confirmação de recebimento, ou a integração de instância única da plataforma. (`src-tauri/src/lib.rs:775–802`, `:848–874`)
18. **Média — A análise de mídia pode prender toda a importação.** A fila aguarda o `ffprobe` arquivo por arquivo e o comando não tem limite de espera nem cancelamento. Um arquivo em unidade lenta ou um processo que não responde pode deixar a tela em **Analisando** e bloquear os itens seguintes. Adotar cancelamento e controle de espera para a análise, com opção de ignorar o item e diagnóstico explícito. (`src/App.tsx:573–615`, `src-tauri/src/media/probe.rs:649–671`)
19. **Média — A limpeza esquece temporários que não conseguiu remover.** O registro de mídia é esvaziado antes de a remoção ser confirmada. Se o arquivo ainda estiver bloqueado ou a unidade estiver temporariamente indisponível, a limpeza seguinte já não tem o caminho para tentar de novo. Preservar os caminhos com falha no registro até confirmar a remoção e registrar o erro para diagnóstico. (`src-tauri/src/media/anti_inflation.rs:90–120`)

## Parte 5 — Melhorias locais no Windows (22/11/2026)

- Os cartões de mídia e o empacotamento mostram **Restaurar padrões** quando há ajustes para repor. A opção geral restaura preferências, destino e avisos após confirmação e preserva a fila.
- O Visualizador tem filtro por nome, atualização e atalhos de teclado. A extração mostra o percentual e pode ser cancelada durante a preparação. Os arquivos são extraídos temporariamente e só seguem para o destino após a preparação terminar. O aviso de finalização impede cancelar durante a gravação dos arquivos.
- Os campos de senha permitem mostrar e ocultar o valor. A saída explica a confirmação faltante e o suporte necessário para abrir ZIPs protegidos por AES-256. Os diálogos contêm o foco e fecham com Esc quando a ação pode ser cancelada.
- Entrada e Status oferecem busca. Entrada ganhou seleção de remoção separada das caixas de compressão e ações em lote. Status oferece filtros, acesso ao arquivo final e indicação de quantos arquivos estão processando em paralelo. Limpar a fila, iniciar novo lote, apagar o log e restaurar ajustes em massa pedem confirmação.
- A estimativa destaca lotes e arquivos sem ganho. Mídia avisa sobre compatibilidade do AVIF animado, sinaliza quando ajustes por arquivo estão pausados e usa escala logarítmica para vídeo em VBR. Os rótulos de velocidade descrevem prioridades de compressão.
- A aba Sobre permite copiar um modelo ou o texto preenchido de feedback. Os campos funcionam localmente.
- A calibração da estimativa inicial de tempo do AV1 por CPU continua dependendo de medições com lotes longos.

## Parte 6 — Testes de interação na build local do Windows (24/11/2026)

Testei o executável do atalho local com perfil WebView2 isolado. Usei cópias de `1.1-MB-1.jpg`, `sample-5.png`, `file_example_WAV_2MG.wav` e `dllme.txt`, um clipe de 2 segundos a partir de `sample-10s-360p.webm` e outro de 12 segundos a partir de `video-20mb-30s.mp4`. As 21 verificações automatizadas exercitaram ponteiro e teclado na interface. A fila foi carregada pela entrada de caminhos do app. Dezoito verificações passaram e três reproduziram problemas de teclado. As capturas e os resultados ficaram em `src-tauri/target/qa0028`.

### Problemas reproduzidos

Os seis achados abaixo receberam correções na revisão `CODEX-0039`. O Esc continua no diálogo ativo, as setas movem o foco entre formatos, e dicas abertas pelo ponteiro podem ser dispensadas com o teclado. O editor mostra que a ordenação agrupada vale dentro de cada bloco. Status distingue conversões sem redução, e os percentuais acompanham a ordem dos tamanhos correspondentes. Estimativas com possibilidade de aumento recebem destaque em âmbar.

1. **Esc fecha os dois diálogos quando se cancela o reset por arquivo.** Em **Mídia → Editar por arquivo → Personalizar → Restaurar todos**, um toque em Esc fechou tanto a confirmação quanto o editor. O listener do editor reage no documento sem verificar se a confirmação é o diálogo ativo. A confirmação deve fechar e devolver o foco ao botão **Restaurar todos**. [PerFileMediaEditorModal.tsx](../src/components/PerFileMediaEditorModal.tsx#L153)
2. **As setas não navegam na lista de formatos.** A lista de imagem abre com Enter, mas a seta para baixo deixa o foco no botão AVIF. Foi possível alcançar as opções com Tab. Esc fechou a lista. O seletor já usa `listbox` e `option`, e o tratamento atual considera apenas Esc. [MediaTab.tsx](../src/components/MediaTab.tsx#L257)
3. **Esc não dispensa dicas abertas pelo ponteiro quando outro controle tem foco.** A dica do cabeçalho de Mídia estava invisível após cerca de 505 ms e visível após cerca de 835 ms. Com foco no seletor de modo, Esc deixou a dica aberta até mover o ponteiro. O tratamento fica no próprio acionador da dica. [HoverTooltip.tsx](../src/components/HoverTooltip.tsx#L114)
4. **A ordenação por tamanho parece inoperante com o agrupamento padrão.** No editor de Mídia, JPG e PNG continuaram na mesma ordem ao inverter **Tamanho**. O agrupamento ativado por padrão também separa por extensão dentro de **Imagem**. Ao desmarcar **Separar por tipo de arquivo**, nome, data e tamanho passaram a ordenar a lista inteira. Explicitar que a ordem se aplica dentro de cada grupo evita que o botão pareça quebrado. [PerFileMediaEditorModal.tsx](../src/components/PerFileMediaEditorModal.tsx#L194)
5. **O resumo chama de otimizado um arquivo que aumentou.** O lote mostrou **2 otimizado(s)**, embora o JPG de 1.201.461 bytes tenha virado um PNG de 3.078.103 bytes e a própria linha o tenha marcado como **Convertido**. A contagem do resumo usa o status interno, enquanto a linha também compara os tamanhos. [StatusTab.tsx](../src/components/StatusTab.tsx#L166)
6. **A estimativa de um lote que pode crescer fica verde e inverte os extremos percentuais.** No mesmo lote, o rodapé exibiu `2.6 MB – 8.0 MB (+91.0% a -38.6%)`, sobre `4.2 MB` de entrada. A cor verde incluiu o cenário de aumento e o percentual positivo apareceu antes do negativo, na ordem inversa dos tamanhos correspondentes. O resultado de cerca de 4,4 MB ficou dentro da estimativa. [App.tsx](../src/App.tsx#L2534)

### Combinações validadas

- A posição horizontal do cabeçalho e do primeiro cartão de Mídia se manteve ao reduzir a área de 1.100 × 1.500 para 1.100 × 635, inclusive após ativar o Modo Avançado. Tema, idioma e escala preservaram a fila. A edição individual em Modo Padrão exibiu a taxa média original. A troca para **Manter original** preservou o estado do botão de reset, e o reset de Imagem manteve intacto o ajuste de VBR de Vídeo.
- Em AV1 por CPU, a edição manual de 550 kbps, os botões de 50 kbps e a opção **2 passagens** funcionaram. Alternar qualidade constante e VBR preservou o valor e a escolha de passagens. HEVC bloqueou WebM. Em AV1 com WebM, AAC, MP3 e cópia de áudio ficaram indisponíveis. Trocar de WebM/AV1 para HEVC voltou o contêiner a Automático.
- No lote misto, o app gerou PNG e AV1/WebM, copiou o PNG marcado como exceção à regra global **Ignorar**, pulou o WAV e gravou só o TXT no ZIP com AES. As miniaturas apareceram em **Saída personalizada**. O estado **Solto** foi preservado ao alternar de Avançado para Padrão e voltar. Com a trava anti-inflação ativa, o mesmo JPG solicitado como PNG voltou como JPG com hash idêntico.
- O Visualizador rejeitou senha errada e extraiu o TXT com o mesmo hash após a senha correta. O aviso de conclusão pôde ser dispensado sem apagar a fila ou o resultado. Após reiniciar, modo, AV1/WebM e formato do pacote foram mantidos. A senha e os ajustes por arquivo ficaram restritos ao lote anterior.
- Durante AV1 por CPU em 2 passagens com uma thread, o X da janela permitiu continuar a compressão e, em seguida, interromper e fechar. A origem manteve o hash e o perfil de teste ficou sem mídia de saída parcial. A rodada cobriu clipes curtos por CPU e as restrições de combinação da interface.
