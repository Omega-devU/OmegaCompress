# Plano de Implementação — Redesenho da Saída Personalizada (Modo Avançado)

> **Status:** Pronto para execução (especificação aprovada pelo usuário em 24/11/2026).  
> **Origem:** Backlog [docs/backlog_melhorias.md](backlog_melhorias.md) · Estado base do código: `GEMINI-0015` (`npm run build` e 85 testes Rust passando).  
> **Escopo:** **Somente frontend** (`src/types.ts`, `src/utils/output.ts`, `src/components/OutputTab.tsx`, `src/components/PerFileOutputEditorModal.tsx`, `src/App.tsx`). O backend Rust (`src-tauri/src/archive/destination.rs`, `archive_groups`, `finalize_batch_output`, `StatusTab.tsx`) já suporta multipacotes, arquivos soltos, exclusões, níveis e senhas por pacote — **não precisa alterar Rust**, apenas garantir que o `OutputPlanSummary` continue alimentando `archive_groups` e `looseFiles` corretamente.

---

## 1. Problemas da implementação atual (que precisam ser eliminados)

1. Na aba `Saída e Compactação` (`OutputTab.tsx`):
   - A seção `"Personalizar Saída por Arquivo ou Tipo"` aparece mesmo sem `wantPack` ativo.
   - O botão `"1 pacote por tipo de mídia"` usa preenchimento roxo sólido mesmo quando inativo (parece já estar selecionado), não tem como desselecionar clicando nele e **muda de posição (direita → esquerda)** quando o resumo/botão `Limpar` aparece.
2. No modal (`PerFileOutputEditorModal.tsx`):
   - Parâmetros numéricos (ex.: nível `6`) aparecem sem rótulo/indicação do que são.
   - Há o rótulo errado `"Atalhos por tipo de imagem"` (não é só imagem, e sim tipo de arquivo/mídia).
   - Há excesso de controles simultâneos (atalhos por categoria + chips de extensão + barra de grupos + lista tudo ao mesmo tempo).

---

## 2. Requisitos exatos do usuário (especificação fechada)

1. **Quando aparece na aba `Saída e Compactação`:**
   - Exibir a seção **somente** quando `packConfig.mode === "advanced"` **E** `wantPack === true` (`Empacotar` selecionado).
   - Fora dessa condição (Modo Padrão ou `wantPack === false`), a seção não aparece e o comportamento efetivo é `Padrão` (sem aplicar regras customizadas).
2. **Duas opções fixas na aba `Saída e Compactação` (sem layout shift):**
   - **Opção 1 — `Padrão`:** tudo em um único pacote (igual ao comportamento padrão fora do menu). Selecionado por padrão.
   - **Opção 2 — `Personalizado`:** habilita saída personalizada.
   - **Regras de interação:**
     - Os dois botões ficam sempre em posição fixa (ex.: segmented control / 2 botões lado a lado com largura/alinhamento estáveis — nunca mudam de lado ao clicar).
     - Clicar em **`Padrão`** (ou desselecionar **`Personalizado`**) volta imediatamente para o padrão (um único pacote).
     - Quando **`Personalizado`** está selecionado, aparece o botão para abrir o modal/menu (ex.: **`Configurar arquivos e pacotes`**) em uma área fixa/previsível abaixo ou ao lado sem deslocar os botões de opção, mais um resumo compacto discreto quando houver customizações ativas.
