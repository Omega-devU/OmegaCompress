# OmegaCompress — Documento de Arquitetura e Especificação Técnica (`ARCHITECTURE.md`)

> **Instrução para Agentes de IA (Orquestradores e Subagentes):** Este documento é a fonte única da verdade (*Single Source of Truth*) do projeto **OmegaCompress**. Nenhuma funcionalidade, filtro de mídia, nível de compressão ou dependência deve ser inventado fora dos limites estabelecidos abaixo. Siga estritamente a filosofia de **UX Defensiva** e implemente o sistema de forma modular conforme o roteiro da Seção 10.
>
> **Revisão 2 (2026-11-12):** Esta versão (na raiz do repositório) substitui `Arquitetura/omegacompress_especifica_o_de_arquitetura_architecture_md.md`. As correções técnicas em relação à versão original estão listadas na **Seção 11**. Valores marcados com **⚙️ A CALIBRAR** são pontos de partida que devem ser confirmados por teste real (o resultado do teste é registrado em `docs/calibracao.md`).

---

## 1. Visão Geral e Filosofia do Produto

O **OmegaCompress** é uma aplicação desktop multiplataforma (Windows, Linux e macOS) focada em três pilares integrados:

1. **Otimização Perceptual de Mídia (Lossy Inteligente):** Redução drástica de tamanho para vídeos, áudios e imagens utilizando codecs modernos e livres de royalties (`SVT-AV1`, `VP9`, `Opus`, `AVIF`, `WebP`), blindada contra artefatos visuais e contra a inflação acidental de arquivos.
2. **Compactação Geral de Alta Performance (Lossless):** Empacotamento em contêineres `.7z` impulsionado pelo algoritmo **Zstandard (Zstd)** e `.zip` (`Deflate`) para compatibilidade legada, com criptografia `AES-256` (no `.7z`, também com ocultação da árvore de diretórios; o formato `.zip` não permite ocultar nomes).
3. **Navegador de Pacotes Simples (Estilo NanaZip Minimalista):** Visualizador e extrator ultrarrápido de arquivos `.7z` e `.zip` com inspeção instantânea sem cache, suporte a cabeçalhos criptografados e pré-visualização direta de mídias.

### Princípios Inegociáveis de UX Defensiva

* **Proibição de Parâmetros Destrutivos por Padrão:** Filtros de desentrelaçamento (*Decomb* / *Yadif* / *Bwdif*) jamais devem ser ativados em vídeos progressivos.
* **Preservação Não-Destrutiva de Metadados:** Por padrão, todos os metadados originais de fotos, vídeos e áudios (EXIF, data de captura, geolocalização GPS, tags de câmera e capítulos) são **mantidos intactos**. A remoção de metadados é oferecida exclusivamente como opção explícita no Modo Avançado.
* **Recorte de Retornos Decrescentes:** Presets ou níveis extremos que multiplicam o tempo de CPU e o consumo de RAM por ganhos desprezíveis (como `Preset 0–4` no SVT-AV1 ou níveis `--ultra 20–22` no Zstd) são bloqueados na interface.
* **Trava Defensiva Anti-Inflação:** Nenhum arquivo otimizado pode ser entregue ou empacotado se o resultado final ficar maior ou igual ao arquivo original.
* **Nunca Aumentar Resolução:** Nenhuma opção de escala pode produzir resolução maior que a original.
* **Sem Perda Silenciosa de Faixas:** Todas as faixas de áudio, legendas e capítulos do arquivo de origem são mantidas; quando algo não puder ser mantido, a interface avisa explicitamente.
* **Escrita Atômica:** Nenhum arquivo de destino ou original é sobrescrito/removido antes de a saída nova estar completa e validada em disco.

---

## 2. Stack Tecnológica e Sidecars (Binários Externos)

