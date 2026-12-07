# Flatpak do OmegaCompress

O pacote Linux da edição local agora é o RPM completo. Consulte [Builds do OmegaCompress](builds.md) para gerar o RPM local e o Flatpak público. Os passos abaixo documentam o build manual do Flatpak completo.

O pacote usa o runtime GNOME 50 e mantém FFmpeg, FFprobe, avifenc, cwebp e 7-Zip ZS junto ao executável. As ferramentas são baixadas nas versões fixadas em `scripts/fetch-sidecars.sh` e o script confere o SHA-256 de cada arquivo.

## Compilar

Use Linux x86_64. Em uma distribuição Debian ou Ubuntu, instale as ferramentas:

```sh
sudo apt update
sudo apt install flatpak flatpak-builder
```

Na raiz do projeto:

```sh
bash scripts/build-flatpak.sh
```

O script baixa o SDK e suas extensões pelo Flathub, compila o frontend e o backend dentro do SDK e grava `OmegaCompress_0.7.0_x86_64.flatpak` na raiz do projeto. O build precisa de acesso à internet para baixar as dependências e as ferramentas. A instalação do bundle usa o runtime GNOME do Flathub.

## Instalar e abrir

```sh
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install --user ./OmegaCompress_0.7.0_x86_64.flatpak
flatpak run com.omegacompress.desktop
```

O aplicativo tem acesso de leitura e gravação à pasta pessoal e aos pontos de montagem comuns para navegar, extrair e gravar lotes. A integração com lixeira depende do portal do ambiente gráfico. Se o portal recusar a operação, o app aplica o mesmo tratamento de erro e confirmação usado quando a lixeira não está disponível em outros sistemas.

Para validar em um desktop Linux, abra um ZIP ou 7z pelo gerenciador de arquivos com o app já em execução, compacte e extraia um conjunto de arquivos em TAR.ZST, converta uma amostra de mídia e confira o botão de abrir a pasta de saída. Use cópias ao conferir o envio de originais para a lixeira. A disponibilidade dos codecs de GPU depende do driver do host.
