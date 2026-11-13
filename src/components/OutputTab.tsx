import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Files,
  Flame,
  FolderOpen,
  Info,
  Lock,
  Pencil,
  Sliders,
  Sparkles,
} from "lucide-react";
import { ArchiveFormat, ArchivePackConfig, DestinationKind } from "../types";
import { resolveEffectivePackFormat } from "../api";

interface OutputTabProps {
  wantPack: boolean;
  onChangeWantPack: (wantPack: boolean) => void;
  packConfig: ArchivePackConfig;
  onChangePackConfig: (next: ArchivePackConfig) => void;
  destinationKind: DestinationKind;
  onChangeDestinationKind: (kind: DestinationKind) => void;
  customTargetDir: string;
  resolvedDefaultDir: string;
  onChangeCustomTargetDir: (dir: string) => void;
  itemCount: number;
  documentCount: number;
}

function zstdZoneLabel(level: number): { label: string; colorClass: string } {
  if (level <= 6) {
    return {
      label: `Nível ${level} — Rápido`,
      colorClass: "text-emerald-600 dark:text-emerald-400",
    };
  }
  if (level <= 13) {
    return {
      label: `Nível ${level} — Equilibrado`,
      colorClass: "text-sky-600 dark:text-sky-400",
    };
  }
  return {
    label: `Nível ${level} — Compactação Máxima`,
    colorClass: "text-amber-600 dark:text-amber-400",
  };
}

function previewExtension(format: ArchiveFormat, itemCount: number): string {
  switch (format) {
    case "zst":
      return itemCount <= 1 ? ".zst" : ".tar.zst";
    case "7z":
    case "7z_lzma2":
      return ".7z";
    case "zip":
      return ".zip";
  }
}

