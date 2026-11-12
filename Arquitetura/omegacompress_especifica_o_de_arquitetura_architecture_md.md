# OmegaCompress — Documento de Arquitetura e Especificação Técnica (`ARCHITECTURE.md`)

> **Instrução para Agentes de IA (Orquestradores e Subagentes):** Este documento é a fonte única da verdade (*Single Source of Truth*) do projeto **OmegaCompress**. Nenhuma funcionalidade, filtro de mídia, nível de compressão ou dependência deve ser inventado fora dos limites estabelecidos abaixo. Siga estritamente a filosofia de **UX Defensiva** e implemente o sistema de forma modular conforme o roteiro da Seção 10.

---

## 1. Visão Geral e Filosofia do Produto

O **OmegaCompress** é uma aplicação desktop multiplataforma (Windows, Linux e macOS) focada em três pilares integrados:

1. **Otimização Perceptual de Mídia (Lossy Inteligente):** Redução drástica de tamanho para vídeos, áudios e imagens utilizando codecs modernos e livres de royalties (`SVT-AV1`, `VP9`, `Opus`, `AVIF`, `WebP`), blindada contra artefatos visuais e contra a inflação acidental de arquivos.
2. **Compactação Geral de Alta Performance (Lossless):** Empacotamento em contêineres `.7z` impulsionado pelo algoritmo **Zstandard (Zstd)** e `.zip` (`Deflate`) para compatibilidade legada, com criptografia `AES-256` e ocultação de árvore de diretórios.
3. **Navegador de Pacotes Simples (Estilo NanaZip Minimalista):** Visualizador e extrator ultrarrápido de arquivos `.7z` e `.zip` com inspeção instantânea sem cache, suporte a cabeçalhos criptografados e pré-visualização direta de mídias.

### Princípios Inegociáveis de UX Defensiva

* **Proibição de Parâmetros Destrutivos por Padrão:** Filtros de desentrelaçamento (*Decomb* / *Yadif*) jamais devem ser ativados em vídeos progressivos.
* **Preservação Não-Destrutiva de Metadados:** Por padrão, todos os metadados originais de fotos, vídeos e áudios (EXIF, data de captura, geolocalização GPS, tags de câmera e capítulos) são **mantidos intactos**. A remoção de metadados é oferecida exclusivamente como opção explícita no Modo Avançado.
* **Recorte de Retornos Decrescentes:** Presets ou níveis extremos que multiplicam o tempo de CPU e o consumo de RAM por ganhos desprezíveis (como `Preset 0–4` no SVT-AV1 ou níveis `--ultra 20–22` no Zstd) são bloqueados na interface.
* **Trava Defensiva Anti-Inflação:** Nenhum arquivo otimizado pode ser entregue ou empacotado se o resultado final ficar maior ou igual ao arquivo original.

---

## 2. Stack Tecnológica e Sidecars (Binários Externos)

* **Core & Backend:** **Tauri v2** (Rust) — gerenciamento de estado, execução assíncrona de subprocessos, validação de tamanhos em disco, leitura de fluxos `stdout`/`stderr` e manipulação de arquivos temporários.
* **Frontend (UI):** **React + TypeScript + Tailwind CSS + Lucide Icons** — interface limpa, suporte nativo a modo escuro, cartões condicionais e feedback de progresso em tempo real.
* **Binários Externos (Tauri Sidecars):**
  1. **`ffmpeg` e `ffprobe`:** Compilações estáticas *release-full* (Gyan.dev no Windows; John Van Sickle no Linux; Evermeet/OSXExperts no macOS) contendo `libsvtav1`, `libvpx-vp9`, `libopus`, `libmp3lame`, `libwebp` e aceleradores de hardware (`nvenc`, `qsv`, `amf`, `videotoolbox`).
  2. **`7z.exe` + `7z.dll` (Fork `mcmilk/7-Zip-zstd`):** Compilação oficial do fork *7-Zip-zstd* (v26.05-zstd ou superior). **Nota Crítica:** Não utilizar o `7za.exe` legado, pois ele não possui suporte ao método `-m0=zstd`.

