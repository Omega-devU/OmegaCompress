# Referências para decidir quando reotimizar arquivos

Pesquisa de 24/11/2026 para a edição local. As faixas publicadas têm finalidades diferentes, como imagens para a web, vídeo sob demanda e distribuição de áudio. O tamanho ajuda a decidir se vale tentar compactar. A qualidade de um arquivo também depende do conteúdo, do encoder e das perdas já introduzidas. As faixas propostas para o OmegaCompress precisam de calibração antes de virar padrões definitivos.

## Vídeo

Usar o codec e o bitrate médio da faixa principal, as dimensões e o FPS real. Em um contêiner `MP4`, `MKV`, `MOV`, `AVI`, `WebM`, `M4V`, `WMV`, `FLV`, `MPEG/MPG`, `TS/MTS/M2TS`, `3GP` ou `OGV`, a extensão pode reunir codecs diferentes. Se o bitrate da faixa estiver ausente, usar os bytes dos pacotes da faixa por duração quando a amostra permitir. O bitrate total inclui áudio, outras faixas e cabeçalhos. Tratar o total como limite superior e evitar ativar recompressão com base nele quando ficar alto. [Formatos e contêineres do FFmpeg](https://ffmpeg.org/ffmpeg-formats.html)

Faixas iniciais de referência do OmegaCompress para SDR a 24–30 fps, em **Mb/s da faixa de vídeo**. São intervalos propostos para triagem. Os números de VP9 partem das recomendações VOD do Google. Para HEVC e AVC, a escada da Apple fornece referências de distribuição. As faixas de AV1 são provisórias e mais amplas, pois o material público do Netflix usa ajuste por conteúdo. As referências de upload e transmissão ao vivo têm outro objetivo e podem pedir taxas maiores. [Google VP9](https://developers.google.com/media/vp9/settings), [Apple HLS](https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices/), [Netflix AV1](https://netflixtechblog.com/bringing-av1-streaming-to-netflix-members-tvs-b7fc88e42320), [YouTube Live](https://support.google.com/youtube/answer/2853702?hl=en)

| Resolução | AV1 | HEVC / H.265 | VP9 | AVC / H.264 |
| --- | ---: | ---: | ---: | ---: |
| 360p | 0,20–0,50 | 0,15–0,65 | 0,28–0,65 | 0,36–0,95 |
| 480p | 0,35–0,90 | 0,45–1,20 | 0,51–1,20 | 0,75–1,80 |
| 720p | 0,70–2,00 | 0,90–3,40 | 1,00–2,50 | 2,00–4,50 |
| 1080p | 1,20–3,50 | 1,70–5,80 | 1,80–4,50 | 4,00–7,80 |
| 1440p | 2,50–6,00 | 3,50–8,10 | 6,00–9,00 | Amostrar |
| 2160p | 4,00–12,00 | 8,00–16,80 | 12,00–18,00 | Amostrar |

- **AV1, HEVC, VP9 e AVC:** preservar por padrão abaixo do teto da faixa. Acima, manter uma margem de dúvida. Para o primeiro piloto, considerar um arquivo claramente acima da faixa a partir de **1,5× o teto** em SDR com metadados confiáveis. O limite inferior descreve uma referência de distribuição e um arquivo abaixo dele continua candidato a preservação. Quando houver uma amostra real, usar a economia esperada ao decidir se vale recodificar.
- **Outros FPS, HDR e formatos de tela:** consultar faixas separadas para 50/60 fps. Como referência, o alvo VP9 VOD de 1080p passa de 1,8 para 3 Mb/s, enquanto a Apple publica níveis distintos de HEVC para HDR. Em VFR sem média confiável, HDR desconhecido, resolução atípica, vídeo entrelaçado, muito grão ou movimento intenso, indicar **Vale testar amostra** se a classificação for incerta. [Google VP9](https://developers.google.com/media/vp9/settings), [Apple HLS](https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices/), [Netflix, codificação por cena](https://netflixtechblog.com/optimized-shot-based-encodes-for-4k-now-streaming-47b516b10bbb)
- **VP8, MPEG-1/2, MPEG-4 Part 2, WMV/VC-1, Theora, H.263, codecs antigos de FLV e codecs de edição como ProRes, DNx ou MJPEG:** avaliar com a amostra do codec de saída escolhido pelo usuário, levando em conta economia, compatibilidade, cor e faixas. Preservar material de edição e gravações de captura quando o usuário escolheu manter alta fidelidade. Encaminhar codecs reconhecidos sem faixa própria para o mesmo caminho de amostragem. [Codecs suportados pelo FFmpeg](https://ffmpeg.org/general.html)

**Exemplo solicitado:** interpretei `1700mbps` como **1.700 kb/s**, ou **1,7 Mb/s**. Em 1080p/30 fps, são aproximadamente **0,027 bit por pixel por quadro**, ou **12,75 MB por minuto de vídeo** antes de somar áudio. AV1 e HEVC nesse ponto seriam preservados como padrão. A leitura literal de 1.700 Mb/s seria cerca de 12,75 GB por minuto.

## Imagem

Para imagens estáticas comuns, calcular **bits por pixel** como `8 × bytes ÷ (largura × altura)`. Preferir os bytes da imagem principal quando os metadados disponibilizarem esse valor. O tamanho do arquivo completo é uma aproximação e pode incluir miniaturas, imagens auxiliares, perfis de cor e metadados. Em HEIF/HEIC, usar as dimensões da imagem composta quando houver tiles, evitando dividir o arquivo inteiro pelas dimensões de um único tile.

O WebM Project publicou percentis de tamanho para JPEG, WebP e AVIF de um levantamento de imagens da web. Na faixa de **0,6–0,7 MP**, as medianas móveis foram **1,47**, **0,66** e **0,63 bpp**, respectivamente. O intervalo P10–P90 abaixo descreve frequência no levantamento. Os testes comparativos de Google e Netflix mostram que a relação entre tamanho e fidelidade muda conforme o conteúdo e o tipo de codificação. [Levantamento WebM Project](https://github.com/webmproject/codec-compare/wiki/Bits-per-pixel-of-Internet-images), [Estudo WebP](https://developers.google.com/speed/webp/docs/webp_study), [Netflix/AOM, AVIF e HEIF](https://downloads.aomedia.org/assets/pdf/symposium-2019/slides/CyrilConcolato_Netflix-AVIF-AOM-Research-Symposium-2019.pdf)

| Formato | Faixa ou critério inicial |
| --- | --- |
| JPEG/JPG | **0,46–4,75 bpp** em 0,6–0,7 MP e **0,39–4,22** em 1–2 MP no levantamento. Usar percentis por resolução para comparar. |
| WebP | **0,20–2,09 bpp** em 0,6–0,7 MP e **0,15–1,92** em 1–2 MP no levantamento, agrupado por formato. Avaliar WebP sem perdas e animado à parte. |
| AVIF | **0,17–1,62 bpp** em 0,6–0,7 MP e **0,12–1,21** em 1–2 MP no levantamento, agrupado por formato. Aplicar o limiar automático a fotos estáticas comuns com características confirmadas. |
| HEIC/HEIF | **0,4–2,5 bpp** é uma faixa piloto para foto estática comum em HEVC. Determinar o codec interno e usar a faixa correspondente. A evidência de uma faixa geral de HEIC é mais limitada. [Apple, captura HEIF](https://developer.apple.com/documentation/avfoundation/capturing-still-and-live-photos?changes=_3), [Netflix/AOM, AVIF e HEIF](https://downloads.aomedia.org/assets/pdf/symposium-2019/slides/CyrilConcolato_Netflix-AVIF-AOM-Research-Symposium-2019.pdf) |
| PNG/APNG | Comparar só com PNG do mesmo perfil, separando paleta, RGB/RGBA e profundidade. Para fotos sem referência comparável, amostrar a saída sem perdas antes de recomendar nova compactação. [W3C PNG](https://www.w3.org/TR/png/) |
| GIF e imagens animadas | Comparar bytes, dimensões, número de quadros e duração. Usar amostra que preserve a animação. Um bpp calculado como se a imagem tivesse um único quadro distorce a comparação. |
| BMP/TIF/TIFF | Identificar pixels sem compressão, compactação interna, transparência e páginas. Tamanho de BMP RGB de 24 bits fica perto de 24 bpp e RGBA de 32 bits perto de 32 bpp, com ajuste por cabeçalhos e alinhamento. Estimar o ganho no formato de saída mantendo os pixels quando for essa a opção solicitada. |
| JPEG XL/JXL, ICO e SVG | JPEG XL exige separar com e sem perdas e confirmar suporte de conversão. O benchmark do Google compara 0,1–3 bpp em testes com perdas, um intervalo de medição. ICO pode conter várias imagens e SVG é vetorial. Preservar como formato de origem quando a conversão não é suportada ou a referência não é comparável. [Benchmark de imagem do Google](https://storage.googleapis.com/avif-comparison/index.html) |

Como piloto, considerar como claramente acima da faixa **1,5× o P90 de JPEG ou WebP** no mesmo intervalo de resolução, ou **1,5× o teto piloto do HEIC**. Reservar a região intermediária para a opção de testar amostra. Perfis sem perdas, animações, transparência, HDR, 10/12/16 bits e imagens com várias páginas exigem tratamento separado. [Levantamento WebM Project](https://github.com/webmproject/codec-compare/wiki/Bits-per-pixel-of-Internet-images)

### Limiar inicial para fotos AVIF

Para **800 × 800**, o levantamento de AVIF entre **0,6 e 0,7 MP** registrou medianas de **0,56–0,63 bpp**, equivalentes a **45–50 KB**, e percentis 90 de **1,47–1,62 bpp**, equivalentes a **118–130 KB**. Os pares representam desktop e celular no mesmo conjunto de dados do HTTP Archive. [WebM Project, percentis por resolução](https://github.com/webmproject/codec-compare/wiki/Bits-per-pixel-of-Internet-images)

Adotar **2,5 bpp** como limiar inicial para marcar como candidata a reotimização uma foto AVIF estática SDR de 8 bits, com perdas e sem transparência. Para **800 × 800**, isso corresponde a **200 KB decimais**. O limiar é o maior P90 da faixa multiplicado por **1,5** e arredondado para cima a um decimal. Até aproximadamente **130 KB**, manter o original por padrão. Entre **130 e 200 KB**, preservar por padrão e disponibilizar **Testar amostra**. Uma foto de **240 KB (3 bpp)** já entra como candidata à compressão. Para outras dimensões, aplicar a regra ao intervalo correspondente. O limiar decide quando tentar a conversão. A trava anti-inflação continua decidindo se vale gravar a saída.

Como conferência local, recortei três JPEGs da pasta de testes para 800 × 800 e os codifiquei em AVIF SDR 4:2:0 com o avifenc local, velocidade 8. As saídas ficaram em **83–112 KB no Q68**, **102–140 KB no Q78**, **128–177 KB no Q86** e **200–286 KB no Q95**. Isso apoia um limiar inicial de 200 KB para esse tamanho e também mostra que uma foto de alta fidelidade pode ultrapassá-lo. As três amostras servem para verificação inicial de tamanho. A perda visual ainda precisa de teste antes de calibrar o padrão definitivo.

Na edição local, a importação lê o cabeçalho de um quadro AV1 para confirmar o perfil e obter os bytes comprimidos da imagem principal. Metadados volumosos ficam fora da conta. A regra exige um AVIF estático de uma única faixa, com transferência SDR reconhecida, 8 bits, sem alfa e com indicação de quantização com perdas. Perfis ambíguos mantêm a escolha de preservar. O botão **Testar amostra** do editor individual mede uma conversão temporária com o perfil de saída atual e mantém a escolha do lote. Uma amostra de 800 × 800 com 247.982 bytes no disco produziu um AVIF de 97.881 bytes no perfil padrão.

## Áudio

Medir o bitrate da faixa real e considerar canais, codec, taxa de amostragem e profundidade. Separar fala de música quando houver indicação confiável. Para referência, **128 kb/s ≈ 0,96 MB por minuto** de faixa. Capa e anexos devem ficar fora dessa conta.

| Formato ou codec | Faixa ou critério inicial |
| --- | --- |
| Opus | **64–128 kb/s** para música estéreo, **48–64** para música mono e **28–40** para fala mono de banda completa. [RFC 6716](https://www.rfc-editor.org/rfc/rfc6716.html#section-2.1.1) |
| MP3 | **130–245 kb/s** cobre as médias dos presets LAME `-V5` a `-V0`. **192 kb/s** é candidato a preservação. Em **320 kb/s**, oferecer amostra quando o destino proposto for mais eficiente e o usuário aceitar nova perda. [LAME](https://github.com/lameproject/lame/blob/master/USAGE) |
| AAC em AAC/M4A e em vídeo | Para estéreo, **32–160 kb/s** na especificação HLS da Apple, com perfis distintos nas taxas mais baixas. Referência de **320 kb/s em 5.1** para AAC. [Apple HLS](https://developer.apple.com/streaming/hls-authoring-specification-for-apple-devices.html) |
| Ogg Vorbis | A implementação Xiph cita cerca de **110 kb/s** no padrão `q3`. Como faixa inicial de triagem para estéreo, usar **100–192 kb/s** e calibrar com amostras. Identificar o codec real em `.ogg` antes de aplicar a faixa. [Xiph Vorbis](https://www.xiph.org/vorbis/faq/), [FFmpeg](https://ffmpeg.org/ffmpeg-formats.html) |
| WMA | **64–192 kb/s** é referência de WMA 9 para áudio comum. WMA Voice, Pro e Lossless usam critérios próprios. [Microsoft, codecs do Windows Media](https://learn.microsoft.com/en-us/windows/win32/medfound/about-the-windows-media-codecs), [Microsoft, perfis suportados](https://learn.microsoft.com/en-us/windows/win32/wmformat/supported-codecs) |
| AC-3/E-AC-3 | A Apple usa **384 kb/s para AC-3 5.1**, **192 kb/s para E-AC-3 5.1** e **96–160 kb/s para E-AC-3 estéreo** em HLS. Preservar a configuração de canais antes de estimar economia. [Apple HLS](https://developer.apple.com/streaming/hls-authoring-specification-for-apple-devices.html) |
| WAV/AIFF PCM | Bitrate bruto = **amostras/s × bits × canais**. PCM 44,1 kHz/16 bits estéreo é **1.411,2 kb/s** ou **10,58 MB/min**. Se WAV/AIFF carregar outro codec, avaliar pelo codec real. |
| FLAC, ALAC, APE e outros sem perdas | Comparar com o PCM equivalente para contextualizar o tamanho. O bitrate varia com o sinal e a profundidade. Preservar por padrão quando houver risco de trocar um original sem perdas por Opus ou MP3. [Xiph FLAC](https://xiph.org/flac/faq.html), [Apple ALAC](https://github.com/macosforge/alac) |

## Documentos, executáveis e pacotes

Para TXT, CSV, JSON, HTML, SVG e outros textos, PDF, Office/ODF, DLL/EXE, mídia já compactada e arquivos de formato desconhecido, avaliar a **taxa de ganho da amostra** com o empacotador escolhido. ZIP/Deflate, Zstandard (`.zst` e `.tar.zst`) e 7z (Zstd/LZMA2) mantêm os dados dos itens. Empacotar um arquivo existente pode fazer parte da organização, mesmo com ganho desprezível. Amostras por arquivo são especialmente aproximadas em arquivos 7z sólidos e quando os cabeçalhos pesam mais que o conteúdo. O visualizador pode abrir outros formatos de pacote, como RAR e TAR, e a política de mídia continua aplicável a arquivos que voltam à fila após extração. [RFC 8878](https://www.rfc-editor.org/rfc/rfc8878.html), [Formato 7z](https://www.7-zip.org/7z.html)

Em um teste ZIP/Deflate nível 5 em memória, com um pacote por arquivo do projeto, o HTML reduziu **55,6%**, o SVG **47,6%**, o PDF **36,5%** e a DLL **68,1%**. O ODT variou **0,01%** e o TXT de **57 bytes** cresceu para **174 bytes** com a estrutura do ZIP. São exemplos de amostras locais, com o nome do arquivo incluído no pacote.

## Aplicação no OmegaCompress

Na edição local, JPEG e WebP usam como limiar conservador a menor mediana entre desktop e celular na faixa de resolução. HEIC estático SDR de 8 bits, com uma faixa confirmada, volta à fila de conversão quando excede 3,75 bpp. Para vídeo SDR progressivo entre 23 e 30,1 fps, a triagem usa o teto da tabela por codec e resolução. Quando faltam os dados da faixa, o bitrate total pode confirmar um caso abaixo do teto. O áudio usa limites por codec e canais, com preservação por padrão de FLAC, ALAC, APE e WMA Lossless. [Percentis por resolução do WebM Project](https://github.com/webmproject/codec-compare/wiki/Bits-per-pixel-of-Internet-images)

1. Oferecer **Manter os já otimizados** como padrão e a opção **Reotimizar tudo**. Aplicar a política a imagens, vídeos e áudios que o app consegue converter. Preservar arquivos dentro da faixa e habilitar compressão para casos claramente acima dela com dados confiáveis. Permitir a decisão individual em qualquer caso.
2. Separar o resultado dessa triagem da seleção e das ações do lote. Um arquivo considerado eficiente segue como original quando o usuário escolhe preservá-lo. A opção **Ignorar na saída** continua explícita. **Reotimizar tudo** libera a tentativa para os arquivos preservados pela heurística e continua sujeito à trava anti-inflação. A opção **Converter mesmo sem economia** controla se a conversão pode resultar em arquivo maior.
3. Manter o mesmo diagnóstico em **Entrada**, **Mídia**, edição individual, estimativa e execução. Se o usuário pedir uma alteração específica, como trocar de formato ou remover metadados, mostrar como a preservação do original afeta essa ação. Usar o perfil de conversão compatível com cada edição.
4. Reutilizar os dados obtidos na importação. Oferecer **Testar amostra** em casos limítrofes ou com dados incompletos. Para calibrar os limiares, comparar economia, fidelidade e tempo em fotos naturais, imagens com texto e transparência, animações, vídeos em 24–60 fps/HDR e áudio de fala e música. Para vídeo, comparar amostras de cenas com níveis de movimento diferentes.

### O que a pasta de testes já mostra

Medi os **68 arquivos** da pasta com o FFprobe local e o tamanho no disco. Por extensão e fluxos detectados, são **42 imagens, 15 vídeos, 5 áudios e 6 outros**. A pasta é um ponto de partida para reproduzir casos e inclui poucos representantes de alguns codecs, como HEVC/AV1 de vídeo, Opus e FLAC.

| Amostra | Medição útil para a triagem |
| --- | --- |
| 23 JPEGs | **0,14–8,72 bpp**, mediana **2,02 bpp**. |
| `portrait-man.avif`, `forest-path.avif` | **0,57** e **1,53 bpp**. |
| `sunset-avif-lossless-12bit.avif` | **2,65 bpp**, com 12 bits. Caso que exige regra própria. |
| `sample-heic-4k-3840x2160-kitsune-ninja.heic` | **0,43 bpp**. Dois outros HEIC expuseram 50 fluxos ao FFprobe e pedem identificação da imagem composta antes de calcular bpp. |
| Quatro PNGs | **0,51–18,59 bpp**. A maior taxa é de um PNG RGBA. |
| Três AVC de 1080p a cerca de 30 fps | **4,21–5,29 Mb/s**, medidos na faixa de vídeo. |
| Dois VP9 de 1080p | Cerca de **1,27** e **9,73 Mb/s**, valores totais de contêiner. Para o primeiro faltou FPS médio. Esses números sozinhos deixam a classificação incerta. |
| Quatro MP3 e um WAV | MP3 de **128–320 kb/s**. WAV PCM estéreo de **1.411,2 kb/s**. |
