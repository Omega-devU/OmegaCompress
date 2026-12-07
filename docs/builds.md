# Builds do OmegaCompress

O desenvolvimento do dia a dia usa `npm run tauri -- build --no-bundle --ci`. O atalho local aponta para `src-tauri/target/release/omegacompress.exe`. A edição local usa os sidecars completos, com suporte a HEIC e HEVC.

Para o instalador completo do Windows, rode `npm run tauri -- build --bundles nsis --ci`. O setup fica em `src-tauri/target/release/bundle/nsis/`. No Linux, compile o aplicativo completo com `scripts/build-local-linux-app.sh` dentro do SDK GNOME 50 com Node 22 e Rust Stable. Em seguida, rode `bash scripts/package-local-rpm.sh CAMINHO_DO_EXECUTÁVEL` no terminal Linux com `rpmbuild` disponível. O RPM completo fica na raiz e instala o comando `omegacompress`.

A pasta `github/` recebe apenas as distribuições públicas solicitadas explicitamente. O perfil público usa identificador distinto e precisa de FFmpeg e FFprobe compilados com `scripts/build-public-ffmpeg.sh`. As ferramentas públicas ficam ao lado do executável e são procuradas apenas nessa pasta.

No Windows, rode `scripts/build-public-windows.ps1 -Phase Compile` na cópia de trabalho e depois `scripts/build-public-windows.ps1 -Phase Package -Sidecars CAMINHO`. A pasta dos sidecars deve conter os dois executáveis públicos e suas DLLs vinculadas. O instalador NSIS e o ZIP portátil são gravados em `github/`.

Para o Flatpak x86_64, inicialize um diretório de trabalho no Linux com o SDK e o runtime GNOME 50 e as extensões Node 22 e Rust Stable. Compile o aplicativo com `scripts/build-public-linux-app.sh` dentro do SDK, com o código em `app/`. O script `scripts/package-public-flatpak.sh` recebe o diretório de trabalho e cria um sandbox de empacotamento. Ele espera os sidecars públicos compilados em `linux/`. Para estagiar os pacotes antes da validação, passe um diretório de saída como segundo argumento no Flatpak ou use `-OutputDir` no Windows. A edição usa o ID `com.omegacompress.public`.

Para gerar o RPM x86_64, instale `ostree`, `patchelf` e `rpmbuild`. Rode `bash scripts/package-public-rpm.sh DIRETÓRIO_DE_TRABALHO/repo` depois do Flatpak público, usando o repositório gerado na etapa anterior. Passe um diretório de saída como segundo argumento para estagiar o pacote. O RPM instala `omegacompress-public` e mantém seus utilitários em uma pasta privada. O gerenciador de pacotes instala as bibliotecas do sistema requeridas pelo RPM.

Para gerar o DEB amd64, rode `bash scripts/package-public-deb.sh DIRETÓRIO_DE_TRABALHO/repo` no Ubuntu ou Debian com as bibliotecas de runtime disponíveis e `ostree`, `patchelf`, `dpkg-dev` e `dpkg-deb` instalados. O script usa a mesma carga do RPM público e declara as dependências de sistema identificadas por `dpkg-shlibdeps`. O segundo argumento também aceita um diretório de saída.

Compile o FFmpeg público com os cabeçalhos NVIDIA n12.1.14.0 nas duas plataformas. No Windows, o prefixo MinGW inclui os cabeçalhos do AMD AMF e Intel libvpl. No Linux, instale os arquivos de desenvolvimento de VA-API e libdrm e passe o prefixo dos cabeçalhos NVIDIA como quarto argumento de `scripts/build-public-ffmpeg.sh`. Os dois empacotadores verificam os codificadores esperados e rejeitam HEVC em FFmpeg e FFprobe.

Inclua os documentos de licenças e o código-fonte correspondente dos sidecars ao distribuir os artefatos.
