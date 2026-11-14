import { open } from "@tauri-apps/plugin-dialog";
import {
  Archive,
  CheckCircle2,
  Files,
  Flame,
  FolderOpen,
  HelpCircle,
  Info,
  Lock,
  Pencil,
  Sliders,
  Sparkles,
} from "lucide-react";
import { useState } from "react";
import { resolveEffectivePackFormat } from "../api";
import { ArchiveFormat, ArchivePackConfig, DestinationKind } from "../types";
import { HoverTooltip } from "./HoverTooltip";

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

interface ZstdInfo {
  label: string;
  speed: string;
  description: string;
  colorClass: string;
}

function getZstdInfo(level: number): ZstdInfo {
  if (level <= 3) {
    return {
      label: `Nível ${level} — Ultra-rápido`,
      speed: "~350–500 MB/s",
      description: "Útil para volumes gigantes com pouca compressão extra.",
      colorClass: "text-sky-600 dark:text-sky-400",
    };
  }
  if (level <= 6) {
    return {
      label: `Nível ${level} — Ideal Rápido`,
      speed: "~200–300 MB/s",
      description: "Faixa ideal rápida para grandes quantidades de dados.",
      colorClass: "text-emerald-600 dark:text-emerald-400",
    };
  }
  if (level === 7) {
    return {
      label: "Nível 7 — Ideal Padrão",
      speed: "~150–190 MB/s",
      description: "Ideal padrão · melhor custo-benefício entre tamanho e velocidade.",
      colorClass: "text-emerald-600 dark:text-emerald-400",
    };
  }
  if (level <= 9) {
    return {
      label: `Nível ${level} — Ideal Compacto`,
      speed: "~90–140 MB/s",
      description: "Faixa ideal compacta · menor tamanho sem lentidão extrema.",
      colorClass: "text-emerald-600 dark:text-emerald-400",
    };
  }
  if (level <= 11) {
    return {
      label: `Nível ${level} — Lento`,
      speed: "~40–75 MB/s",
      description: "Metade da velocidade com ganho pequeno de compressão.",
      colorClass: "text-amber-600 dark:text-amber-400",
    };
  }
  return {
    label: `Nível ${level} — Muito lento`,
    speed: "~3–25 MB/s",
    description: "Muito lento com ganho diminuto em relação ao nível 9.",
    colorClass: "text-rose-600 dark:text-rose-400",
  };
}