3. **Dentro do menu/modal de Saída Personalizada:**
   - **Estado padrão inicial (nenhuma separação ativa):**
     - Todos os arquivos ficam mantidos normais em um único pacote (seguindo as configurações globais fora do menu).
     - Exibição em **lista vertical** embaixo para edição individual por arquivo (ex.: manter no pacote global, deixar separado/solto, colocar em pacote próprio ou tirar da saída).
     - **Todos os campos/parâmetros precisam ter rótulos explícitos** (ex.: `Nome do pacote`, `Formato`, `Nível`, `Senha`), nunca um `<input>` ou número solto sem legenda.
   - **Botões de separação (mutuamente exclusivos — só 1 ativo por vez, podendo clicar novamente para desativar e voltar à lista):**
     - **`Por tipo de arquivo`**: agrupa por categoria de arquivo (`Imagens`, `Vídeos`, `Áudios`, `Documentos` — usando a classificação real de `probe.category`).
     - **`Por extensão de arquivo`**: agrupa por extensão real dos arquivos presentes (`.jpg`, `.png`, `.mp4`, `.pdf`, etc.).
     - **Nunca exibir tipo e extensão ao mesmo tempo** (escolher um substitui o outro; desativar volta para a lista vertical padrão).
   - **Modo em blocos (quando `Por tipo de arquivo` ou `Por extensão de arquivo` está selecionado):**
     - Em vez da lista solta de todos os arquivos, a tela mostra **blocos** (um card por tipo ou por extensão, conforme o botão ativo).
     - Cada bloco tem um seletor claro entre 2 modos:
       - **`Global` (padrão do bloco):** segue as configurações globais definidas fora do menu (formato, nível, senha), mas **mantendo o pacote separado daquele bloco** (ex.: `Imagens.tar.zst`, `Videos.tar.zst`, ou `JPG.tar.zst`, `PDF.tar.zst`). Se o usuário mudar formato/nível/senha fora do menu, os blocos em `Global` acompanham automaticamente.
       - **`Personalizado`:** exibe controles bem rotulados para aquele bloco:
         - Modo do bloco: `Empacotar` (com `Nome do pacote`, `Formato`, `Nível`, `Criptografar / Senha` opcional), `Sem empacotar (soltos)` ou `Remover da saída`.
     - **Retirar arquivos individuais de um bloco:**
       - Em cada bloco há um botão/ação para abrir/expandir a lista de arquivos **dentro daquele bloco** (ex.: `Ver arquivos (N)` / `Selecionar arquivos`).
       - Dentro dessa lista do bloco, o usuário pode **tirar arquivos individualmente do bloco** (ex.: botão `Tirar do bloco`).
       - Os arquivos retirados de blocos aparecem em uma seção própria **fora dos blocos** (ex.: `"Fora dos blocos (edição manual)"`), onde cada arquivo pode ser editado manualmente (pacote próprio, solto, pacote principal ou remover da saída) ou **devolvido ao bloco** com 1 clique.
   - **Simplicidade:** evitar excesso de submenus, micro-controles ou texto técnico desnecessário; foco em clareza visual (ajuste fino de pastas/arquivos o usuário faz no gerenciador de arquivos).

---

## 3. Modelo de dados recomendado (`src/types.ts`)

Substituir/estender a modelagem atual (`OutputFileOverrides`) por uma configuração estruturada e fácil de serializar/resolver:

```ts
export type OutputSplitMode = "none" | "by_type" | "by_extension";

export type OutputBlockAction = "pack" | "loose" | "exclude";

export interface OutputBlockRule {
  /** "global" = gera pacote separado com o nome do bloco usando formato/nível/senha globais fora do menu.
   *  "custom" = usa action + customPack próprios do bloco. */
  mode: "global" | "custom";
  action: OutputBlockAction; // usado quando mode === "custom"
  customPack?: CustomPackSpec; // usado quando mode === "custom" && action === "pack"
}

export interface OutputAdvancedConfig {
  /** false = Padrão (1 pacote único); true = Personalizado */
  enabled: boolean;
  /** "none" = lista vertical padrão (tudo no pacote global + overrides individuais);
   *  "by_type" = blocos por tipo (Imagens, Vídeos, Áudios, Documentos);
   *  "by_extension" = blocos por extensão (.jpg, .pdf, etc.) */
  splitMode: OutputSplitMode;
  /** Regras por chave de bloco:
   *  - em "by_type": "Image" | "Video" | "Audio" | "Other"
   *  - em "by_extension": extensão normalizada sem ponto em minúsculas (ex.: "jpg", "png", "pdf", "sem_ext") */
  blockRules: Record<string, OutputBlockRule>;
  /** Caminhos retirados manualmente do seu bloco (quando splitMode !== "none") */
  detachedPaths: string[];
  /** Overrides individuais por arquivo:
   *  - quando splitMode === "none": aplica a qualquer arquivo da lista vertical
   *  - quando splitMode !== "none": aplica aos arquivos em detachedPaths */
  fileOverrides: OutputFileOverrides;
}
```

> **Dica de arquitetura:** manter `FileOutputAction`, `CustomPackSpec`, `FileOutputOverride` e `OutputFileOverrides` existentes para minimizar impacto e reaproveitar a tipagem já validada.

---

## 4. Resolução do plano (`src/utils/output.ts`)

Criar helper `defaultOutputAdvancedConfig(): OutputAdvancedConfig` e adaptar `summarizeOutputPlan(...)` para aceitar `advancedConfig: OutputAdvancedConfig` (em vez de apenas `overrides: OutputFileOverrides`):

