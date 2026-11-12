import {
  AlertCircle,
  CheckCircle2,
  FolderOutput,
  Loader2,
  Package,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { MediaProgressEvent, OptimizedItemResult } from "../types";
import { formatBytes, formatPercentSaved, getBasename } from "../utils/format";

interface ExecutionViewProps {
  totalFiles: number;
  running: boolean;
  progress: MediaProgressEvent | null;
  completedCount: number;
  results: OptimizedItemResult[];
  error: string | null;
  onCancel: () => void;
  onChoosePack: () => void;
  onChooseLoose: () => void;
  onReset: () => void;
}

export function ExecutionView({
  totalFiles,
  running,
  progress,
  completedCount,
  results,
  error,
  onCancel,
  onChoosePack,
  onChooseLoose,
  onReset,
}: ExecutionViewProps) {
  const [expandedError, setExpandedError] = useState<string | null>(null);

  const totalOrig = results.reduce((a, r) => a + r.originalBytes, 0);
  const totalOut = results.reduce((a, r) => a + r.outputBytes, 0);
  const overallPercent =
    totalFiles > 0
      ? Math.min(
          100,
          Math.round(
            ((completedCount + (progress ? progress.percent / 100 : 0)) / totalFiles) * 100,
          ),
        )
      : 0;

  return (
    <div className="w-full max-w-3xl mx-auto rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 shadow-sm space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {running ? (
            <Loader2 className="w-6 h-6 animate-spin text-emerald-500 shrink-0" />
          ) : (
            <ShieldCheck className="w-6 h-6 text-emerald-500 shrink-0" />
          )}
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">
              {running ? "Processando Mídia..." : "Otimização e Trava Anti-Inflação Concluídas"}
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {running
                ? progress
                  ? `${getBasename(progress.path)} (${progress.percent.toFixed(0)}%)`
                  : "Preparando codificadores..."
                : `${results.length} itens processados · ${formatBytes(totalOrig)} → ${formatBytes(totalOut)} (${formatPercentSaved(totalOrig, totalOut)})`}
            </p>
          </div>
        </div>

        {running && (
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
          >
            <XCircle className="w-4 h-4" />
            Cancelar
          </button>
        )}
      </div>

      {/* Progress Bar */}
      {running && (
        <div className="space-y-1.5">
          <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-200"
              style={{ width: `${overallPercent}%` }}
            />
          </div>
          <div className="flex justify-between text-xs text-slate-500 dark:text-zinc-400">
            <span>
              {completedCount} de {totalFiles} concluídos
            </span>
            <span>{overallPercent}%</span>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Results list */}
      {results.length > 0 && (
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800 border border-slate-100 dark:border-zinc-800 rounded-xl">
          {results.map((item) => {
            const isOptimized = item.status === "optimized";
            const isFailed = item.status === "failed";
            return (
              <div key={item.originalPath} className="p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {isOptimized ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    ) : isFailed ? (
                      <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span
                      className="text-sm font-medium text-slate-800 dark:text-zinc-200 truncate"
                      title={item.originalPath}
                    >
                      {getBasename(item.originalPath)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-xs shrink-0">
                    <span className="text-slate-500 dark:text-zinc-400">
                      {formatBytes(item.originalBytes)} → {formatBytes(item.outputBytes)}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full font-medium ${
                        isOptimized
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : isFailed
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300"
                      }`}
                    >
                      {isOptimized ? formatPercentSaved(item.originalBytes, item.outputBytes) : item.badge}
                    </span>
                  </div>
                </div>

                {!isOptimized && item.badge && (
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 pl-6">
                    <span>{item.badge}</span>
                    {item.errorDetail && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedError(
                            expandedError === item.originalPath ? null : item.originalPath,
                          )
                        }
                        className="underline text-amber-600 dark:text-amber-400 cursor-pointer"
                      >
                        {expandedError === item.originalPath ? "Ocultar erro" : "Ver detalhe"}
                      </button>
                    )}
                  </div>
                )}

                {item.warning && (
                  <div className="text-xs text-amber-600 dark:text-amber-400 pl-6">
                    Aviso: {item.warning}
                  </div>
                )}

                {expandedError === item.originalPath && item.errorDetail && (
                  <pre className="ml-6 p-2 rounded-lg bg-slate-100 dark:bg-zinc-950 text-[11px] text-red-600 dark:text-red-400 overflow-x-auto">
                    {item.errorDetail}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Next Step Choice: Pack or Loose */}
      {!running && results.length > 0 && (
        <div className="pt-2 border-t border-slate-100 dark:border-zinc-800 space-y-3">
          <p className="text-sm font-medium text-slate-800 dark:text-zinc-200">
            Empacotar tudo num único arquivo (.7z / .zip)?
          </p>
          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={onChoosePack}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer"
            >
              <Package className="w-4 h-4" />
              SIM — Empacotar (.7z / .zip)
            </button>
            <button
              type="button"
              onClick={onChooseLoose}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-800 dark:text-zinc-100 transition-colors cursor-pointer"
            >
              <FolderOutput className="w-4 h-4" />
              NÃO — Manter Arquivos Soltos
            </button>
          </div>
        </div>
      )}

      {!running && results.length === 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onReset}
            className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 cursor-pointer"
          >
            Voltar ao início
          </button>
        </div>
      )}
    </div>
  );
}