function getLzma2Speed(level: number): string {
  if (level <= 3) return "~40–70 MB/s (Rápido para LZMA2)";
  if (level <= 6) return "~18–35 MB/s (Equilibrado)";
  return "~5–15 MB/s (Compressão alta / mais lento)";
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

type ContainerKind = "zst" | "7z" | "zip";

const ZSTD_PRESET_BANDS = [
  {
    level: 2,
    title: "1–3",
    sub: "Ultra-rápido",
    speed: "~350–500 MB/s",
    tip: "Níveis 1–3 (~350–500 MB/s): Ultra-rápido; útil para volumes gigantes com pouca compressão extra.",
  },
  {
    level: 5,
    title: "4–6",
    sub: "Ideal Rápido",
    speed: "~200–300 MB/s",
    tip: "Níveis 4–6 (~200–300 MB/s): Faixa ideal rápida para grandes quantidades de dados.",
  },
  {
    level: 7,
    title: "7",
    sub: "Ideal Padrão",
    speed: "~150–190 MB/s",
    tip: "Nível 7 (~150–190 MB/s): Ideal padrão · melhor custo-benefício.",
  },
  {
    level: 9,
    title: "8–9",
    sub: "Ideal Compacto",
    speed: "~90–140 MB/s",
    tip: "Níveis 8–9 (~90–140 MB/s): Faixa ideal compacta · menor tamanho sem lentidão extrema.",
  },
  {
    level: 11,
    title: "10–11",
    sub: "Lento",
    speed: "~40–75 MB/s",
    tip: "Níveis 10–11 (~40–75 MB/s): Metade da velocidade com ganho pequeno.",
  },
  {
    level: 16,
    title: "12–19",
    sub: "Muito lento",
    speed: "~3–25 MB/s",
    tip: "Níveis 12–19 (~3–25 MB/s): Muito lento com ganho diminuto.",
  },
];

const ZSTD_MARKERS: { val: number; label: string; highlight?: boolean }[] = [
  { val: 1, label: "1" },
  { val: 4, label: "4", highlight: true },
  { val: 7, label: "7 (Ideal)", highlight: true },
  { val: 9, label: "9", highlight: true },
  { val: 11, label: "11" },
  { val: 19, label: "19" },
];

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
  const [autoSwitchedTo7z, setAutoSwitchedTo7z] = useState(false);

  const effectiveFormat = resolveEffectivePackFormat(packConfig);
  const effectiveTargetDir = customTargetDir.trim() || resolvedDefaultDir;
  const passwordsMismatch =
    packConfig.encrypt &&
    packConfig.passwordConfirm.length > 0 &&
    packConfig.password !== packConfig.passwordConfirm;

  const containerKind: ContainerKind =
    packConfig.format === "zip"
      ? "zip"
      : packConfig.format === "7z" || packConfig.format === "7z_lzma2"
        ? "7z"
        : "zst";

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

  function handleContainerSelect(container: ContainerKind) {
    setAutoSwitchedTo7z(false);
    if (container === "zst") {
      onChangePackConfig({
        ...packConfig,
        format: "zst",
        level: Math.min(19, Math.max(1, packConfig.level || 7)),
        encrypt: false,
      });
    } else if (container === "7z") {
      const keepLzma2 = packConfig.format === "7z_lzma2";
      onChangePackConfig({
        ...packConfig,
        format: keepLzma2 ? "7z_lzma2" : "7z",
        level: keepLzma2
          ? Math.min(9, Math.max(1, packConfig.level || 5))
          : Math.min(19, Math.max(1, packConfig.level || 7)),
      });
    } else {
      onChangePackConfig({
        ...packConfig,
        format: "zip",
        level: 5,
      });
    }
  }

  function handle7zAlgorithmSelect(fmt: "7z" | "7z_lzma2") {
    const nextLevel =
      fmt === "7z_lzma2"
        ? Math.min(9, Math.max(1, packConfig.level > 9 ? 5 : packConfig.level || 5))
        : Math.min(19, Math.max(1, packConfig.level || 7));
    onChangePackConfig({
      ...packConfig,
      format: fmt,
      level: nextLevel,
    });
  }

  function handleToggleEncrypt(checked: boolean) {
    if (checked && packConfig.format === "zst") {
      setAutoSwitchedTo7z(true);
      onChangePackConfig({
        ...packConfig,
        encrypt: true,
        format: "7z",
        level: Math.min(19, Math.max(1, packConfig.level || 7)),
      });
    } else {
      if (!checked) setAutoSwitchedTo7z(false);
      onChangePackConfig({
        ...packConfig,
        encrypt: checked,
      });
    }
  }

  const clampedZstdLevel = Math.min(19, Math.max(1, packConfig.level));
  const zstdInfo = getZstdInfo(clampedZstdLevel);
  const clampedLzma2Level = Math.min(9, Math.max(1, packConfig.level));

  return (
    <div className="space-y-7 max-w-6xl mx-auto">
      {/* ETAPA 1: Packaging Strategy */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 border-l-4 border-l-emerald-500 bg-white dark:bg-zinc-900 p-5 shadow-sm space-y-4">
        <div className="space-y-1.5">
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            Etapa 1 · Estratégia de Saída
          </span>
          <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
            Como deseja salvar os arquivos finais?
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            Escolha entre manter os arquivos individuais ou reunir tudo em um único pacote compactado.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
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

      {/* ETAPA 2: Destination */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 border-l-4 border-l-sky-500 bg-white dark:bg-zinc-900 p-5 shadow-sm space-y-4">
        <div className="space-y-1.5">
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-sky-500/15 text-sky-700 dark:text-sky-300">
            Etapa 2 · Pasta de Destino
          </span>
          <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
            Onde salvar os resultados?
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            Defina o destino dos arquivos processados ou se deseja substituir os originais no local.
          </p>
        </div>

        <div
          className={`grid grid-cols-1 ${
            wantPack ? "md:grid-cols-2" : "md:grid-cols-3"
          } gap-3.5`}
        >
          {/* Pasta escolhida */}
          <button
            type="button"
            onClick={() => onChangeDestinationKind("another_folder")}
            className={`text-left p-4 rounded-xl border-2 transition cursor-pointer ${
              destinationKind === "another_folder"
                ? "border-sky-500 bg-sky-500/8 dark:bg-sky-500/10"
                : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-2 font-semibold text-slate-900 dark:text-zinc-100">
                <FolderOpen className="w-4 h-4 text-sky-500" />
                📁 Pasta escolhida
              </span>
              {destinationKind === "another_folder" && (
                <CheckCircle2 className="w-4 h-4 text-sky-500 shrink-0" />
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-zinc-400">
              Salva em uma nova pasta preservando todos os arquivos originais intactos.
            </p>
          </button>

          {/* Renomear com _omega (ONLY when Manter arquivos separados) */}
          {!wantPack && (
            <button
              type="button"
              onClick={() => onChangeDestinationKind("rename_omega")}
              className={`text-left p-4 rounded-xl border-2 transition cursor-pointer ${
                destinationKind === "rename_omega"
                  ? "border-sky-500 bg-sky-500/8 dark:bg-sky-500/10"
                  : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="inline-flex items-center gap-2 font-semibold text-slate-900 dark:text-zinc-100">
                  <Pencil className="w-4 h-4 text-sky-500" />
                  ✏️ Renomear com _omega na mesma pasta
                </span>
                {destinationKind === "rename_omega" && (
                  <CheckCircle2 className="w-4 h-4 text-sky-500 shrink-0" />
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
              Envia os originais para a Lixeira por segurança — escolha ideal caso queira substituir no local e economizar espaço em disco imediatamente (basta esvaziar a Lixeira após conferir).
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
              <FolderOpen className="w-4 h-4 text-sky-500" />
              Alterar Pasta
            </button>
          </div>
        )}

        {destinationKind === "replace_originals" && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Os arquivos originais são movidos para a Lixeira por segurança após o processamento bem-sucedido — escolha ideal caso queira substituir no local e economizar espaço em disco imediatamente (basta esvaziar a Lixeira após conferir). Uma confirmação será solicitada ao iniciar.
            </span>
          </div>
        )}
      </section>

      {/* ETAPA 3: Pack Options (only when wantPack is true) */}
      {wantPack && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 border-l-4 border-l-violet-500 bg-white dark:bg-zinc-900 p-5 shadow-sm space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-violet-500/15 text-violet-700 dark:text-violet-300">
                Etapa 3 · Formato, Algoritmo e Segurança
              </span>
              <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
                Configurações do Pacote
              </h2>
              <p className="text-sm text-slate-600 dark:text-zinc-400">
                Arquivo final previsto:{" "}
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
                    ? "bg-white dark:bg-zinc-900 text-violet-600 dark:text-violet-400 shadow-xs"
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
                    ? "bg-white dark:bg-zinc-900 text-violet-600 dark:text-violet-400 shadow-xs"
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
                className="flex-1 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3.5 py-2 text-sm outline-none focus:border-violet-500"
              />
              <span className="text-sm font-mono font-semibold text-slate-500 dark:text-zinc-400">
                {previewExtension(effectiveFormat, itemCount)}
              </span>
            </div>
          </div>

          {packConfig.mode === "basic" ? (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/50 p-4 text-sm text-slate-700 dark:text-zinc-300 space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-zinc-100">
                Compressão Automática Inteligente (Nível 7 · ~150–190 MB/s)
              </p>
              <p>
                No Modo Padrão, seus arquivos são empacotados em{" "}
                <strong>{itemCount <= 1 ? ".zst" : ".tar.zst"} (Zstandard)</strong> no nível ideal padrão para máxima velocidade e taxa de redução. Caso você ative a proteção por senha abaixo, o pacote usa automaticamente o formato criptografado{" "}
                <strong>.7z (Zstandard + AES-256)</strong>.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {/* 1) Formato do Pacote */}
              <div className="space-y-2 rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-950/40 p-4">
                <span className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                  1) Formato do Pacote
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => handleContainerSelect("zst")}
                    className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer ${
                      containerKind === "zst"
                        ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                        : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <div className="font-bold text-sm">.zst / .tar.zst</div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      Pacote Zstandard direto (sem senha)
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleContainerSelect("7z")}
                    className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer ${
                      containerKind === "7z"
                        ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                        : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <div className="font-bold text-sm">.7z</div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      Contêiner 7-Zip · Suporta senha AES-256
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleContainerSelect("zip")}
                    className={`text-left p-3.5 rounded-xl border-2 transition cursor-pointer ${
                      containerKind === "zip"
                        ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                        : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    <div className="font-bold text-sm">.zip</div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      Contêiner ZIP universal · Suporta senha AES-256
                    </div>
                  </button>
                </div>
              </div>

              {/* 2) Algoritmo de Compressão */}
              <div className="space-y-3 rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-950/40 p-4">
                <span className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                  2) Algoritmo de Compressão
                </span>

                {containerKind === "7z" && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <HoverTooltip
                      className="w-full"
                      content="Zstandard dentro de .7z: compacta muito mais rápido (~90–300 MB/s nos níveis ideais 4–9) mantendo excelente taxa de redução."
                    >
                      <button
                        type="button"
                        onClick={() => handle7zAlgorithmSelect("7z")}
                        className={`w-full text-left p-3.5 rounded-xl border-2 transition cursor-pointer ${
                          packConfig.format === "7z"
                            ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                            : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                        }`}
                      >
                        <div className="font-bold text-sm">Zstandard (Zstd)</div>
                        <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                          Alta velocidade + ótima taxa de compressão
                        </div>
                      </button>
                    </HoverTooltip>

                    <HoverTooltip
                      className="w-full"
                      content="LZMA2 padrão do 7-Zip (~5–70 MB/s dependendo do nível): compressão tradicional com compatibilidade nativa no Windows 11, Linux, 7-Zip e WinRAR."
                    >
                      <button
                        type="button"
                        onClick={() => handle7zAlgorithmSelect("7z_lzma2")}
                        className={`w-full text-left p-3.5 rounded-xl border-2 transition cursor-pointer ${
                          packConfig.format === "7z_lzma2"
                            ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                            : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-slate-300 dark:hover:border-zinc-700"
                        }`}
                      >
                        <div className="font-bold text-sm">LZMA2 (Padrão 7-Zip)</div>
                        <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                          Máxima compatibilidade em qualquer sistema
                        </div>
                      </button>
                    </HoverTooltip>
                  </div>
                )}

                {containerKind === "zst" && (
                  <div className="rounded-xl border border-violet-500/35 bg-violet-500/8 px-3.5 py-2.5 text-sm font-medium text-violet-800 dark:text-violet-300 flex items-center justify-between">
                    <span>Algoritmo ativo: <strong>Zstandard (Zstd)</strong></span>
                    <span className="text-xs opacity-80">Nativo do formato .zst / .tar.zst</span>
                  </div>
                )}

                {containerKind === "zip" && (
                  <HoverTooltip
                    className="w-full"
                    content="Deflate padrão no nível 5 (~60–110 MB/s): abre nativamente no Windows, macOS, celulares e qualquer utilitário ZIP."
                  >
                    <div className="w-full rounded-xl border border-violet-500/35 bg-violet-500/8 px-3.5 py-2.5 text-sm font-medium text-violet-800 dark:text-violet-300 flex items-center justify-between">
                      <span>Algoritmo ativo: <strong>Deflate (Nível 5)</strong></span>
                      <span className="text-xs opacity-80">~60–110 MB/s · Nativo do formato .zip</span>
                    </div>
                  </HoverTooltip>
                )}

                {/* Discrete compatibility note */}
                {packConfig.format === "7z_lzma2" && (
                  <p className="text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    O algoritmo LZMA2 em .7z abre nativamente no Windows 11, Linux, 7-Zip e WinRAR.
                  </p>
                )}
                {packConfig.format === "7z" && (
                  <p className="text-xs text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    Nota: arquivos .7z com Zstandard requerem 7-Zip-zstd, NanaZip, PeaZip ou o próprio OmegaCompress para abrir.
                  </p>
                )}

                {/* Zstandard Slider 1..19 */}
                {(packConfig.format === "zst" || packConfig.format === "7z") && (
                  <div className="space-y-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-semibold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                        Nível de Compressão Zstandard (1–19)
                        <HoverTooltip content="Os níveis 4 ao 9 são os ideais: 4–6 para empacotar mais rápido muitos dados (~200–300 MB/s); 7–9 para menor espaço mantendo ótima velocidade (~90–190 MB/s). Acima de 11 fica muito mais lento com ganho diminuto.">
                          <HelpCircle className="w-4 h-4 text-slate-400 hover:text-violet-500 cursor-help" />
                        </HoverTooltip>
                      </span>
                      <HoverTooltip content={`${zstdInfo.speed} · ${zstdInfo.description}`}>
                        <span className={`font-bold cursor-help ${zstdInfo.colorClass}`}>
                          {zstdInfo.label} ({zstdInfo.speed})
                        </span>
                      </HoverTooltip>
                    </div>

                    {/* Ideal range highlight + slider + exact mathematical markers */}
                    <div className="space-y-1.5">
                      <div className="relative px-2">
                        {/* Visual ideal band bar behind track (levels 4..9 = 16.67% to 44.44%) */}
                        <div className="relative h-2 w-full rounded-full bg-slate-200 dark:bg-zinc-800 mb-1.5 overflow-hidden">
                          <div
                            className="absolute top-0 bottom-0 bg-emerald-500/45 dark:bg-emerald-500/50 rounded-full"
                            style={{
                              left: `${((4 - 1) / 18) * 100}%`,
                              width: `${((9 - 4) / 18) * 100}%`,
                            }}
                            title="Faixa ideal recomendada: níveis 4 a 9"
                          />
                        </div>

                        <input
                          type="range"
                          min={1}
                          max={19}
                          step={1}
                          value={clampedZstdLevel}
                          onChange={(e) =>
                            onChangePackConfig({
                              ...packConfig,
                              level: Number(e.target.value),
                            })
                          }
                          className="w-full accent-emerald-500 cursor-pointer"
                        />

                        {/* Mathematically exact markers */}
                        <div className="relative h-5 mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                          {ZSTD_MARKERS.map((m) => {
                            const pct = ((m.val - 1) / 18) * 100;
                            const translate =
                              m.val === 1
                                ? "translate-x-0"
                                : m.val === 19
                                  ? "-translate-x-full"
                                  : "-translate-x-1/2";
                            return (
                              <button
                                key={m.val}
                                type="button"
                                onClick={() =>
                                  onChangePackConfig({ ...packConfig, level: m.val })
                                }
                                style={{ left: `${pct}%` }}
                                className={`absolute top-0 ${translate} whitespace-nowrap cursor-pointer hover:text-emerald-600 dark:hover:text-emerald-400 ${
                                  m.highlight
                                    ? "font-bold text-emerald-600 dark:text-emerald-400"
                                    : ""
                                }`}
                              >
                                {m.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Speed bands with MB/s tooltips */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5 pt-1">
                      {ZSTD_PRESET_BANDS.map((band) => {
                        const isBandActive =
                          (band.title === "1–3" && clampedZstdLevel <= 3) ||
                          (band.title === "4–6" && clampedZstdLevel >= 4 && clampedZstdLevel <= 6) ||
                          (band.title === "7" && clampedZstdLevel === 7) ||
                          (band.title === "8–9" && clampedZstdLevel >= 8 && clampedZstdLevel <= 9) ||
                          (band.title === "10–11" && clampedZstdLevel >= 10 && clampedZstdLevel <= 11) ||
                          (band.title === "12–19" && clampedZstdLevel >= 12);
                        return (
                          <HoverTooltip key={band.title} className="w-full" content={band.tip}>
                            <button
                              type="button"
                              onClick={() =>
                                onChangePackConfig({ ...packConfig, level: band.level })
                              }
                              className={`w-full text-left px-2.5 py-2 rounded-lg border text-[11px] transition cursor-pointer ${
                                isBandActive
                                  ? "border-emerald-500 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-semibold"
                                  : "border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/60"
                              }`}
                            >
                              <div className="font-bold">{band.title} · {band.sub}</div>
                              <div className="text-[10px] opacity-80">{band.speed}</div>
                            </button>
                          </HoverTooltip>
                        );
                      })}
                    </div>

                    <p className="text-xs text-slate-600 dark:text-zinc-400">
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        Faixa ideal (4–9):
                      </strong>{" "}
                      use 4–6 para empacotar mais rápido grandes quantidades de dados e 7–9 para menor espaço mantendo ótima velocidade. Níveis acima de 11 são muito mais lentos com ganho diminuto.
                    </p>
                  </div>
                )}

                {/* LZMA2 Slider 1..9 */}
                {packConfig.format === "7z_lzma2" && (
                  <div className="space-y-2.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-medium text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                        Nível de Compressão LZMA2
                        <HoverTooltip content="Velocidades típicas no LZMA2: níveis 1–3 (~40–70 MB/s), níveis 4–6 (~18–35 MB/s) e níveis 7–9 (~5–15 MB/s, bem mais lento).">
                          <HelpCircle className="w-4 h-4 text-slate-400 hover:text-violet-500 cursor-help" />
                        </HoverTooltip>
                      </span>
                      <HoverTooltip content={getLzma2Speed(clampedLzma2Level)}>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400 cursor-help">
                          Nível {clampedLzma2Level} · {getLzma2Speed(clampedLzma2Level)}
                        </span>
                      </HoverTooltip>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={9}
                      step={1}
                      value={clampedLzma2Level}
                      onChange={(e) =>
                        onChangePackConfig({
                          ...packConfig,
                          level: Number(e.target.value),
                        })
                      }
                      className="w-full accent-emerald-500 cursor-pointer"
                    />
                    <div className="flex justify-between text-xs text-slate-500 dark:text-zinc-400">
                      <span>1–3 · ~40–70 MB/s</span>
                      <span>5 · Padrão (~18–35 MB/s)</span>
                      <span>7–9 · ~5–15 MB/s</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Password protection (always clickable) */}
          <div className="pt-3 border-t border-slate-200 dark:border-zinc-800 space-y-3">
            <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-800 dark:text-zinc-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={packConfig.encrypt}
                onChange={(e) => handleToggleEncrypt(e.target.checked)}
                className="w-4 h-4 accent-violet-500 cursor-pointer"
              />
              <Lock className="w-4 h-4 text-amber-500" />
              Proteger pacote com senha
            </label>

            {autoSwitchedTo7z && packConfig.encrypt && (
              <div className="flex items-start gap-2 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3.5 py-2.5 text-xs text-violet-800 dark:text-violet-300">
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  O formato foi ajustado automaticamente para .7z (Zstandard) para habilitar senha AES-256.
                </span>
              </div>
            )}

            {packConfig.encrypt && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl">
                <input
                  type="password"
                  value={packConfig.password}
                  onChange={(e) =>
                    onChangePackConfig({ ...packConfig, password: e.target.value })
                  }
                  placeholder="Digite a senha do pacote"
                  className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3.5 py-2 text-sm outline-none focus:border-violet-500"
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
                  className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3.5 py-2 text-sm outline-none focus:border-violet-500"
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