1. **Guarda de ativação:**
   - Se `packConfig.mode !== "advanced"` ou `!wantPack` ou `!advancedConfig.enabled`, ignorar customizações e retornar exatamente o plano padrão (1 pacote principal com todos os arquivos).
2. **Quando `advancedConfig.enabled === true`:**
   - **`splitMode === "none"`:** comportamento idêntico ao atual com `advancedConfig.fileOverrides` (tudo sem override vai para `mainPackFiles` seguindo `packConfig` global; arquivos com override vão para `looseFiles`, `customGroups` ou `excludedFiles`).
   - **`splitMode === "by_type"` ou `"by_extension"`:**
     - Para cada arquivo `f`:
       - Se `advancedConfig.detachedPaths.includes(f.path)`: resolver usando `advancedConfig.fileOverrides[f.path]` (se não tiver override específico ainda, default razoável: `"loose"` ou `"main_pack"` — recomendável default `"loose"` ou `"global"` explícito no card fora do bloco para o usuário escolher na hora; se escolher `"main_pack"`, vai para `mainPackFiles`; se `"custom_pack"`, vai para `customGroups`; se `"exclude"`, vai para `excludedFiles`).
       - Caso contrário, obter a chave do bloco (`getBlockKey(f, splitMode)`) e o nome padrão do pacote (`defaultBlockArchiveName(key, splitMode, lang)` — ex.: `Imagens`, `Videos`, `Audios`, `Documentos`, ou `JPG`, `PNG`, `PDF`).
       - Consultar `rule = advancedConfig.blockRules[blockKey] ?? { mode: "global", action: "pack" }`:
         - Se `rule.mode === "global"`: enviar `f` para um `OutputArchiveGroupPlan` com `archiveName = defaultBlockArchiveName(...)`, `format = packConfig.format`, `level = packConfig.level`, `encrypt = packConfig.encrypt`, `password = packConfig.password`.
         - Se `rule.mode === "custom"`:
           - `action === "exclude"` → `excludedFiles`.
           - `action === "loose"` → `looseFiles`.
           - `action === "pack"` → `OutputArchiveGroupPlan` usando `rule.customPack` (com fallback seguro de nome/formato/nível).
3. **Deduplicação/conflito de nomes de pacotes:**
   - Se dois blocos personalizados receberem o mesmo `archiveName` + `format`, agrupá-los no mesmo `OutputArchiveGroupPlan` ou garantir nomes distintos consistentes com a chave do grupo (`archiveName + format + level + encrypt + password`).
   - Garantir que `hasCustomRules` reflita quando `advancedConfig.enabled` produz diferença real (ou está ativo em `by_type`/`by_extension` ou possui `fileOverrides` / `detachedPaths`).
4. **Validação de senha/nome:**
   - Garantir que `App.tsx` continue validando nomes inválidos e senhas vazias quando `encrypt === true` tanto em blocos personalizados quanto em overrides individuais.
5. **Limpeza ao remover arquivos / limpar lote (`App.tsx`):**
   - Ao remover arquivos específicos (`handleRemovePaths`), limpar `detachedPaths` e `fileOverrides` referentes aos caminhos removidos (e podar `blockRules` órfãs se desejar).
   - Em `handleClearAll` e `resetForNewBatch`, resetar `outputAdvancedConfig` para `defaultOutputAdvancedConfig()`.
   - Ao desligar `wantPack` (`handleChangeWantPack(false)`): não precisa destruir a config se quiser preservar caso o usuário religue, mas o `summarizeOutputPlan` já ignora automaticamente quando `!wantPack`.

---

## 5. Desenho de UI/UX (`OutputTab.tsx` e `PerFileOutputEditorModal.tsx`)

### 5.1. Na aba `Saída e Compactação` (`src/components/OutputTab.tsx`)
- Renderizar o bloco de seleção somente se `packConfig.mode === "advanced" && wantPack`.
- Layout estável (sem nenhum botão trocar de lado):
  - Cabeçalho discreto: `Organização do pacote` (ou `Saída dos arquivos`).
  - Controle segmentado de 2 opções fixas lado a lado:
    - **`Padrão`** (1 pacote para tudo)
    - **`Personalizado`** (por arquivo, tipo ou extensão)
  - Estilo visual inequívoco: apenas a opção ativa recebe destaque (ex.: borda/fundo accent); a inativa fica neutra.
  - Quando **`Personalizado`** estiver ativo:
    - Exibir abaixo (em linha fixa dedicada, sem empurrar o seletor acima) o botão **`Configurar arquivos e pacotes`** (abre `PerFileOutputEditorModal`) + resumo curto legível do estado atual (ex.: `"Por tipo · 4 blocos"`, `"Por extensão · 6 blocos · 2 fora do bloco"`, ou `"Lista individual · 3 personalizados"`).
    - Remover completamente o antigo botão inline `"1 pacote por tipo de mídia"` e o seletor `.zst` inline da aba `Saída` (toda configuração por tipo/extensão fica organizada dentro do modal).