* **Core & Backend:** **Tauri v2** (Rust) — gerenciamento de estado, execução assíncrona de subprocessos, validação de tamanhos em disco, leitura de fluxos `stdout`/`stderr` e manipulação de arquivos temporários.
* **Frontend (UI):** **React + TypeScript + Tailwind CSS + Lucide Icons** (via Vite) — interface limpa, suporte nativo a modo escuro, cartões condicionais e feedback de progresso em tempo real.
* **Plugins Tauri oficiais permitidos:** `tauri-plugin-shell` (sidecars), `tauri-plugin-dialog` (seletores e modais nativos), `tauri-plugin-opener` (abrir pré-visualizações no app padrão do SO). Crates Rust adicionais permitidas: `serde`/`serde_json`, `tokio`, `tempfile`, `trash` (envio de originais à Lixeira — Seção 8), `thiserror`.
* **Binários Externos (Tauri Sidecars):** registrados em `src-tauri/tauri.conf.json` → `bundle.externalBin`, com o sufixo de *target triple* exigido pelo Tauri (ex.: `binaries/ffmpeg-x86_64-pc-windows-msvc.exe`, `binaries/ffmpeg-aarch64-apple-darwin`). No macOS são necessários binários `x86_64` **e** `aarch64`.
  1. **`ffmpeg` e `ffprobe`:** Compilações estáticas GPL (*release-full*). Fontes aceitas: Gyan.dev ou BtbN (Windows); BtbN ou John Van Sickle (Linux); OSXExperts/Evermeet (macOS — Evermeet é apenas `x86_64`; para Apple Silicon usar build `arm64`). **Requisito verificável:** `ffmpeg -hide_banner -encoders` deve listar `libsvtav1`, `libvpx-vp9`, `libopus`, `libmp3lame` e, onde aplicável à plataforma, `av1_nvenc`, `av1_qsv`, `av1_amf`. Um build que não liste os encoders de CPU obrigatórios é rejeitado.
  2. **`avifenc` (libavif ≥ 1.0) e `cwebp` (libwebp ≥ 1.3):** Codificadores oficiais de imagem. São necessários porque os muxers de imagem do FFmpeg **não gravam EXIF/XMP/GPS** em AVIF/WebP, o que violaria a política de metadados (Seção 4.5). **Nota Crítica (Windows, verificada na Fase 1):** o pacote padrão `libwebp-*-windows-x64.zip` usa WIC e descarta EXIF/XMP mesmo com `-metadata all`; no Windows é **obrigatório** usar o pacote oficial `libwebp-*-windows-x64-no-wic.zip`.
  3. **Motor `.7z`/`.zip` com Zstd:**
     * **Windows:** `7z.exe` + `7z.dll` do fork **`mcmilk/7-Zip-zstd`** (v26.05 ZS v1.5.7 R1 verificada em `docs/sidecars.md`). O `7z.dll` é empacotado como *resource* e precisa ficar na mesma pasta do `7z.exe` no app instalado. **Nota Crítica:** Não utilizar o `7za.exe` / `7zr.exe` do 7-Zip oficial, pois não possuem o método `-m0=zstd`.
     * **Linux/macOS:** usar `p7zip-project/p7zip` (v17.05+, com codecs Zstd) ou o binário `7zz` Linux do próprio `mcmilk/7-Zip-zstd`, conforme documentado em `docs/sidecars.md`.
* **Licenciamento:** os builds de FFmpeg são GPL e o 7-Zip é LGPL (+ restrição unRAR). O instalador deve incluir os textos de licença e a indicação das fontes de cada sidecar (`THIRD_PARTY_LICENSES.md`).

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

Antes de exibir o painel de opções, o backend executa o `ffprobe` com saída JSON (`-v quiet -print_format json -show_format -show_streams -show_chapters`) em cada mídia para extrair:
* Tipo de stream (`video`, `audio`, `subtitle`), codec atual, resolução (`width` × `height`), duração em segundos, taxa de bits (`bit_rate`, do stream ou, na falta, do `format`), número de canais de áudio, `disposition.attached_pic` (capas embutidas) e ordem de campos (`field_order`).
* **Classificação de categoria:** imagens são reconhecidas pelo `format_name` (`image2`, `png_pipe`, `jpeg_pipe`, `webp_pipe`, etc.) ou por stream de vídeo de quadro único — **não** pela presença de stream `video`. Vídeo = stream de vídeo que não é `attached_pic` e tem duração > 0. Áudio = apenas streams de áudio (capa embutida não transforma o arquivo em vídeo).
* **Detecção de GPU (na inicialização, em segundo plano, com cache por sessão):**
  1. `ffmpeg -hide_banner -encoders` indica apenas quais encoders foram **compilados** (`av1_nvenc`, `av1_qsv`, `av1_amf`).
  2. Para cada encoder listado, executa-se um **teste real de 1 quadro**: `ffmpeg -hide_banner -nostdin -f lavfi -i color=black:s=256x256:d=0.1 -frames:v 1 -c:v <encoder> -f null -`. Somente encoders cujo teste retorna código 0 são oferecidos na interface (AV1 em hardware exige GPUs recentes: NVIDIA RTX 40+, Intel Arc/Core Ultra, AMD RX 7000+).
  3. **macOS:** o VideoToolbox **não oferece codificação AV1** no FFmpeg; no macOS o vídeo é codificado sempre na CPU (`libsvtav1`), sem opção de GPU.

### 4.2. Estado Condicional da Interface e Regra Global de Metadados

* **Cartões Condicionais:** O painel apresenta os 3 cartões de mídia (**Imagem**, **Vídeo**, **Áudio**). Categorias não detectadas no lote importado permanecem **acinzentadas e desabilitadas**. Cada cartão ativo possui um seletor individual (`Comprimir` vs `Manter Original / Passthrough`) e exibe o peso original somado da categoria.
* **Política de Metadados (Padrão vs. Avançado):**
  * **Padrão (Modo Básico e Avançado):** Todos os metadados das mídias (EXIF de fotos, datas de criação, coordenadas GPS, informações de dispositivo, tags ID3/Vorbis e capítulos de vídeo) são **preservados por padrão**. No FFmpeg: `-map_metadata 0 -map_chapters 0` (e `-movflags +use_metadata_tags` em saídas MP4). Nas imagens: comportamento padrão do `avifenc` / `cwebp -metadata all` (Seção 4.5).
  * **Opção no Modo Avançado:** Exibe a caixa de seleção `[ ] Excluir metadados (EXIF, GPS e informações de câmera)`. Se ativada pelo usuário, o FFmpeg usa `-map_metadata -1 -fflags +bitexact` (capítulos continuam preservados, pois não são dados pessoais) e as imagens preservam apenas o perfil de cores ICC para evitar distorção de tons.

