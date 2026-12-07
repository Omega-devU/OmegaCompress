# OmegaCompress

*Read in [English](README.md).*

**OmegaCompress** é um aplicativo desktop (Windows e Linux) para otimizar mídias e compactar arquivos **100% localmente no seu computador**, sem nuvem, sem conta e sem telemetria. Ele combina conversão inteligente de imagens, vídeos e áudios com empacotamento moderno em `.zst` / `.tar.zst`, `.7z` e `.zip`, além de um **Visualizador de Pacotes** integrado.

## Principais recursos

- **Otimização inteligente de mídia**
  - **Imagens:** conversão para **AVIF** (com opção sem perdas), **WebP**, **JPEG** ou **PNG**, com **limite de FPS** e **redução de cintilação** para animações e teto opcional de resolução em pixels para reduzir apenas fotos acima do limite.
  - **Vídeos (edição pública):** codificação em **AV1** (CPU com SVT-AV1 ou aceleração por GPU quando disponível — NVIDIA NVENC, Intel Quick Sync, AMD AMF no Windows e VA-API/NVENC no Linux) e **VP9** por CPU. Vídeos H.264 e áudio AAC são aceitos como entrada.
  - **Áudios:** conversão para **Opus** ou **MP3**, com opção de **converter para mono**.
  - **Triagem e proteção contra aumento de tamanho:** identifica mídias já eficientes para preservar o original por padrão e descarta qualquer conversão que fique maior em disco.
- **Estimativa prévia com amostra real:** calcula o tamanho previsto antes de iniciar e permite rodar **Testar amostra** em trechos reais das mídias e arquivos empacotados.
- **Metadados sem recodificar:** no modo **Manter original**, permite remover ou editar metadados (título, autor, data e comentário) preservando pixels, fluxos originais, orientação e perfil de cor.
- **Empacotamento e saída personalizada:**
  - Salve arquivos separados ou empacote em **`.zst` / `.tar.zst` (Zstandard)**, **`.7z` (Zstandard ou LZMA2)** ou **`.zip` (Deflate)**, com criptografia **AES-256** opcional e divisão em múltiplos volumes.
  - No **Modo Avançado**, organize a saída **por tipo de arquivo** ou **por extensão**, misture pacotes e arquivos soltos ou exclua itens da saída final.
- **Destinos seguros e economia de espaço em disco:**
  - Salve em pasta escolhida, renomeie com `_omega` ou substitua originais com envio para a Lixeira após validação.
  - **Liberar espaço após cada arquivo (Modo Avançado):** disponível para arquivos separados e para pacote único `.zip` ou `.tar.zst` sem senha — grava, valida e salva ponto de retomada antes de excluir cada original, permitindo retomar ou publicar o pacote parcial em caso de interrupção.
- **Visualizador de Pacotes integrado:** abra, pré-visualize e extraia pacotes `.zip`, `.7z`, `.tar.zst`, `.zst` e outros diretamente em uma janela separada, inclusive com suporte a senha.
- **Interface prática:** Modo Padrão e Modo Avançado, edição individual por arquivo, controle de threads da CPU, tema claro/escuro/sistema, ajuste de escala da interface e suporte a **Português (Brasil)** e **Inglês**.

## Privacidade

Todo o processamento acontece exclusivamente na sua máquina. Nenhum arquivo, metadado ou estatística de uso é enviado pela internet.

## Nota sobre a Edição Pública

A edição pública utiliza exclusivamente codecs livres/abertos na codificação (**AV1**, **VP9**, **AVIF**, **WebP**, **Opus**, **MP3**) e habilita aceleração de hardware apenas para **AV1**. Arquivos **HEIC**, **HEIF** e vídeos **HEVC** são tratados como arquivos comuns para cópia ou empacotamento. Consulte [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) e os arquivos de licença da Release para detalhes completos e código-fonte do FFmpeg.

## Instalação (Edição Pública)

Baixe os instaladores na aba **[Releases](https://github.com/Omega-devU/OmegaCompress/releases)**:

### Windows (x64)
- **Instalador:** execute `OmegaCompress-Public_0.7.0_x64-setup.exe`. No final da instalação, você pode optar por adicionar **Compactar com OmegaCompress Public** e **Abrir no OmegaCompress Public** ao menu de contexto do Explorador (no Windows 11, em *Mostrar mais opções*).
- **Versão portátil (portable):** extraia `OmegaCompress-Public_0.7.0_x64-portable.zip` e execute `OmegaCompress.exe` dentro da pasta extraída.

### Linux (x86_64 / amd64)

- **Flatpak:**
```sh
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install --user ./OmegaCompress-Public_0.7.0_x86_64.flatpak
flatpak run com.omegacompress.public
```

- **RPM (Fedora / DNF):**
```sh
sudo dnf install ./OmegaCompress-Public_0.7.0_x86_64.rpm
omegacompress-public
```

- **DEB (Ubuntu / Debian / APT):**
```sh
sudo apt install ./OmegaCompress-Public_0.7.0_amd64.deb
omegacompress-public
```

Para adicionar ações no menu de contexto do **Dolphin** (KDE), baixe `integrate-linux-menu.sh` da Release e execute:
```sh
bash integrate-linux-menu.sh install
```

## Apoio, Contato e Créditos

- Criado com auxílio de IA (Gemini e GPT).
- Sugestões, relatos de bugs ou parcerias: [uomega_dev@proton.me](mailto:uomega_dev@proton.me)
- Se o **OmegaCompress** for útil para você, considere apoiar o desenvolvimento no **[Ko-fi](https://ko-fi.com/omega_dev)**.
