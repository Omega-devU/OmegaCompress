# OmegaCompress — Calibração de Parâmetros e Testes Reais (`docs/calibracao.md`)

Gerado na Fase 3 (`@probe`) contra os binários reais em `src-tauri/binaries/` (`x86_64-pc-windows-msvc`).

---

## 1. Resolução de Nomes de Sidecar (`tauri-plugin-shell` v2)

* `src-tauri/tauri.conf.json` registra `"binaries/ffmpeg"`, `"binaries/ffprobe"`, `"binaries/avifenc"`, `"binaries/cwebp"` e `"binaries/7z"` em `bundle.externalBin`.
* Em tempo de build, o `tauri-build` copia os executáveis para o diretório do binário principal (`src-tauri/target/debug/ffmpeg.exe`, `ffprobe.exe`, `avifenc.exe`, `cwebp.exe`, `7z.exe`) removendo o prefixo `binaries/` e o sufixo de target triple.
* `tauri_plugin_shell::ShellExt::sidecar(name)` extrai `file_name()` e resolve ao lado de `current_exe()`, portanto `.sidecar("ffmpeg")`, `.sidecar("ffprobe")`, `.sidecar("avifenc")` e `.sidecar("cwebp")` em `probe.rs`, `gpu.rs` e `anti_inflation.rs` estão corretos.

---

## 2. Detecção de Hardware AV1 no Host de Teste

Execução do teste real de 1 quadro (`ffmpeg -hide_banner -nostdin -f lavfi -i color=black:s=256x256:d=0.1 -frames:v 1 -c:v <encoder> -f null -`):

| Encoder | Resultado no host atual | Observação |
| :--- | :--- | :--- |
| `av1_nvenc` | `exit=-1` *(sem hardware NVENC AV1)* | Filtrado corretamente por `detect_gpu()` |
| `av1_qsv` | `exit=-40` *(sem hardware QSV AV1)* | Filtrado corretamente por `detect_gpu()` |
| `av1_amf` | `exit=-1313558101` *(sem hardware AMF AV1)* | Filtrado corretamente por `detect_gpu()` |

`detect_gpu()` retorna `[]` nesta máquina, mantendo apenas `libsvtav1` (CPU) e `libvpx-vp9` (legado) ativos.

---

## 3. Tabela Calibrada de Perfis de Vídeo (CPU + GPU)

Com base nas faixas reais obtidas em `docs/sidecars.md` §3b (`ffmpeg -h encoder=...`):

| Perfil | `libsvtav1` (CPU) | `libvpx-vp9` (Legado) | `av1_nvenc` (`0..63`) | `av1_qsv` (ICQ) | `av1_amf` (CQP `0..255`, `N' = 4×N`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Baixa Compressão** | `-preset 7 -crf 34` | `-crf 32 -deadline good -cpu-used 3` | `-preset p5 -tune hq -rc vbr -cq 30 -b:v 0` | `-preset medium -global_quality 30` | `-quality balanced -rc cqp -qp_i 120 -qp_p 120 -qp_b 120` |
| **Média Compressão (Padrão)** | `-preset 7 -crf 40` | `-crf 36 -deadline good -cpu-used 3` | `-preset p5 -tune hq -rc vbr -cq 34 -b:v 0` | `-preset medium -global_quality 34` | `-quality balanced -rc cqp -qp_i 136 -qp_p 136 -qp_b 136` |
| **Alta Compressão** | `-preset 7 -crf 46` | `-crf 40 -deadline good -cpu-used 4` | `-preset p5 -tune hq -rc vbr -cq 38 -b:v 0` | `-preset medium -global_quality 38` | `-quality balanced -rc cqp -qp_i 152 -qp_p 152 -qp_b 152` |
| **Avançado (Slider)** | `RF 28..48`, `Preset 5..9` | `CRF 30..42`, `cpu-used 2..4` | `N 28..40` | `N 28..40` | `N 28..40` → `QP 112..160` |
| **Pixel Format** | `yuv420p10le` | padrão FFmpeg | `p010le` *(fallback `nv12`)* | `p010le` *(fallback `nv12`; `yuv420p` não suportado)* | `p010le` *(fallback `nv12`)* |

> **Nota sobre GPU:** Neste host não há GPU com codificador AV1 dedicado (RTX 40+, Intel Arc ou Radeon RX 7000+); os comandos de GPU foram validados quanto à sintaxe das opções contra `ffmpeg -h encoder=...` em `docs/sidecars.md` §3b e a equivalência visual do `av1_amf` (`4×N`) permanece marcada para ajuste fino em hardware RX 7000+ quando disponível.

---

## 4. Medições Reais de Codificação (`src-tauri/binaries/`)

### Vídeo (2 s, `1280×720`, `30 fps`, origem sintética H.264 CRF 12 + AAC 192 kbps)

| Saída / Perfil | Tamanho (bytes) | Redução vs. Original | Observação |
| :--- | ---: | ---: | :--- |
| Original (`src.mp4`) | `1,736,124` | — | H.264 + AAC |
| `libsvtav1` Média (`preset 7`, `crf 40`, `yuv420p10le`, `tune=2`, `hqdn3d`, `libopus 96k`) | `365,222` | `-79.0%` | Aprovado pela Trava Anti-Inflação; duração preservada (`ffprobe`) |
| `libvpx-vp9` Média (`crf 36`, `deadline good`, `cpu-used 3`, `row-mt 1`, `hqdn3d`, `libopus 96k`) | `712,081` | `-59.0%` | Aprovado pela Trava Anti-Inflação |

### Imagem (`512×512` PNG sintético `testsrc2`)

| Saída / Perfil | Tamanho (bytes) | Redução vs. Original |
| :--- | ---: | ---: |
| Original (`img.png`) | `31,143` | — |
| `avifenc -q 68 -s 6 --jobs all` | `7,794` | `-75.0%` |
| `cwebp -q 75 -m 6 -mt -metadata all` | `9,308` | `-70.1%` |

### Áudio com Capa Embutida em `.opus` (`METADATA_BLOCK_PICTURE`)

* Confirmado em teste real (`real_sidecars_encode_and_anti_inflation_e2e` e teste `ffmetadata`):
  * Para capas pequenas (`<= 8000` chars base64), `-metadata:s:a:0 METADATA_BLOCK_PICTURE=<b64>` grava a capa com `exit=0`.
  * Para capas maiores (evitando o limite de 32 KB de linha de comando no Windows `CreateProcess`), a gravação via arquivo temporário `;FFMETADATA1` (`-i meta.txt -map 0:a -map_metadata 0 -map_metadata:s:a:0 1:s:0`) também termina com `exit=0`, e o `ffprobe` subsequente detecta a capa como stream `attached_pic` na saída `.opus`.