### 4.3. Motor de Vídeo (`🎥 Vídeo`)

#### Regras Obrigatórias de Bastidores (Invisíveis ao Usuário)

1. **Cadeia Única de Filtros:** O FFmpeg aplica apenas o **último** `-vf` informado. Por isso, todos os filtros são concatenados pelo construtor em Rust em **um único** `-vf`, nesta ordem: `[desentrelaçamento] → [escala] → [redução de ruído]`. Exemplo: `-vf "bwdif=mode=send_frame:parity=auto:deint=interlaced,scale=1280:720:flags=lanczos,hqdn3d=1.5:1.5:3:3"`.
2. **Proteção Progressiva Anti-Cintilação:** Se `field_order` for `progressive` (ou ausente/`unknown`), **nenhum filtro de desentrelaçamento (`decomb`, `yadif`, `bwdif`) será incluído**. Se for comprovadamente entrelaçado (`tt`, `bb`, `tb`, `bt`), inclui-se apenas `bwdif=mode=send_frame:parity=auto:deint=interlaced`.
3. **Pré-Filtro de Estabilização de Ruído:** Incluir por padrão `hqdn3d=1.5:1.5:3:3` (aplicado após a escala, para custar menos CPU) para evitar que o encoder gaste bits codificando granulação digital. No Modo Avançado, um toggle `[x] Redução leve de ruído` permite desativá-lo.
4. **Ajuste Psicovisual Estável:** No `libsvtav1`, fixar `-svtav1-params tune=2` (otimização SSIM, que impede o colapso de texturas em movimento).
5. **Profundidade de Cor:** Saída AV1 na CPU em `-pix_fmt yuv420p10le` (10 bits reduz *banding* e melhora a compressão; suportado pelo perfil *Main* do AV1). Na GPU (`av1_nvenc`, `av1_qsv`, `av1_amf`), usar `-pix_fmt p010le` (10 bits) com fallback 8 bits `nv12` (`av1_qsv` não aceita `yuv420p`). As tags de cor da origem (`color_primaries`, `color_trc`, `colorspace`) são preservadas; não há *tone mapping*.
6. **Teto Dinâmico de Segurança (VBV Cap):** Limitar picos usando como referência a taxa de vídeo alvo (VBR) ou a taxa de vídeo original (CRF):
   * `libsvtav1` e GPU: `-maxrate <1.6×ref>k -bufsize <3.0×ref>k` (no SVT-AV1 isto ativa o *capped CRF*).
   * `libvpx-vp9`: no modo de qualidade o teto é expresso por `-b:v <1.6×ref>k` junto com `-crf` (*constrained quality*), pois `-b:v 0` + `-maxrate` não é suportado.
   * Se a taxa original for desconhecida, nenhum teto é aplicado.
7. **Mapeamento de Faixas (Sem Perda Silenciosa):** `-map 0:V? -map 0:a? -map 0:s?` (o `V` maiúsculo exclui capas embutidas, que não devem ser recodificadas como vídeo). Todas as faixas de áudio são recodificadas conforme a Seção 4.4.
8. **Contêiner de Saída:** origem `.mp4`/`.mov`/`.m4v` → saída `.mp4` (legendas de texto convertidas para `mov_text`); demais origens (`.mkv`, `.webm`, `.avi`, `.wmv`, `.flv`, `.ts`, etc.) → saída `.mkv` (legendas em `-c:s copy`). Se uma origem MP4/MOV contiver legendas em bitmap (PGS/VobSub) ou anexos, a saída passa a ser `.mkv` e a interface informa a troca de extensão.
9. **Progresso e Execução:** sempre `-hide_banner -nostdin -y -progress pipe:1 -nostats`; o progresso é calculado por `out_time_us / duração`. Vídeos são codificados **um por vez** (o SVT-AV1 já usa todos os núcleos). O cancelamento encerra o processo filho e apaga o arquivo temporário.

**Comando de referência (CPU, perfil Média, sem escala, origem progressiva MP4):**

```
ffmpeg -hide_banner -nostdin -y -i <entrada> \
  -map 0:V? -map 0:a? -map 0:s? -map_metadata 0 -map_chapters 0 \
  -vf "hqdn3d=1.5:1.5:3:3" \
  -c:v libsvtav1 -preset 7 -crf 40 -pix_fmt yuv420p10le -svtav1-params tune=2 \
  -maxrate <1.6×ref>k -bufsize <3.0×ref>k \
  -c:a libopus -b:a 96k -vbr on -c:s mov_text \
  -movflags +use_metadata_tags+faststart \
  -progress pipe:1 -nostats <temporario>.mp4
```

#### Opções de Escala de Resolução