export function OutputTab({
  wantPack,
  onChangeWantPack,
  packConfig,
  onChangePackConfig,
  destinationKind,
  onChangeDestinationKind,
  customTargetDir,
  resolvedDefaultDir,
  onChangeCustomTargetDir,
  itemCount,
  documentCount,
}: OutputTabProps) {
  const effectiveFormat = resolveEffectivePackFormat(packConfig);
  const effectiveTargetDir = customTargetDir.trim() || resolvedDefaultDir;
  const passwordsMismatch =
    packConfig.encrypt &&
    packConfig.passwordConfirm.length > 0 &&
    packConfig.password !== packConfig.passwordConfirm;

  async function handlePickFolder() {
    const dir = await open({
      directory: true,
      multiple: false,
      title: "Escolha a pasta de saída",
    });
    if (typeof dir === "string" && dir.length > 0) {
      onChangeCustomTargetDir(dir);
    }
  }

  function handleFormatSelect(fmt: ArchiveFormat) {
    let nextLevel = packConfig.level;
    if (fmt === "7z_lzma2" && (nextLevel < 1 || nextLevel > 9)) {
      nextLevel = 5;
    } else if ((fmt === "zst" || fmt === "7z") && (nextLevel < 3 || nextLevel > 19)) {
      nextLevel = 7;
    } else if (fmt === "zip") {
      nextLevel = 5;
    }
    const disableEncrypt = fmt === "zst";
    onChangePackConfig({
      ...packConfig,
      format: fmt,
      level: nextLevel,
      encrypt: disableEncrypt ? false : packConfig.encrypt,
    });
  }

  const zstdZone = zstdZoneLabel(Math.min(19, Math.max(3, packConfig.level)));

  return (
    <div className="space-y-6">
      {/* 1. Packaging Strategy */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
            Como deseja salvar os arquivos finais?
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            Escolha entre manter os arquivos individuais ou reunir tudo em um único pacote compactado.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => onChangeWantPack(false)}
            className={`text-left p-4 rounded-xl border-2 transition cursor-pointer ${
              !wantPack
                ? "border-emerald-500 bg-emerald-500/8 dark:bg-emerald-500/10"
                : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="inline-flex items-center gap-2 font-bold text-base text-slate-900 dark:text-zinc-100">
                <Files className="w-5 h-5 text-emerald-500" />
                Manter arquivos separados
              </span>
              {!wantPack && <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />}
            </div>
            <p className="text-sm text-slate-600 dark:text-zinc-400">
              Cada mídia otimizada é salva individualmente. Documentos incluídos na fila são copiados sem alteração.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onChangeWantPack(true)}
            className={`text-left p-4 rounded-xl border-2 transition cursor-pointer ${
              wantPack
                ? "border-emerald-500 bg-emerald-500/8 dark:bg-emerald-500/10"
                : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="inline-flex items-center gap-2 font-bold text-base text-slate-900 dark:text-zinc-100">
                <Archive className="w-5 h-5 text-emerald-500" />
                Empacotar tudo em um único arquivo
              </span>
              {wantPack && <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />}
            </div>
            <p className="text-sm text-slate-600 dark:text-zinc-400">
              Agrupa todos os arquivos em um pacote compacto com Zstandard ou LZMA2 — ideal para reduzir PDFs, documentos e pastas inteiras sem perda de qualidade.
            </p>
          </button>
        </div>

        {documentCount > 0 && !wantPack && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Você possui {documentCount} documento(s) ou outro(s) arquivo(s) na fila. Sem o empacotamento, eles não serão comprimidos.
            </span>
          </div>
        )}
      </section>

      {/* 2. Destination */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
            Destino dos Arquivos
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            Defina onde o resultado será salvo após o processamento.
          </p>
        </div>

        <div
          className={`grid grid-cols-1 ${
            wantPack ? "md:grid-cols-2" : "md:grid-cols-3"
          } gap-3`}
        >
          {/* Pasta escolhida */}
          <button
            type="button"
            onClick={() => onChangeDestinationKind("another_folder")}
            className={`text-left p-4 rounded-xl border-2 transition cursor-pointer ${
              destinationKind === "another_folder"
                ? "border-emerald-500 bg-emerald-500/8 dark:bg-emerald-500/10"
                : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-2 font-semibold text-slate-900 dark:text-zinc-100">
                <FolderOpen className="w-4 h-4 text-emerald-500" />
                📁 Pasta escolhida
              </span>
              {destinationKind === "another_folder" && (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-zinc-400">
              Salva em uma nova pasta sem alterar os originais.
            </p>
          </button>

          {/* Renomear com _omega (ONLY when Mantem arquivos separados) */}
          {!wantPack && (
            <button
              type="button"
              onClick={() => onChangeDestinationKind("rename_omega")}
              className={`text-left p-4 rounded-xl border-2 transition cursor-pointer ${
                destinationKind === "rename_omega"
                  ? "border-emerald-500 bg-emerald-500/8 dark:bg-emerald-500/10"
                  : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="inline-flex items-center gap-2 font-semibold text-slate-900 dark:text-zinc-100">
                  <Pencil className="w-4 h-4 text-sky-500" />
                  ✏️ Renomear com _omega na mesma pasta
                </span>
                {destinationKind === "rename_omega" && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-zinc-400">
                Cria cópias otimizadas ao lado dos originais com o sufixo _omega.
              </p>
            </button>
          )}

          {/* Substituir arquivos originais */}
          <button
            type="button"
            onClick={() => onChangeDestinationKind("replace_originals")}
            className={`text-left p-4 rounded-xl border-2 transition cursor-pointer ${
              destinationKind === "replace_originals"
                ? "border-red-500 bg-red-500/8 dark:bg-red-500/10"
                : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-2 font-semibold text-slate-900 dark:text-zinc-100">
                <Flame className="w-4 h-4 text-red-500" />
                🔥 Substituir arquivos originais
              </span>
              {destinationKind === "replace_originals" && (
                <CheckCircle2 className="w-4 h-4 text-red-500 shrink-0" />
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-zinc-400">
              Envia os arquivos originais para a Lixeira após o processamento bem-sucedido.
            </p>
          </button>
        </div>

        {destinationKind === "another_folder" && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <div className="flex-1 min-w-[240px] rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3.5 py-2.5 text-sm text-slate-700 dark:text-zinc-200 truncate">
              {effectiveTargetDir || "Mesma pasta do primeiro arquivo (/OmegaCompress_Saida)"}
            </div>
            <button
              type="button"
              onClick={handlePickFolder}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 cursor-pointer"
            >
              <FolderOpen className="w-4 h-4 text-emerald-500" />
              Alterar Pasta
            </button>
          </div>
        )}

        {destinationKind === "replace_originals" && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Uma confirmação final será solicitada antes de enviar os originais para a Lixeira.
            </span>
          </div>
        )}
      </section>

      {/* 3. Pack Options (only when wantPack is true) */}
      {wantPack && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
                Configurações do Pacote
              </h2>
              <p className="text-sm text-slate-600 dark:text-zinc-400">
                Formato final previsto:{" "}
                <strong className="text-slate-900 dark:text-zinc-100">
                  {(packConfig.archiveName.trim() || "OmegaPack") +
                    previewExtension(effectiveFormat, itemCount)}
                </strong>
              </p>
            </div>

            <div className="inline-flex rounded-xl p-1 bg-slate-100 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700">
              <button
                type="button"
                onClick={() => onChangePackConfig({ ...packConfig, mode: "basic" })}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition cursor-pointer ${
                  packConfig.mode === "basic"
                    ? "bg-white dark:bg-zinc-900 text-emerald-600 dark:text-emerald-400 shadow-xs"
                    : "text-slate-600 dark:text-zinc-400"
                }`}
              >
                <Sparkles className="w-4 h-4" />
                Modo Padrão
              </button>
              <button
                type="button"
                onClick={() => onChangePackConfig({ ...packConfig, mode: "advanced" })}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition cursor-pointer ${
                  packConfig.mode === "advanced"
                    ? "bg-white dark:bg-zinc-900 text-emerald-600 dark:text-emerald-400 shadow-xs"
                    : "text-slate-600 dark:text-zinc-400"
                }`}
              >
                <Sliders className="w-4 h-4" />
                Modo Avançado
              </button>
            </div>
          </div>

          {/* Archive file name */}
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300">
              Nome do Pacote
            </label>
            <div className="flex items-center gap-2 max-w-md">
              <input
                type="text"
                value={packConfig.archiveName}
                onChange={(e) =>
                  onChangePackConfig({ ...packConfig, archiveName: e.target.value })
                }
                placeholder="OmegaPack"
                className="flex-1 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3.5 py-2 text-sm outline-none focus:border-emerald-500"
              />
              <span className="text-sm font-mono font-semibold text-slate-500 dark:text-zinc-400">
                {previewExtension(effectiveFormat, itemCount)}
              </span>
            </div>
          </div>

          {packConfig.mode === "basic" ? (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/50 p-4 text-sm text-slate-700 dark:text-zinc-300 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-zinc-100">
                Compressão Automática Inteligente
              </p>
              <p>
                No Modo Padrão, seus arquivos são empacotados em{" "}
                <strong>{itemCount <= 1 ? ".zst" : ".tar.zst"} (Zstandard)</strong> para máxima velocidade e taxa de redução. Caso você ative a proteção por senha abaixo, o pacote usará automaticamente o formato criptografado <strong>.7z</strong>.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Format selector */}
              <div className="space-y-2">
                <label className="block text-sm font-medium text-slate-700 dark:text-zinc-300">
                  Formato e Algoritmo
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {(
                    [
                      {
                        id: "zst",
                        title: ".zst / .tar.zst",
                        sub: "Zstandard (Rápido e moderno)",
                      },
                      {
                        id: "7z",
                        title: ".7z (Zstandard)",
                        sub: "7z com alta taxa Zstd",
                      },
                      {
                        id: "7z_lzma2",
                        title: ".7z (LZMA2 Padrão)",
                        sub: "Compatível com 7-Zip oficial",
                      },
                      {
                        id: "zip",
                        title: ".zip (Deflate)",
                        sub: "Compatibilidade universal",
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleFormatSelect(opt.id)}
                      className={`text-left p-3 rounded-xl border transition cursor-pointer ${
                        packConfig.format === opt.id
                          ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
                      }`}
                    >
                      <div className="font-bold text-sm">{opt.title}</div>
                      <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                        {opt.sub}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Required .7z compatibility warning */}
              {(packConfig.format === "7z" || packConfig.format === "7z_lzma2") && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Atenção: Caso o formato .7z seja escolhido, alguns algoritmos podem não ser abertos por alguns programas de compactação.
                  </span>
                </div>
              )}

              {/* Compression Level Slider */}
              {(packConfig.format === "zst" || packConfig.format === "7z") && (
                <div className="space-y-2 rounded-xl border border-slate-200 dark:border-zinc-800 p-4">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-700 dark:text-zinc-300">
                      Nível de Compressão Zstandard
                    </span>
                    <span className={`font-bold ${zstdZone.colorClass}`}>{zstdZone.label}</span>
                  </div>
                  <input
                    type="range"
                    min={3}
                    max={19}
                    step={1}
                    value={Math.min(19, Math.max(3, packConfig.level))}
                    onChange={(e) =>
                      onChangePackConfig({
                        ...packConfig,
                        level: Number(e.target.value),
                      })
                    }
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-xs text-slate-500 dark:text-zinc-400">
                    <span>3 · Rápido</span>
                    <span>7 · Equilibrado</span>
                    <span>19 · Máximo</span>
                  </div>
                </div>
              )}

              {packConfig.format === "7z_lzma2" && (
                <div className="space-y-2 rounded-xl border border-slate-200 dark:border-zinc-800 p-4">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-700 dark:text-zinc-300">
                      Nível de Compressão LZMA2
                    </span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      Nível {Math.min(9, Math.max(1, packConfig.level))}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={9}
                    step={1}
                    value={Math.min(9, Math.max(1, packConfig.level))}
                    onChange={(e) =>
                      onChangePackConfig({
                        ...packConfig,
                        level: Number(e.target.value),
                      })
                    }
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-xs text-slate-500 dark:text-zinc-400">
                    <span>1 · Rápido</span>
                    <span>5 · Padrão</span>
                    <span>9 · Ultra</span>
                  </div>
                </div>
              )}

              {packConfig.format === "zip" && (
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  O formato .zip usa compressão padrão (nível 5) para abrir nativamente no Windows, macOS e celulares.
                </p>
              )}
            </div>
          )}

          {/* Password protection */}
          <div className="pt-2 border-t border-slate-200 dark:border-zinc-800 space-y-3">
            <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                disabled={packConfig.mode === "advanced" && packConfig.format === "zst"}
                checked={packConfig.encrypt}
                onChange={(e) =>
                  onChangePackConfig({
                    ...packConfig,
                    encrypt: e.target.checked,
                  })
                }
                className="w-4 h-4 accent-emerald-500"
              />
              <Lock className="w-4 h-4 text-amber-500" />
              Proteger pacote com senha
            </label>

            {packConfig.mode === "advanced" && packConfig.format === "zst" && (
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                O formato .zst / .tar.zst não suporta senha embutida. Selecione .7z ou .zip (ou use o Modo Padrão) para criptografar com senha.
              </p>
            )}

            {packConfig.encrypt && !(packConfig.mode === "advanced" && packConfig.format === "zst") && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl">
                <input
                  type="password"
                  value={packConfig.password}
                  onChange={(e) =>
                    onChangePackConfig({ ...packConfig, password: e.target.value })
                  }
                  placeholder="Digite a senha do pacote"
                  className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3.5 py-2 text-sm outline-none focus:border-emerald-500"
                />
                <input
                  type="password"
                  value={packConfig.passwordConfirm}
                  onChange={(e) =>
                    onChangePackConfig({
                      ...packConfig,
                      passwordConfirm: e.target.value,
                    })
                  }
                  placeholder="Confirme a senha"
                  className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3.5 py-2 text-sm outline-none focus:border-emerald-500"
                />
                {passwordsMismatch && (
                  <p className="sm:col-span-2 text-xs text-red-600 dark:text-red-400">
                    As senhas digitadas não coincidem.
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