---

## 3. Diagrama de Fluxo Operacional

```
[ 📥 Entrada de Arquivos / Pastas (Drag & Drop ou Seletor) ]
       │
       ├──► É um pacote existente (.7z / .zip) para leitura?
       │          └──► [ 🗂️ Abre no Navegador de Pacotes Simples (Seção 9) ]
       │
       └──► Lote para Compressão (Inspeção Pré-Voo: Rust + ffprobe em ms)
                  │
                  ├──► 📄 Apenas Documentos (Sem Mídia) ─────────────────────────┐
                  │                                                              │
                  └──► 🎬 Mídia Detectada! Deseja otimizá-la?                    │
                             ├──► NÃO (Só Empacotar) ────────────────────────────┤
                             └──► SIM                                            │
                                   ▼                                             │
                       [ ⚠️ Aviso de Compressão Lossy ]                          │
                       (Com checkbox "Não exibir novamente")                     │
                                   │                                             │
                                   ▼ (OK, Ciente)                                │
             ┌───────────────────────────────────────────────────┐               │
             │ 🎛️ Painel de Otimização Inteligente por Mídia     │               │
             │  [ 🖼️ Imagem ]     [ 🎥 Vídeo ]     [ 🎵 Áudio ]  │               │
             │  (Categorias ausentes no lote ficam acinzentadas) │               │
             └─────────┬─────────────────────────────────┬───────┘               │
                       │ (Cálculo Prévio)                │ (Processa Mídia)      │
                       ▼                                 ▼                       │
             [ 📊 Estimativa de Tamanho ]    [ 🛡️ Trava Anti-Inflação ]          │
               (Individual e Total)          (Novo < Original? Se não,           │
                                              descarta temp e mantém original)   │
                                                         │                       │
                                                         ▼ (Menor Garantido)     │
                                             < 📦 Empacotar tudo num >           │
                                             < único arquivo (.7z/.zip)? >       │
                                                    │             │              │
                                                SIM │             │ NÃO          │
                                                    ▼             │ (Soltos)     │
             [ 🗜️ Motor de Compactação Geral ] ◄────┴─────────────┼──────────────┘
             (.7z Zstd / .zip Deflate + AES-256)                  │
                                   │                              │
                                   └──────────────┐               │
                                                  ▼               ▼
                                        ┌───────────────────────────────────┐
                                        │ 💾 Destino dos Arquivos           │
                                        │  • 📁 Outra Pasta (Padrão Seguro) │
                                        │  • ✏️ Renomear (_omega)           │
                                        │  • 🔥 Substituir (Alerta Crítico) │
                                        └───────────────────────────────────┘
```

---

## 4. Pipeline Multimídia e Calibração de Parâmetros

### 4.1. Inspeção Pré-Voo (`ffprobe`) e Hardware Detection

Antes de exibir o painel de opções, o backend executa o `ffprobe` com saída JSON (`-v quiet -print_format json -show_format -show_streams`) em cada mídia para extrair:
* Tipo de stream (`video`, `audio`, `image`), codec atual, resolução (`width` $\times$ `height`), duração em segundos, taxa de bits (`bit_rate`) e ordem de campos (`field_order`).
* Na inicialização do app, o Rust verifica silenciosamente os codificadores de GPU disponíveis (`ffmpeg -encoders`) para detectar `av1_nvenc`, `av1_qsv`, `av1_amf` ou `videotoolbox`.

### 4.2. Estado Condicional da Interface e Regra Global de Metadados