A escala é sempre calculada em Rust (dimensões explícitas e **pares**, exigência do 4:2:0), preservando a proporção e respeitando a orientação (vídeos verticais usam o lado maior como referência). **Nunca aumenta resolução.**

1. **Manter resolução original (Padrão):** Sem redimensionamento.
2. **Fixar resolução máxima para todos:** Limita o lote a uma classe escolhida (`2160p`, `1440p`, `1080p`, `720p`, `540p`). A classe é medida pelo **lado maior** (3840 / 2560 / 1920 / 1280 / 960 px); vídeos já menores que o limite não são alterados.
3. **Descer 1 degrau de escala (Step-down automático):** Reduz cada vídeo exatamente um nível abaixo da sua classe nativa (classe = degrau mais próximo do lado maior):
   * 4K (lado maior 3840 / 2160p) → QHD (2560 / 1440p)
   * QHD (2560 / 1440p) → Full HD (1920 / 1080p)
   * Full HD (1920 / 1080p) → 900p (1600)
   * 900p (1600) → HD (1280 / 720p)
   * HD (1280 / 720p) → 540p (960)
   * **Abaixo de 720p:** mantém a resolução original (sem degrau inferior; jamais aumenta).

#### Roteamento de Hardware e Codecs

* **Hardware Dedicado vs CPU:** Se um encoder AV1 de GPU **passar no teste real** da Seção 4.1, exibir a opção de aceleração por hardware (`NVENC` / `QSV` / `AMF`) com **contorno visual de destaque** como preferível para velocidade, mantendo a opção de CPU (`SVT-AV1`) para máxima eficiência de compressão.
* **Codec Padrão:** `AV1` (`libsvtav1` na CPU ou `av1_nvenc`/`av1_qsv`/`av1_amf` na GPU).
* **Caixa de Compatibilidade Legada:** `VP9` (`libvpx-vp9`, sempre na CPU, com `-deadline good`). *(Codecs patenteados como H.264 e H.265 são excluídos).*

#### Perfis do Modo Básico e Modo Avançado (Vídeo)

| Modo | Perfil / Controle | Parâmetros `libsvtav1` (CPU) | Parâmetros `libvpx-vp9` (Legado) | Parâmetros GPU ⚙️ A CALIBRAR |
| :--- | :--- | :--- | :--- | :--- |
| **Básico** | **Baixa Compressão** (Alta Qualidade) | `-crf 34 -preset 7` | `-crf 32 -b:v <teto>k -deadline good -cpu-used 3 -row-mt 1` | Qualidade de referência `30` |
| **Básico** | **Média Compressão** (Recomendado) | `-crf 40 -preset 7` | `-crf 36 -b:v <teto>k -deadline good -cpu-used 3 -row-mt 1` | Qualidade de referência `34` |
| **Básico** | **Alta Compressão** (Compacto) | `-crf 46 -preset 7` | `-crf 40 -b:v <teto>k -deadline good -cpu-used 4 -row-mt 1` | Qualidade de referência `38` |
| **Avançado** | **Qualidade Constante (RF/CRF)** | Slider `RF 28 a 48` (com dicas por resolução) | Slider `CRF 30 a 42` | Slider de referência `28 a 40` |
| **Avançado** | **Taxa Média Dinâmica (VBR)** | `-b:v <Meta>k -maxrate <1.6×>k -bufsize <3.0×>k` | `-b:v <Meta>k -maxrate <1.6×>k -bufsize <3.0×>k` | `-b:v <Meta>k -maxrate <1.6×>k -bufsize <3.0×>k` |
| **Avançado** | **Velocidade do Encoder (Preset)** | Recortado de `5 a 9` (**Preset 7** destacado como *Sweet Spot*; `<5` e `10+` bloqueados) | `cpu-used` de `2 a 4` (`-row-mt 1` fixo) | Presets nativos de velocidade/qualidade |
| **Avançado** | **Privacidade de Metadados** | Padrão: `-map_metadata 0` \| Se marcado excluir: `-map_metadata -1` | Idem | Idem |

`<teto>` no VP9 = 1,6 × taxa de vídeo original (se desconhecida, `-b:v 0`).

**Tradução da "qualidade de referência" para cada encoder de GPU** (cada encoder tem flags e escalas próprias; não existe `-cq` universal):

| Encoder | Modo de qualidade constante | Observação (verificada em `docs/sidecars.md`) |
| :--- | :--- | :--- |
| `av1_nvenc` | `-preset p5 -tune hq -rc vbr -cq <N> -b:v 0` | `-cq` (0..63) só tem efeito com `-rc vbr`. |
| `av1_qsv` | `-preset medium -global_quality <N>` | Modo ICQ; exige `-pix_fmt p010le` ou `nv12` (não aceita `yuv420p`). |
| `av1_amf` | `-quality balanced -rc cqp -qp_i <N'> -qp_p <N'> -qp_b <N'>` | Escala de `-qp_i`/`-qp_p`/`-qp_b` é 0–255 (`N' = round(N * 4)` para mapear a referência 28–40 na faixa ~112–160, documentado em `docs/calibracao.md`). |