### 5.2. Dentro do modal (`src/components/PerFileOutputEditorModal.tsx`)
Estrutura limpa em 3 faixas verticais:

1. **Topo — Modo de agrupamento (2 botões mutuamente exclusivos + estado padrão):**
   - Rótulo claro: `Separar automaticamente:` (ou `Agrupar arquivos:`).
   - Dois botões toggle (ou 3 segmentos claros: `Lista (1 pacote)` | `Por tipo de arquivo` | `Por extensão de arquivo` — se usar 2 botões toggle `Por tipo de arquivo` e `Por extensão de arquivo`, clicar no ativo desativa e volta para a lista padrão; usar 2 toggles ou 3 segmentos garante que nunca apareçam tipo e extensão ao mesmo tempo).
   - Barra de resumo enxuta mostrando quantos pacotes, soltos e excluídos resultarão na saída final.

2. **Corpo — Modo A (`splitMode === "none"`, padrão ao abrir):**
   - Campo de busca simples (opcional, só quando houver muitos arquivos) + **lista vertical** de arquivos.
   - Cada item mostra miniatura/ícone, nome, categoria/tamanho e um seletor simples de ação:
     - `Pacote padrão` (segue global fora do menu)
     - `Sem empacotar (solto)`
     - `Pacote próprio`
     - `Remover da saída`
   - Quando `Pacote próprio` estiver escolhido, exibir subpainel com **rótulos explícitos acima/ao lado de cada campo**:
     - `Nome do pacote` (`input`)
     - `Formato` (`select`: `.zip`, `.zst` / `.tar.zst`, `.7z (Zstd)`, `.7z (LZMA2)`)
     - `Nível` (`input` numérico ou slider compacto com faixa válida do formato, ex.: `Nível (1–9)` / `Nível (1–22)`)
     - `Senha` (checkbox `Criptografar` + campo `Senha do pacote` quando marcado, apenas para formatos com suporte `.7z` / `.zip`).

3. **Corpo — Modo B (`splitMode === "by_type"` ou `"by_extension"`):**
   - **Grid/lista de Blocos** (ex.: `Imagens (50 arq.)`, `Vídeos (15 arq.)`, `Documentos (8 arq.)` ou `.jpg (30 arq.)`, `.png (20 arq.)`, `.pdf (8 arq.)`).
   - Em cada card de bloco:
     - **Cabeçalho do bloco:** nome do bloco + contagem de arquivos no bloco + resumo da saída prevista (ex.: `Imagens.tar.zst · Global` ou `Imagens.7z · Nível 6 · Com senha` ou `Soltos` ou `Removido`).
     - **Seletor do bloco (2 opções claras):** `Global` | `Personalizado`.
       - Em **`Global`**: texto curto confirmando que usa o formato/nível/senha definidos fora do menu, gerando um pacote separado para este bloco.
       - Em **`Personalizado`**: controles todos com **rótulo explícito**:
         - `Ação`: `Empacotar` | `Sem empacotar` | `Remover da saída`
         - Se `Empacotar`: `Nome do pacote`, `Formato`, `Nível`, `Senha` (checkbox + input).
     - **Ação para ver/retirar arquivos do bloco:**
       - Botão **`Ver arquivos (N)`** que expande a lista individual dos arquivos daquele bloco (ou abre painel interno do bloco) com botão **`Tirar do bloco`** em cada arquivo.
   - **Seção `"Fora dos blocos (edição manual)"`** (aparece automaticamente assim que `detachedPaths.length > 0`):
     - Lista vertical dos arquivos retirados dos blocos, mostrando de qual bloco veio e permitindo:
       - Editar manualmente (`Sem empacotar`, `Pacote próprio` com rótulos completos, `Pacote padrão` ou `Remover da saída`);
       - Botão **`Devolver ao bloco`** para recolocar no bloco original.