* **Cartões Condicionais:** O painel apresenta os 3 cartões de mídia (**Imagem**, **Vídeo**, **Áudio**). Categorias não detectadas no lote importado permanecem **acinzentadas e desabilitadas**. Cada cartão ativo possui um seletor individual (`Comprimir` vs `Manter Original / Passthrough`) e exibe o peso original somado da categoria.
* **Política de Metadados (Padrão vs. Avançado):**
  * **Padrão (Modo Básico e Avançado):** Todos os metadados das mídias (EXIF de fotos, datas de criação, coordenadas GPS, informações de dispositivo, tags ID3/Vorbis e capítulos de vídeo) são **preservados por padrão** utilizando `-map_metadata 0` (e `-movflags use_metadata_tags` em contêineres MP4/MOV).
  * **Opção no Modo Avançado:** Exibe a caixa de seleção `[ ] Excluir metadados (EXIF, GPS e informações de câmera)`. Se ativada pelo usuário, o comando substitui a flag por `-map_metadata -1` (preservando apenas o perfil de cores ICC em imagens para evitar distorção de tons).

### 4.3. Motor de Vídeo (`🎥 Vídeo`)

#### Regras Obrigatórias de Bastidores (Invisíveis ao Usuário)

1. **Proteção Progressiva Anti-Cintilação:** Se `field_order` for `progressive` (ou desconhecido em arquivos modernos), **nenhum filtro de desentrelaçamento (`decomb`, `yadif`, `bwdif`) será incluído**. Se for comprovadamente entrelaçado (`tt`, `bb`, `tb`, `bt`), aplica-se apenas `-vf "bwdif=mode=send_frame:parity=auto:deint=interlaced"`.
2. **Pré-Filtro de Estabilização de Ruído:** Incluir por padrão o filtro espacial-temporal ultraleve `-vf "hqdn3d=1.5:1.5:3:3"` para evitar que o encoder gaste bits codificando granulação digital ou gere blocos em superfícies complexas (como água e folhagem).
3. **Ajuste Psicovisual Estável:** No `libsvtav1`, fixar `-svtav1-params tune=2` (otimização SSIM, que impede o colapso de texturas em movimento).
4. **Teto Dinâmico de Segurança (VBV Cap):** Limitar picos de complexidade adicionando `-maxrate <1.6x_meta_ou_original>` e `-bufsize <3.0x_meta_ou_original>`.

#### Opções de Escala de Resolução

1. **Manter resolução original (Padrão):** Sem redimensionamento.
2. **Fixar resolução máxima para todos:** Limita o lote a uma resolução escolhida (`1080p`, `720p`, etc.) mantendo a proporção (`scale=-2:'min(ih,1080)'`).
3. **Descer 1 degrau de escala (Step-down automático):** Reduz cada vídeo exatamente um nível abaixo da sua resolução nativa:
   * $4\text{K } (2160\text{p}) \rightarrow \text{QHD } (1440\text{p})$
   * $\text{QHD } (1440\text{p}) \rightarrow \text{Full HD } (1080\text{p})$
   * $\text{Full HD } (1080\text{p}) \rightarrow 900\text{p}$
   * $900\text{p} \rightarrow \text{HD } (720\text{p})$
   * $\le 720\text{p} \rightarrow 540\text{p}$

#### Roteamento de Hardware e Codecs

* **Hardware Dedicado vs CPU:** Se GPU compatível for detectada, exibir a opção de aceleração por hardware (`NVENC` / `QSV` / `AMF` / `Metal`) com **contorno visual de destaque** como preferível para velocidade, mantendo a opção de CPU (`SVT-AV1`) para máxima eficiência de compressão.
* **Codec Padrão:** `AV1` (`libsvtav1` na CPU ou `av1_nvenc`/`av1_qsv`/`av1_amf` na GPU).
* **Caixa de Compatibilidade Legada:** `VP9` (`libvpx-vp9`). *(Codecs patenteados como H.264 e H.265 são excluídos).*

#### Perfis do Modo Básico e Modo Avançado (Vídeo)