A Fase 1 deve registrar as faixas reais com `ffmpeg -h encoder=<nome>`; a Fase 3 calibra os valores para que cada perfil de GPU tenha qualidade visual comparável ao perfil equivalente da CPU.

### 4.4. Motor de Áudio (`🎵 Áudio`)

Aplicado tanto a arquivos de áudio autônomos quanto às faixas de áudio internas dos vídeos:

* **Padrão Moderno:** **Xiph Opus (`libopus`)** — saída de arquivos autônomos em `.opus` (Ogg).
  * **Baixa Compressão (Alta Fidelidade):** `-c:a libopus -b:a 128k -vbr on`
  * **Média Compressão (Equilibrado — Padrão):** `-c:a libopus -b:a 96k -vbr on` *(transparência perceptual em estéreo)*
  * **Alta Compressão (Compacto / Voz):** `-c:a libopus -b:a 64k -vbr on`
  * **Escala por canais:** as taxas acima são para estéreo. Mono = 0,5×; 5.1 = 2,5×; 7.1 = 3×. O layout `5.1(side)` deve ser remapeado para `5.1` antes do `libopus` (que o rejeita).
* **Caixa de Compatibilidade Legada:** **MP3 (`libmp3lame`)** — saída `.mp3` com `-id3v2_version 3`.
  * Exibe aviso visual amarelo se selecionada a opção de Alta Compressão: *"O formato MP3 apresenta perda perceptível de agudos em taxas reduzidas."*
  * **Níveis MP3:** Baixa Comp.: `192k` | Média: `128k` | Alta Comp.: `96k` (escala por canais idem).
* **Metadados de Áudio:** Mantém tags (Artista, Álbum, Capa, Ano) por padrão (`-map_metadata 0`). No Modo Avançado, permite limpar tags (`-map_metadata -1`).
  * **Capa embutida — MP3:** `-map 0:a -map 0:v? -c:v copy -disposition:v attached_pic`.
  * **Capa embutida — Opus/Ogg:** verificado na Fase 1 (`docs/sidecars.md` §3e) que o muxer Ogg/Opus do FFmpeg 9.0.2 rejeita streams de vídeo (`attached_pic` falha com `exit=-22: Unsupported codec id`). Portanto, para `.opus` o Rust extrai a capa da origem e gera a tag Vorbis `METADATA_BLOCK_PICTURE` (bloco *picture* FLAC tipo 3 codificado em base64) passada via `-metadata:s:a:0 METADATA_BLOCK_PICTURE=<base64>` (com `-map 0:a` sem `-map 0:v`). Se a extração da capa falhar, a interface exibe o aviso *"Capa não pôde ser mantida"* — nunca descarta em silêncio.

### 4.5. Motor de Imagem (`🖼️ Imagem`)

* **Entradas otimizáveis:** JPEG e PNG. Arquivos já em formato moderno (`.avif`, `.webp`, `.heic`, `.jxl`) e formatos animados (GIF/APNG) são mantidos como estão (passthrough) com o selo *"Formato já otimizado ou não suportado (Original mantido)"*, para evitar perda geracional.
* **Padrão Moderno:** **AVIF** via sidecar `avifenc` (`-q <Q> -s 6 --jobs all`)
  * **Baixa Compressão (Alta Qualidade):** `Q 80`
  * **Média Compressão (Equilibrado — Padrão):** `Q 68`
  * **Alta Compressão (Compacto):** `Q 52`
* **Caixa de Compatibilidade Legada:** **WebP** via sidecar `cwebp` (`-q <Q> -m 6 -mt`)
  * **Níveis WebP:** Baixa Comp.: `Q 85` | Média: `Q 75` | Alta Comp.: `Q 60`.
* **Metadados de Imagem:**
  * **Padrão:** Preserva integralmente os dados EXIF, data da foto, modelo da lente/câmera, geolocalização GPS e perfil de cores ICC (`avifenc` copia EXIF/XMP/ICC por padrão; no `cwebp` é **obrigatório** passar `-metadata all`, pois o padrão dele é descartar tudo).
  * **Modo Avançado:** Oferece o toggle `[ ] Excluir metadados EXIF e GPS`, que remove dados de identificação e localização mantendo exclusivamente o perfil de cor ICC (`avifenc --ignore-exif --ignore-xmp`; `cwebp -metadata icc`).
  * **Orientação:** a orientação EXIF deve continuar correta na saída mesmo com metadados removidos (⚙️ verificar na Fase 3 com fotos giradas).
* **Paralelismo:** até `max(1, núcleos/2)` imagens codificadas simultaneamente.

---

## 5. Estimativa Prévia de Tamanho

Conectada diretamente ao Painel de Mídias, atualizada sempre que o usuário altera uma opção:
* **No modo Taxa Média (VBR kbps):** Cálculo direto:

  $$\text{Tamanho (bytes)} \approx \frac{(\text{kbps}_{\text{vídeo}} + \text{kbps}_{\text{áudio}}) \times 1000}{8} \times \text{Duração (s)} \times 1{,}02$$

  (o fator 1,02 cobre a sobrecarga do contêiner).
