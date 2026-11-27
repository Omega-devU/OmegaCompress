# OmegaCompress v0.6.0 — Mudanças após as revisões

Este histórico reúne os ajustes aplicados nas partes 3 e 4 da [análise de UX e backend](analise_ux.md).

## Preservação de arquivos

- No modo **Substituir originais**, o app verifica a integridade do pacote com o 7-Zip e publica o arquivo final antes de enviar os originais à Lixeira.
- Para arquivos separados, a substituição verifica se o original mudou durante o lote. Se a saída tiver o mesmo nome, o original fica em uma pasta de recuperação durante a publicação. Falhas parciais preservam os resultados já gravados e indicam o estado de cada arquivo.
- A confirmação de substituição bloqueia alterações na fila até o usuário confirmar ou cancelar. O encaminhamento entre instâncias também passou a exigir uma confirmação de recebimento.

## Entrada, mídia e resultado

- A importação preserva a estratégia de saída escolhida, informa quais caminhos ficaram de fora e mantém os arquivos legíveis quando parte da seleção falha. A análise de mídia oferece cancelamento, permite ignorar o arquivo atual e tem limite de espera por arquivo.
- A prévia do nome do pacote usa a mesma regra de validação da gravação. A estimativa informa quando corresponde ao tamanho anterior ao empacotamento. O resultado mantém as opções do lote que o gerou e mostra aumentos de tamanho e falhas parciais.
- A aba Status informa quando a remoção de metadados solicitada não foi aplicada. A verificação opcional pode bloquear o lote quando a remoção falha ou o FFprobe encontra tags não permitidas. A verificação cobre as tags que o FFprobe consegue ler.
- Com **AVIF sem perdas** ativo, o conversor preserva os pixels, a transparência e a duração dos quadros de GIF ao gerar AVIF. O progresso indica o tempo da etapa, e as transições de etapa, conclusão e falha são anunciadas para leitores de tela.

## Visualizador e diagnóstico

- A extração seletiva oferece **Manter ambos**, **Pular** e **Substituir**, com **Manter ambos** como padrão. O resultado informa quantos arquivos foram extraídos, pulados e renomeados. Após pedir a senha, o visualizador retoma a extração ou a prévia pendente.
- Em TAR.ZST, a coluna por arquivo deixa de exibir o espaço ocupado no TAR intermediário como tamanho comprimido. O visualizador reutiliza um TAR temporário por vez, até 4 GiB.
- Um endereço inválido permanece editável. As dicas são acessíveis pelo teclado, e compressor e visualizador recebem seus próprios eventos de progresso.
- A leitura da saída do 7-Zip respeita os limites dos caracteres UTF-8. Documentos conhecidos deixam de gerar avisos de mídia, **Limpar log** inclui a cópia rotacionada e a limpeza de temporários mantém os caminhos cuja remoção falhou para nova tentativa.

## Ajustes de mídia

- No modo Avançado, **Limitar threads da CPU** permite escolher quantos processadores lógicos os codificadores podem usar no Windows e no Linux. Quando o limite está ativo, a conversão de imagens e áudios também roda um arquivo por vez. Com a caixa desmarcada, a seleção é automática.
- A previsão de tempo começa com até 25% de margem para lotes de vídeo em AV1 por CPU. Em lotes mistos, a margem é proporcional ao peso desses vídeos. Ela cai até zero ao longo do primeiro quarto do progresso.
- Em **Mídia → Imagem**, a qualidade 100 ativa **AVIF sem perdas**. Com a proteção de tamanho ligada, o app mantém o original quando a saída não encolhe. A opção **Converter mesmo sem economia de espaço** permite gravar a conversão maior.

## Correções finais de consistência

- **Senha no Modo Padrão (`resolveEffectivePackFormat`):** marcar **Proteger pacote com senha** agora alterna o formato efetivo imediatamente para `.7z` na prévia e na validação, bloqueando o início enquanto a senha ou confirmação estiverem vazias (impedindo a geração silenciosa de `.tar.zst` sem senha).
- **Prévia `.zst` de arquivo único:** a prévia do pacote agora espelha a extensão de saída real de mídias marcadas (`avif`, `webp`, `jpg`, `png`, `opus`, `mp3`, `mp4`, `mkv`, `webm`) e a extensão original para itens desmarcados.
- **Lixeira indisponível (`permanently_delete_recoverable_originals`):** quando a Lixeira falha em unidades removíveis ou de rede (`TrashUnavailable`), o app agora apresenta o modal **Lixeira Indisponível** após salvar os arquivos finais para permitir manter os originais ou excluí-los permanentemente com validação de `SourceStamp` e limpeza de pastas `.omega-recovery-*`.
- **Verificação estrita de metadados:** o controle opcional de bloqueio passou a integrar a aba **Mídia** (visível quando há remoção ativa) e a checagem do backend (`is_technical_metadata_tag`) ignora tags técnicas automáticas de muxers (`_STATISTICS_*`, `NUMBER_OF_*`, `BPS*`, `handler_name`).
- **Progresso contínuo no VBR 2-pass e UX:** o VBR 2-pass em CPU reporta `0–50%` na 1ª passada e `50–100%` na 2ª passada (com peso ajustado para o ETA), o empacotamento pode ser cancelado na aba **Status**, a seleção para remoção em **Entrada** é limpa ao remover um item no botão `X` e o botão **Selecionar Pacote** duplicado foi removido do **Visualizador de Pacotes**.

## Validação

- Build de produção concluído e 69 testes Rust aprovados.
- No executável local do Windows, um lote de 2 B gerou um pacote de 98 B e exibiu **Aumento de tamanho**. O visualizador extraiu os dois arquivos, e os hashes SHA-256 conferiram com os originais.