| Modo | Perfil / Controle | Parâmetros `libsvtav1` (CPU) | Parâmetros `libvpx-vp9` (Legado) | Parâmetros GPU (NVENC/QSV/AMF) |
| :--- | :--- | :--- | :--- | :--- |
| **Básico** | **Baixa Compressão** (Alta Qualidade) | `-crf 34 -preset 7` | `-crf 32 -b:v 0 -cpu-used 3 -row-mt 1` | `-cq 30` (ou `-global_quality 30`) |
| **Básico** | **Média Compressão** (Recomendado) | `-crf 40 -preset 7` | `-crf 36 -b:v 0 -cpu-used 3 -row-mt 1` | `-cq 34` |
| **Básico** | **Alta Compressão** (Compacto) | `-crf 46 -preset 7` | `-crf 40 -b:v 0 -cpu-used 4 -row-mt 1` | `-cq 38` |
| **Avançado** | **Qualidade Constante (RF/CRF)** | Slider `RF 28 a 48` (com dicas por resolução) | Slider `CRF 30 a 42` | Slider `CQ 28 a 40` |
| **Avançado** | **Taxa Média Dinâmica (VBR)** | `-b:v <Meta>k -maxrate <1.6x>k -bufsize <3.0x>k` | `-b:v <Meta>k -maxrate <1.6x>k -bufsize <3.0x>k` | `-b:v <Meta>k -maxrate <1.6x>k` |
| **Avançado** | **Velocidade do Encoder (Preset)** | Recortado de `5 a 9` (**Preset 7** destacado como *Sweet Spot*; `<5` e `10+` bloqueados) | `cpu-used` de `2 a 4` (`-row-mt 1` fixo) | Presets nativos de velocidade/qualidade |
| **Avançado** | **Privacidade de Metadados** | Padrão: `-map_metadata 0` \| Se marcado excluir: `-map_metadata -1` | Idem | Idem |

### 4.4. Motor de Áudio (`🎵 Áudio`)

Aplicado tanto a arquivos de áudio autônomos quanto às faixas de áudio internas dos vídeos:

* **Padrão Moderno:** **Xiph Opus (`libopus`)**
  * **Baixa Compressão (Alta Fidelidade):** `-c:a libopus -b:a 128k -vbr on`
  * **Média Compressão (Equilibrado — Padrão):** `-c:a libopus -b:a 96k -vbr on` *(transparência perceptual)*
  * **Alta Compressão (Compacto / Voz):** `-c:a libopus -b:a 64k -vbr on`
* **Caixa de Compatibilidade Legada:** **MP3 (`libmp3lame`)**
  * Exibe aviso visual amarelo se selecionada a opção de Alta Compressão: *"O formato MP3 apresenta perda perceptível de agudos em taxas reduzidas."*
  * **Níveis MP3:** Baixa Comp.: `192k` | Média: `128k` | Alta Comp.: `96k`.
* **Metadados de Áudio:** Mantém tags (Artista, Álbum, Capa, Ano) por padrão (`-map_metadata 0`). No Modo Avançado, permite limpar tags (`-map_metadata -1`).

### 4.5. Motor de Imagem (`🖼️ Imagem`)

* **Padrão Moderno:** **AVIF**
  * **Baixa Compressão (Alta Qualidade):** `Q 80`
  * **Média Compressão (Equilibrado — Padrão):** `Q 68`
  * **Alta Compressão (Compacto):** `Q 52`
* **Caixa de Compatibilidade Legada:** **WebP**
  * **Níveis WebP:** Baixa Comp.: `Q 85` | Média: `Q 75` | Alta Comp.: `Q 60`.
* **Metadados de Imagem:**
  * **Padrão:** Preserva integralmente os dados EXIF, data da foto, modelo da lente/câmera, geolocalização GPS e perfil de cores ICC.
  * **Modo Avançado:** Oferece o toggle `[ ] Excluir metadados EXIF e GPS`, que remove dados de identificação e localização mantendo exclusivamente o perfil de cor ICC para fidelidade visual.

---

## 5. Estimativa Prévia de Tamanho