* **No modo Qualidade Constante (RF/CRF) e Imagens:** Como a compressibilidade depende da entropia visual de cada cena, exibe uma **faixa preditiva aproximada** (ex: `~18 MB a 25 MB (-55%)`) calculada a partir da resolução, duração e bitrate original lidos pelo `ffprobe`, tanto individualmente por arquivo quanto no somatório total do lote. A estimativa nunca é exibida acima do tamanho original (a Trava Anti-Inflação garante esse teto).

---

## 6. Trava Defensiva Anti-Inflação (Regra de Ouro no Backend)

Executada **obrigatoriamente após a conversão de cada mídia e antes da decisão de empacotamento (`.7z`/`.zip`) ou salvamento final**:

1. O arquivo recém-convertido é gerado em um caminho temporário seguro (`arquivo_temp`), **no mesmo volume do destino final** (para permitir renomeação atômica).
2. O processo deve ter terminado com código 0 e o `arquivo_temp` deve ter tamanho > 0 (no vídeo/áudio, a duração relida pelo `ffprobe` deve coincidir com a original com tolerância de 1 s). Falha em qualquer verificação = tratado como "NÃO".
3. O backend em Rust compara em bytes: `Tamanho(arquivo_temp) < Tamanho(arquivo_original)`.
4. **Se `SIM` (Menor):** O arquivo temporário é aprovado e segue para a etapa seguinte (empacotamento ou destino final), registrando a porcentagem economizada.
5. **Se `NÃO` (Inflou, empatou ou falhou):**
   * O `arquivo_temp` é imediatamente deletado.
   * O `arquivo_original` intacto assume o lugar no fluxo (se o usuário pediu para empacotar tudo em `.7z`, o original vai para o pacote sem inflar o lote).
   * A interface exibe um selo informativo não-intrusivo: *"Já estava no limite ótimo de compressão (Original mantido)"* (ou, em caso de falha, *"Não foi possível otimizar (Original mantido)"* com o detalhe do erro disponível ao clicar).

---

## 7. Motor de Compactação Geral (`.7z` Zstandard / `.zip` Deflate)

Acionado diretamente para lotes sem mídia, quando o usuário recusa otimizar mídias ou quando responde **`SIM`** em *"Empacotar tudo num único arquivo?"* após a Trava Anti-Inflação.

* **Execução via Sidecar:** Invoca o binário `7z` da Seção 2 de forma **não interativa**: stdin nulo, `-y`, `-sccUTF-8`, `-bsp1` (progresso em stdout), `-mmt=on` e a lista de arquivos via arquivo de lista UTF-8 (`@lista.txt`), evitando o limite de tamanho da linha de comando.
* **Modo Básico:**
  * **Padrão:** Formato `.7z` com algoritmo **Zstandard (`-t7z -m0=zstd`)**.
  * **Níveis Básicos (Zstd):**
    * ⚡ **Rápido:** Nível `3` (`-mx=3`, velocidade > 250 MB/s)
    * ⚖️ **Equilibrado (Padrão):** Nível `7` (`-mx=7`, ponto doce de eficiência)
    * 🗜️ **Máximo:** Nível `15` (`-mx=15`, alta densidade sem travar a máquina)
  * **Caixa de Compatibilidade Legada:** Se marcada, altera o contêiner para `.zip` com algoritmo `Deflate` (`-tzip -mm=Deflate -mx=5`).
  * **Aviso de Compatibilidade:** abaixo da opção `.7z` Zstd, exibir a nota *"Para abrir este pacote, o destinatário precisa de 7-Zip-zstd, NanaZip ou PeaZip (o 7-Zip padrão e o Explorador do Windows não abrem Zstd). Use a opção .zip para máxima compatibilidade."*
* **Modo Avançado:**
  * Seleção livre entre `Zstd (.7z)` e `Deflate (.zip)`.
  * Slider de nível Zstandard **travado entre `3 e 19`** (níveis negativos e `--ultra 20–22` estão bloqueados):
    * 🟢 **Verde (3–9):** Rápido e altamente eficiente.
    * 🟡 **Amarelo (10–15):** Alta densidade, maior uso de CPU.
    * 🔴 **Vermelho (16–19):** Alerta de retorno decrescente e processamento lento.
* **Criptografia Simples (Sim / Não):**
  * **`.7z`:** solicita senha (com confirmação) e aplica **AES-256** com ocultação completa da árvore de arquivos (`-p<SENHA> -mhe=on`), garantindo que os nomes dos arquivos internos não sejam legíveis antes da descriptografia.
  * **`.zip`:** é **obrigatório** usar `-mem=AES256` (sem isso o 7-Zip usa o ZipCrypto, que é fraco). A interface avisa: *"No formato .zip os nomes dos arquivos continuam visíveis, e o Explorador do Windows não abre ZIP com AES-256."*
  * **Passagem segura de senha via stdin (verificada na Fase 1, `docs/sidecars.md` §3c.5):**
    * **Na criação (`7z a`):** passar a flag `-p` **sem valor** e escrever `<SENHA>\n<SENHA>\n` (senha + confirmação) no `stdin` do processo filho, fechando o `stdin` em seguida.
    * **Na listagem/extração (`7z l -slt` / `7z x`):** **omitir** a flag `-p` (pois `-p` vazio na leitura é interpretado como senha vazia `""` e falha com `exit=2`) e, quando houver senha informada pelo usuário, escrever `<SENHA>\n` no `stdin`. Quando não houver senha ainda (inspeção inicial), fechar o `stdin` imediatamente (nulo), fazendo o `7z` falhar em ~100 ms (`exit=255` / `Enter password`) se o cabeçalho estiver criptografado (`-mhe=on`). A senha nunca é passada na linha de comando nem registrada em logs.