4. **Rodapé do modal:**
   - Botão `Restaurar padrão` (reseta `splitMode: "none"`, `blockRules: {}`, `detachedPaths: []`, `fileOverrides: {}`) à esquerda.
   - Botão `Concluir` à direita.

---

## 6. Arquivos afetados e ordem sugerida de execução

1. [src/types.ts](file:///c:/Users/pedro/Desktop/Projetos/OmegaCom/src/types.ts): adicionar `OutputSplitMode`, `OutputBlockAction`, `OutputBlockRule`, `OutputAdvancedConfig`.
2. [src/utils/output.ts](file:///c:/Users/pedro/Desktop/Projetos/OmegaCom/src/utils/output.ts): implementar `defaultOutputAdvancedConfig`, agrupadores `by_type` / `by_extension`, resolução de blocos (`global` vs `custom`) + `detachedPaths` em `summarizeOutputPlan`, e helpers de rótulos/faixas de nível por formato. Remover helpers legados não usados (`applyOnePackPerImageType`, etc.).
3. [src/App.tsx](file:///c:/Users/pedro/Desktop/Projetos/OmegaCom/src/App.tsx): trocar estado `outputOverrides` por `outputAdvancedConfig`, repassar para `summarizeOutputPlan`, `OutputTab`, `handleRemovePaths`, `handleClearAll`, `resetForNewBatch`, e validar nomes/senhas dos pacotes gerados antes de iniciar o lote.
4. [src/components/OutputTab.tsx](file:///c:/Users/pedro/Desktop/Projetos/OmegaCom/src/components/OutputTab.tsx): substituir o bloco antigo pela seção condicional (`mode === "advanced" && wantPack`) com as 2 opções fixas (`Padrão` / `Personalizado`) sem deslocamento de layout e botão de abertura do modal.
5. [src/components/PerFileOutputEditorModal.tsx](file:///c:/Users/pedro/Desktop/Projetos/OmegaCom/src/components/PerFileOutputEditorModal.tsx): reescrever o modal seguindo a Seção 5.2 (lista vertical padrão, 2 botões mutuamente exclusivos `Por tipo de arquivo` / `Por extensão de arquivo`, blocos `Global` vs `Personalizado` com rótulos em todos os campos, expansão de arquivos por bloco com `Tirar do bloco` + seção `Fora dos blocos` com edição manual e `Devolver ao bloco`).
6. Revisar textos PT-BR / EN (i18n/inline `lang === "en"`) para garantir que nenhum texto legado (`"Atalhos por tipo de imagem"`) sobreviva.

---

## 7. Checklist de validação pós-implementação

- [ ] `npm run build` (`tsc && vite build`) passa com 0 erros.
- [ ] Modo Padrão: seção de saída personalizada **não aparece**.
- [ ] Modo Avançado + `Empacotar` desligado: seção de saída personalizada **não aparece**.
- [ ] Modo Avançado + `Empacotar` ligado:
  - [ ] `Padrão` vem selecionado, botões não mudam de posição ao alternar entre `Padrão` e `Personalizado`, e voltar para `Padrão` desativa imediatamente as regras.
  - [ ] Ao abrir o modal em `Personalizado`, começa na lista vertical padrão com tudo no pacote único e todos os campos (`Nome do pacote`, `Formato`, `Nível`, `Senha`) devidamente rotulados.
  - [ ] `Por tipo de arquivo` e `Por extensão de arquivo` são mutuamente exclusivos (nunca exibem ambos juntos) e podem ser desativados para voltar à lista.
  - [ ] No modo em blocos: bloco em `Global` acompanha mudanças de formato/nível feitas fora do menu mantendo o pacote separado; bloco em `Personalizado` permite trocar formato/nível/nome/senha, deixar sem empacotar ou remover da saída.
  - [ ] Clicar em ver arquivos de um bloco e retirar 1 arquivo move-o para fora dos blocos, permite edição manual (ex.: solto ou outro pacote) e `Devolver ao bloco` o retorna.
- [ ] Execução real de lote misto (ex.: blocos `Global` + 1 bloco `Personalizado` `.7z` com senha + 1 arquivo retirado do bloco deixado solto + 1 arquivo removido da saída) gera exatamente os arquivos esperados na pasta de destino e exibe corretamente em `StatusTab`.
- [ ] Atualizar [docs/backlog_melhorias.md](backlog_melhorias.md) e [docs/alteracoes_codex.md](alteracoes_codex.md) após concluir e validar.