Conectada diretamente ao Painel de Mídias, atualizada sempre que o usuário altera uma opção:
* **No modo Taxa Média (VBR kbps):** Cálculo matemático exato ($\text{Tamanho} = (\text{Bitrate Vídeo} + \text{Bitrate Áudio}) \times \text{Duração}$).
* **No modo Qualidade Constante (RF/CRF) e Imagens:** Como a compressibilidade depende da entropia visual de cada cena, exibe uma **faixa preditiva aproximada** (ex: `~18 MB a 25 MB (-55%)`) calculada a partir da resolução, duração e bitrate original lidos pelo `ffprobe`, tanto individualmente por arquivo quanto no somatório total do lote.

---

## 6. Trava Defensiva Anti-Inflação (Regra de Ouro no Backend)

Executada **obrigatoriamente após a conversão de cada mídia e antes da decisão de empacotamento (`.7z`/`.zip`) ou salvamento final**:

1. O arquivo recém-convertido é gerado em um caminho temporário seguro (`arquivo_temp`).
2. O backend em Rust compara em bytes: `Tamanho(arquivo_temp) < Tamanho(arquivo_original)`.
3. **Se `SIM` (Menor):** O arquivo temporário é aprovado e segue para a etapa seguinte (empacotamento ou destino final), registrando a porcentagem economizada.
4. **Se `NÃO` (Inflou ou empatou):**
   * O `arquivo_temp` é imediatamente deletado.
   * O `arquivo_original` intacto assume o lugar no fluxo (se o usuário pediu para empacotar tudo em `.7z`, o original vai para o pacote sem inflar o lote).
   * A interface exibe um selo informativo não-intrusivo: *"Já estava no limite ótimo de compressão (Original mantido)"*.

---

## 7. Motor de Compactação Geral (`.7z` Zstandard / `.zip` Deflate)

Acionado diretamente para lotes sem mídia, quando o usuário recusa otimizar mídias ou quando responde **`SIM`** em *"Empacotar tudo num único arquivo?"* após a Trava Anti-Inflação.

* **Execução via Sidecar:** Invoca o binário `7z.exe` (com `7z.dll` do fork *7-Zip-zstd* na mesma pasta).
* **Modo Básico:**
  * **Padrão:** Formato `.7z` com algoritmo **Zstandard (`-m0=zstd`)**.
  * **Níveis Básicos (Zstd):**
    * ⚡ **Rápido:** Nível `3` (`-mx=3`, velocidade $>250\text{ MB/s}$)
    * ⚖️ **Equilibrado (Padrão):** Nível `7` (`-mx=7`, ponto doce de eficiência)
    * 🗜️ **Máximo:** Nível `15` (`-mx=15`, alta densidade sem travar a máquina)
  * **Caixa de Compatibilidade Legada:** Se marcada, altera o contêiner para `.zip` com algoritmo `Deflate` (`-tzip -mx=5`).
* **Modo Avançado:**
  * Seleção livre entre `Zstd (.7z)` e `Deflate (.zip)`.
  * Slider de nível Zstandard **travado entre `3 e 19`** (níveis negativos e `--ultra 20–22` estão bloqueados):
    * 🟢 **Verde (3–9):** Rápido e altamente eficiente.
    * 🟡 **Amarelo (10–15):** Alta densidade, maior uso de CPU.
    * 🔴 **Vermelho (16–19):** Alerta de retorno decrescente e processamento lento.
* **Criptografia Simples (Sim / Não):**
  * Se ativada, solicita senha e aplica criptografia forte **AES-256** com ocultação completa da árvore de arquivos (`-p<SENHA> -mhe=on` no `.7z`), garantindo que os nomes dos arquivos internos não sejam legíveis antes da descriptografia.

---

## 8. Destino dos Arquivos (Saída Final)

Para arquivos mantidos soltos ou para o pacote final gerado:

1. **📁 Salvar em Outra Pasta (Padrão Recomendado — Destaque Verde):** Salva os arquivos em um diretório escolhido pelo usuário ou subpasta dedicada, mantendo os originais intocados.
2. **✏️ Renomear (`_omega`):** Salva no mesmo diretório dos originais adicionando o sufixo `_omega` antes da extensão (ex: `video_omega.mp4`).
3. **🔥 Substituir Originais (Destaque de Alerta Vermelho):** Exibe modal de confirmação explícito: *"Atenção: Os arquivos originais serão apagados permanentemente. O recomendado é salvar em outra pasta, conferir o resultado e só depois excluir os originais."*

---

## 9. Navegador de Pacotes Simples (Estilo NanaZip Minimalista)

Quando o usuário abre ou arrasta um arquivo `.7z` ou `.zip` existente para inspeção, o aplicativo exibe uma visualização limpa de gerenciamento de pacotes (sem ferramentas complexas de benchmark ou configurações supérfluas):

* **Inspeção Instantânea Zero-Cache:** O Rust executa `7z l -slt <arquivo>` para ler apenas o cabeçalho central em milissegundos, convertendo a saída em uma árvore JSON renderizada na interface sem extrair gigabytes para o disco.
* **Detecção de Árvore Criptografada (`-mhe=on`):** Se o cabeçalho exigir senha, exibe imediatamente um modal limpo de autenticação antes de listar os itens.
* **Colunas Visíveis:** Nome do arquivo/pasta (com ícone semântico por tipo), Tipo, Tamanho Original, Tamanho Comprimido (com `%` de redução) e Data de Modificação.
* **Barra de Ações Rápidas (1 Clique):**
  * `⬅️ Voltar / Subir Nível` + Barra de caminho navegável (*breadcrumbs*).
  * `📂 Extrair Tudo Aqui` (cria pasta com o nome do arquivo).
  * `🎯 Extrair Selecionados` (extrai apenas os itens marcados para a pasta desejada).
  * `👁️ Pré-visualizar` (ao dar duplo clique em uma imagem, áudio ou vídeo dentro do pacote, extrai apenas aquele item individual para uma pasta temporária volátil e o abre instantaneamente).

---

## 10. Roteiro de Implementação Modular para Orquestração de IA

Para que o Agente Orquestrador (Architect) delegue tarefas sem erros aos Subagentes de Código (Coder/Flash), o desenvolvimento deve seguir estritamente estas 5 fases sequenciais:

* **Fase 1 — Esqueleto Tauri v2 + Sidecars:** Configurar o projeto Tauri + React + Tailwind, registrar os binários `ffmpeg`, `ffprobe` e `7z` (`7-Zip-zstd`), e criar o detector de GPU e o leitor JSON do `ffprobe`.
* **Fase 2 — Interface do Fluxograma e Estado Condicional:** Implementar a zona de Drag & Drop, triagem automática (Com Mídia vs. Sem Mídia vs. Pacote `.7z`/`.zip`), modal Lossy, Cartões de Mídia condicionais (Modo Básico e Modo Avançado com o toggle de metadados) e cálculo de Estimativa de Tamanho.
* **Fase 3 — Motor de Mídia + Trava Anti-Inflação:** Implementar o construtor de comandos FFmpeg em Rust seguindo todas as regras da Seção 4 (incluindo `-map_metadata 0` por padrão e `-map_metadata -1` opcional no avançado), captura de progresso em tempo real e a função obrigatória da **Trava Defensiva Anti-Inflação** antes da etapa de empacotamento.
* **Fase 4 — Motor de Compactação Geral (`7z-zstd`) e Destinos:** Implementar a criação de pacotes `.7z` (`-m0=zstd`, níveis 3 a 19, `-mhe=on`) e `.zip` (`Deflate`), além da lógica segura dos 3 modos de destino (`Outra Pasta`, `Renomear` e `Substituir` com modal de alerta).
* **Fase 5 — Navegador de Pacotes Simples:** Implementar o parser de `7z l -slt`, a tabela navegável em árvore, o prompt de senha AES-256 e as ações de extração seletiva e pré-visualização rápida.