---

## 8. Destino dos Arquivos (Saída Final)

Para arquivos mantidos soltos ou para o pacote final gerado:

1. **📁 Salvar em Outra Pasta (Padrão Recomendado — Destaque Verde):** Salva os arquivos em um diretório escolhido pelo usuário ou subpasta dedicada, recriando a estrutura relativa de subpastas do lote e mantendo os originais intocados.
2. **✏️ Renomear (`_omega`):** Salva no mesmo diretório dos originais adicionando o sufixo `_omega` antes da extensão (ex: `video_omega.mkv`, `foto_omega.avif` — a extensão reflete o novo formato). Se o nome já existir, usa `_omega (2)`, `_omega (3)`, etc. Nunca sobrescreve arquivos existentes.
3. **🔥 Substituir Originais (Destaque de Alerta Vermelho):** Exibe modal de confirmação explícito: *"Atenção: Os arquivos originais serão removidos e substituídos pelas versões otimizadas. O recomendado é salvar em outra pasta, conferir o resultado e só depois excluir os originais."*
   * O original só é removido **depois** que a nova versão foi gravada e validada (Seção 6). Arquivos em que a Trava Anti-Inflação manteve o original não são tocados.
   * Os originais são enviados para a **Lixeira do sistema** (crate `trash`). Se a Lixeira não estiver disponível (ex.: unidade de rede), um segundo modal informa que a remoção será **permanente** e exige nova confirmação.

---

## 9. Navegador de Pacotes Simples (Estilo NanaZip Minimalista)

Quando o usuário abre ou arrasta um arquivo `.7z` ou `.zip` existente para inspeção, o aplicativo exibe uma visualização limpa de gerenciamento de pacotes (sem ferramentas complexas de benchmark ou configurações supérfluas):

* **Inspeção Instantânea Zero-Cache:** O Rust executa `7z l -slt -sccUTF-8 -y <arquivo>` (stdin nulo, para nunca travar aguardando senha) para ler apenas o cabeçalho em milissegundos, convertendo a saída em uma árvore JSON renderizada na interface sem extrair gigabytes para o disco.
* **Detecção de Árvore Criptografada (`-mhe=on`):** Se a listagem falhar por cabeçalho criptografado (mensagem de senha necessária/incorreta), exibe imediatamente um modal limpo de autenticação e repete a listagem com a senha antes de listar os itens. Senha incorreta mantém o modal aberto com mensagem de erro.
* **Colunas Visíveis:** Nome do arquivo/pasta (com ícone semântico por tipo), Tipo, Tamanho Original, Tamanho Comprimido (com `%` de redução) e Data de Modificação. Em `.7z` sólidos, o tamanho comprimido é registrado por bloco e não por arquivo; nesses itens a coluna exibe `—`.
* **Barra de Ações Rápidas (1 Clique):**
  * `⬅️ Voltar / Subir Nível` + Barra de caminho navegável (*breadcrumbs*).
  * `📂 Extrair Tudo Aqui` (cria pasta com o nome do arquivo; se já existir, `nome (2)`).
  * `🎯 Extrair Selecionados` (extrai apenas os itens marcados para a pasta desejada, preservando a estrutura).
  * `👁️ Pré-visualizar` (ao dar duplo clique em uma imagem, áudio ou vídeo dentro do pacote, extrai apenas aquele item individual para uma pasta temporária volátil e o abre no aplicativo padrão do sistema via `tauri-plugin-opener`). A pasta temporária é apagada ao fechar o pacote e ao encerrar o app.

---

## 10. Roteiro de Implementação Modular para Orquestração de IA

Para que o Agente Orquestrador (Architect) delegue tarefas sem erros aos Subagentes de Código (Coder), o desenvolvimento deve seguir estritamente estas 5 fases sequenciais:

* **Fase 1 — Esqueleto Tauri v2 + Sidecars:** Configurar o projeto Tauri + React + Tailwind, obter e registrar os sidecars (`ffmpeg`, `ffprobe`, `avifenc`, `cwebp`, `7z` + `7z.dll`) com script reprodutível de download/verificação, comprovar os encoders obrigatórios e a paridade de CLI do `7z` (registrado em `docs/sidecars.md`), e criar o detector de GPU (lista + teste real de 1 quadro) e o leitor JSON do `ffprobe` com classificação de categorias.
* **Fase 2 — Interface do Fluxograma e Estado Condicional:** Implementar a zona de Drag & Drop, triagem automática (Com Mídia vs. Sem Mídia vs. Pacote `.7z`/`.zip`), modal Lossy, Cartões de Mídia condicionais (Modo Básico e Modo Avançado com o toggle de metadados) e cálculo de Estimativa de Tamanho.
* **Fase 3 — Motor de Mídia + Trava Anti-Inflação:** Implementar o construtor de comandos FFmpeg/avifenc/cwebp em Rust seguindo todas as regras da Seção 4 (cadeia única de filtros, mapeamento de faixas, contêiner de saída, metadados), captura de progresso em tempo real, calibração dos perfis de GPU (`docs/calibracao.md`) e a função obrigatória da **Trava Defensiva Anti-Inflação** antes da etapa de empacotamento.
* **Fase 4 — Motor de Compactação Geral (`7z-zstd`) e Destinos:** Implementar a criação de pacotes `.7z` (`-m0=zstd`, níveis 3 a 19, `-mhe=on`) e `.zip` (`Deflate`, `-mem=AES256`), além da lógica segura e atômica dos 3 modos de destino (`Outra Pasta`, `Renomear` e `Substituir` com modal de alerta e Lixeira).
* **Fase 5 — Navegador de Pacotes Simples:** Implementar o parser de `7z l -slt`, a tabela navegável em árvore, o prompt de senha AES-256 e as ações de extração seletiva e pré-visualização rápida.

Cada fase só é considerada concluída quando o Verificador aprovar: build sem erros (`cargo check`, `cargo test`, `npm run build`), testes unitários dos construtores de comando e verificação manual dos critérios da fase.

---

## 11. Registro de Revisão (Rev. 2 — correções em relação ao documento original)

| # | Seção | Problema no original | Correção |
| :--- | :--- | :--- | :--- |
| 1 | 4.3 | Múltiplos `-vf` separados (`bwdif`, `hqdn3d`, `scale`): o FFmpeg aplica só o último, então desentrelaçamento/escala seriam ignorados. | Cadeia única de filtros com ordem definida. |
| 2 | 4.3 | Step-down "≤720p → 540p" **aumentava** vídeos menores que 540p; `scale=-2:'min(ih,1080)'` quebra vídeos verticais. | Classes pelo lado maior, nunca aumenta, dimensões pares calculadas em Rust. |
| 3 | 4.1 / 4.3 | VideoToolbox/"Metal" não codifica AV1; `ffmpeg -encoders` só mostra o que foi compilado, não se a GPU suporta. | macOS só CPU; teste real de 1 quadro por encoder. |
| 4 | 4.3 | `-cq` usado para todas as GPUs; AMF e QSV usam flags e escalas diferentes. | Tabela de tradução por encoder + calibração. |
| 5 | 4.3 | VP9 `-b:v 0` + `-maxrate` não funciona. | Teto via `-b:v` (*constrained quality*) e `-deadline good`. |
| 6 | 4.3 | Sem regra de mapeamento: o FFmpeg manteria só 1 áudio e descartaria legendas; capas seriam recodificadas como vídeo; contêiner de saída indefinido. | `-map 0:V? -map 0:a? -map 0:s?`, regra de contêiner MP4/MKV. |
| 7 | 4.5 / 2 | Os muxers AVIF/WebP do FFmpeg não gravam EXIF/GPS → a política de preservação de metadados seria violada. `Q 80` não é parâmetro do FFmpeg. | Sidecars `avifenc` e `cwebp` (`-metadata all`). |
| 8 | 2 | `mcmilk/7-Zip-zstd` só existe para Windows; o app é multiplataforma. | p7zip com Zstd no Linux/macOS (ou `sevenz-rust2` como alternativa), com verificação de paridade. |
| 9 | 7 | `.zip` com senha usa ZipCrypto por padrão (fraco); ZIP não oculta nomes. | `-mem=AES256` obrigatório + aviso. |
| 10 | 7 / 9 | `7z` pode travar aguardando senha no stdin; listas longas estouram a linha de comando. | Execução não interativa, `@lista.txt`, modal de senha baseado em erro. |
| 11 | 7 | `.7z` Zstd não abre no 7-Zip padrão/Explorador — risco para o destinatário. | Aviso de compatibilidade na UI. |
| 12 | 5 | Fórmula VBR misturava kbit com bytes. | Divisão por 8 e fator de contêiner. |
| 13 | 6 / 8 | Sem validação da saída nem escrita atômica; "Substituir" apagava permanentemente. | Validação (código de saída, duração), temp no mesmo volume, originais para a Lixeira. |
| 14 | 4.4 | Opus 96k para 5.1 é insuficiente; `5.1(side)` falha no libopus; capa em Ogg não é garantida. | Escala por canais, remapeamento, fallback `METADATA_BLOCK_PICTURE`. |
| 15 | 9 | % comprimido por arquivo não existe em `.7z` sólido. | Coluna exibe `—` nesses casos. |
| 16 | 2 | Evermeet é só `x86_64`; licenças GPL/LGPL não mencionadas. | Builds arm64 + `THIRD_PARTY_LICENSES.md`. |
