import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileText,
  FolderOpen,
  Loader2,
  PackageOpen,
  RotateCcw,
  ShieldCheck,
  Square,
} from "lucide-react";
import { useEffect, useState } from "react";
import { FinalizeResult, OptimizedItemResult } from "../types";
import {
  formatBytes,
  formatPercentSaved,
  getBasename,
  getParentDir,
} from "../utils/format";

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

interface StatusTabProps {
  stage: "idle" | "media" | "finalizing" | "done" | "cancelled" | "error";
  results: OptimizedItemResult[];
  finalizeResult: FinalizeResult | null;
  wantPack: boolean;
  currentMediaPath: string | null;
  currentMediaPercent: number;
  overallMediaPercent: number;
  mediaCompletedCount: number;
  mediaTotalCount: number;
  archivePercent: number;
  stageStartedAt: number | null;
  finishedDurationSeconds: number | null;
  errorMessage: string | null;
  onCancel: () => void;
  onOpenArchive: (archivePath: string) => void;
  onOpenFolder: (dirPath: string) => void;
  onGoToEntry: () => void;
  onResetForNewBatch: () => void;
}

export function StatusTab({
  stage,
  results,
  finalizeResult,
  wantPack,
  currentMediaPath,
  currentMediaPercent,
  overallMediaPercent,
  mediaCompletedCount,
  mediaTotalCount,
  archivePercent,
  stageStartedAt,
  finishedDurationSeconds,
  errorMessage,
  onCancel,
  onOpenArchive,
  onOpenFolder,
  onGoToEntry,
  onResetForNewBatch,
}: StatusTabProps) {
  const isRunning = stage === "media" || stage === "finalizing";
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  useEffect(() => {
    if (!isRunning || stageStartedAt == null) {
      setElapsedSeconds(0);
      return;
    }

    const update = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - stageStartedAt) / 1000)));
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [isRunning, stage, stageStartedAt]);

  const activePercent = Math.min(
    100,
    Math.max(0, stage === "media" ? overallMediaPercent : archivePercent),
  );
  const etaSeconds =
    activePercent >= 2 && elapsedSeconds >= 1
      ? Math.max(1, Math.round((elapsedSeconds * (100 - activePercent)) / activePercent))
      : null;

  const totalOriginalBytes = results.reduce((acc, r) => acc + r.originalBytes, 0);
  const sumIndividualFinalBytes = results.reduce(
    (acc, r) => acc + (r.outputBytes > 0 ? r.outputBytes : r.originalBytes),
    0,
  );

  const hasPackedArchiveSize =
    wantPack &&
    finalizeResult?.archive_path != null &&
    finalizeResult.archive_size_bytes != null;

  const totalFinalBytes = hasPackedArchiveSize
    ? finalizeResult!.archive_size_bytes!
    : sumIndividualFinalBytes;

  const totalSavedBytes = Math.max(0, totalOriginalBytes - totalFinalBytes);
  const totalSavedPercent =
    totalOriginalBytes > 0 ? (totalSavedBytes / totalOriginalBytes) * 100 : 0;

  const optimizedCount = results.filter((r) => r.status === "optimized").length;
  const keptCount = results.filter((r) => r.status === "kept_original").length;
  const documentCount = results.filter(
    (r) => r.status === "document_included" || r.status === "passthrough",
  ).length;
  const failedCount = results.filter((r) => r.status === "failed").length;

  const outputFolderToOpen = finalizeResult?.archive_path
    ? getParentDir(finalizeResult.archive_path)
    : finalizeResult?.items[0]?.final_path
      ? getParentDir(finalizeResult.items[0].final_path)
      : "";

  if (stage === "idle" && results.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-10 text-center space-y-4">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-100 dark:bg-zinc-800 flex items-center justify-center text-slate-500 dark:text-zinc-400">
          <FileCheck2 className="w-7 h-7" />
        </div>
        <div className="space-y-1">
          <h2 className="text-xl font-bold text-slate-900 dark:text-zinc-100">
            Nenhum processamento em andamento
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400 max-w-md mx-auto">
            Adicione seus arquivos na aba Entrada, ajuste as preferências em Mídia e Saída e clique em Iniciar Processamento.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToEntry}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer"
        >
          Ir para Entrada
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Running Progress Card */}
      {isRunning && (
        <section className="rounded-2xl border border-emerald-500/30 bg-white dark:bg-zinc-900 p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Loader2 className="w-6 h-6 text-emerald-500 animate-spin shrink-0" />
              <div>
                <h2 className="text-xl font-bold text-slate-900 dark:text-zinc-100">
                  {stage === "media"
                    ? "Otimizando Mídias..."
                    : wantPack
                      ? "Empacotando e Finalizando..."
                      : "Salvando Arquivos na Pasta de Destino..."}
                </h2>
                <p className="text-sm text-slate-600 dark:text-zinc-400">
                  {stage === "media" && currentMediaPath
                    ? `Arquivo atual: ${getBasename(currentMediaPath)} (${mediaCompletedCount}/${Math.max(1, mediaTotalCount)})`
                    : stage === "finalizing"
                      ? "Aplicando compactação final e organizando os arquivos..."
                      : "Preparando fila de processamento..."}
                </p>
              </div>
            </div>

            {stage === "media" && (
              <button
                type="button"
                onClick={onCancel}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-red-300 dark:border-red-800/70 bg-red-500/10 hover:bg-red-500/20 text-red-700 dark:text-red-300 text-sm font-semibold cursor-pointer"
              >
                <Square className="w-4 h-4 fill-current" />
                Cancelar
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 px-4 py-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-emerald-500" />
                Tempo decorrido
              </div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                {formatDuration(elapsedSeconds)}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 px-4 py-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                Tempo restante estimado
              </div>
              <div className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                {etaSeconds !== null ? `~${formatDuration(etaSeconds)}` : "Calculando..."}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 px-4 py-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                Progresso geral da etapa
              </div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                {Math.round(activePercent)}%
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs font-semibold text-slate-600 dark:text-zinc-400">
              <span>
                {stage === "media"
                  ? currentMediaPath
                    ? `Arquivo atual (${Math.round(currentMediaPercent)}%)`
                    : "Progresso da mídia"
                  : "Progresso do empacotamento"}
              </span>
              <span>{Math.round(activePercent)}%</span>
            </div>
            <div className="h-3 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-200"
                style={{
                  width: `${Math.min(100, Math.max(4, activePercent))}%`,
                }}
              />
            </div>
          </div>
        </section>
      )}

      {/* Error Banner */}
      {errorMessage && (
        <div className="flex items-start gap-3 rounded-2xl border border-red-500/35 bg-red-500/10 px-5 py-4 text-sm text-red-700 dark:text-red-300">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Não foi possível concluir o processamento</p>
            <p>{errorMessage}</p>
          </div>
        </div>
      )}

      {/* Summary Banner when Done / Cancelled */}
      {!isRunning && (results.length > 0 || finalizeResult) && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div
                className={`p-3 rounded-2xl ${
                  stage === "cancelled"
                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                    : stage === "error"
                      ? "bg-red-500/15 text-red-600 dark:text-red-400"
                      : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {stage === "error" ? (
                  <AlertCircle className="w-7 h-7" />
                ) : (
                  <CheckCircle2 className="w-7 h-7" />
                )}
              </div>
              <div>
                <h2 className="text-2xl font-extrabold text-slate-900 dark:text-zinc-100">
                  {stage === "cancelled"
                    ? "Processamento Cancelado"
                    : stage === "error"
                      ? "Processamento Interrompido"
                      : "Processamento Concluído"}
                </h2>
                <p className="text-sm text-slate-600 dark:text-zinc-400 mt-0.5">
                  {optimizedCount} otimizado(s) · {keptCount} já no tamanho ideal ·{" "}
                  {documentCount} documento(s)/outro(s)
                  {failedCount > 0 ? ` · ${failedCount} falha(s)` : ""}
                  {stage === "done" && finishedDurationSeconds != null
                    ? ` · Concluído em ${formatDuration(finishedDurationSeconds)}`
                    : ""}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {finalizeResult?.archive_path && (
                <button
                  type="button"
                  onClick={() => onOpenArchive(finalizeResult.archive_path!)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold shadow-sm cursor-pointer"
                >
                  <PackageOpen className="w-4 h-4" />
                  Abrir Pacote
                </button>
              )}

              {outputFolderToOpen && (
                <button
                  type="button"
                  onClick={() => onOpenFolder(outputFolderToOpen)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 text-sm font-semibold cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4 text-emerald-500" />
                  Abrir Pasta de Saída
                </button>
              )}

              <button
                type="button"
                onClick={onResetForNewBatch}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-sm font-semibold cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Novo Lote
              </button>
            </div>
          </div>

          {/* Big Size Comparison */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-200 dark:border-zinc-800">
            <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 p-4 border border-slate-200/80 dark:border-zinc-800">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                Tamanho Original
              </div>
              <div className="text-2xl font-extrabold text-slate-900 dark:text-zinc-100 mt-1">
                {formatBytes(totalOriginalBytes)}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 p-4 border border-slate-200/80 dark:border-zinc-800">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                {hasPackedArchiveSize ? "Tamanho do Pacote Final" : "Tamanho Final"}
              </div>
              <div className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-2">
                <span>{formatBytes(totalFinalBytes)}</span>
              </div>
            </div>

            <div className="rounded-xl bg-emerald-500/10 p-4 border border-emerald-500/25">
              <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                Economia Total
              </div>
              <div className="text-3xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1">
                {totalSavedPercent >= 0.1
                  ? `${totalSavedPercent.toFixed(1)}% (${formatBytes(totalSavedBytes)})`
                  : "0% (Originais mantidos)"}
              </div>
            </div>
          </div>

          {finalizeResult?.archive_path && (
            <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 px-4 py-3 text-sm text-slate-700 dark:text-zinc-300 flex items-center gap-2">
              <PackageOpen className="w-4 h-4 text-emerald-500 shrink-0" />
              <span className="font-semibold">Pacote gerado:</span>
              <span className="truncate font-mono text-xs sm:text-sm">
                {finalizeResult.archive_path}
              </span>
            </div>
          )}
        </section>
      )}

      {/* Tall Per-File List */}
      {results.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
              Detalhamento por Arquivo ({results.length})
            </h3>
          </div>

          <div className="max-h-[calc(100vh-300px)] min-h-[360px] overflow-y-auto divide-y divide-slate-200 dark:divide-zinc-800">
            {results.map((item) => {
              const isKept = item.status === "kept_original";
              const isDoc =
                item.status === "document_included" || item.status === "passthrough";
              const isFailed = item.status === "failed";
              const isCancelled = item.status === "cancelled";

              return (
                <div
                  key={item.originalPath}
                  className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-zinc-800/30"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="text-base font-bold text-slate-900 dark:text-zinc-100 truncate">
                        {getBasename(item.originalPath)}
                      </span>

                      {item.status === "optimized" && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {item.badge || "Otimizado"}
                        </span>
                      )}

                      {isKept && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-sky-500/15 text-sky-700 dark:text-sky-300">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Já está no tamanho ideal (original mantido)
                        </span>
                      )}

                      {isDoc && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
                          <FileText className="w-3.5 h-3.5" />
                          {wantPack ? "Incluído no pacote final" : "Copiado sem alteração"}
                        </span>
                      )}

                      {isFailed && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-500/15 text-red-700 dark:text-red-300">
                          <AlertCircle className="w-3.5 h-3.5" />
                          Falha na otimização
                        </span>
                      )}

                      {isCancelled && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                          Cancelado
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                      {item.relativePath || item.originalPath}
                    </p>

                    {item.errorDetail && (
                      <p className="text-xs text-red-600 dark:text-red-400">
                        {item.errorDetail}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-right shrink-0">
                    {item.status === "optimized" ? (
                      <div className="flex items-center gap-2 text-base font-bold">
                        <span className="text-slate-500 dark:text-zinc-400">
                          {formatBytes(item.originalBytes)}
                        </span>
                        <ArrowRight className="w-4 h-4 text-slate-400" />
                        <span className="text-slate-900 dark:text-zinc-100">
                          {formatBytes(item.outputBytes)}
                        </span>
                        <span className="ml-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-sm font-extrabold">
                          {formatPercentSaved(item.originalBytes, item.outputBytes)}
                        </span>
                      </div>
                    ) : (
                      <div className="text-base font-bold text-slate-700 dark:text-zinc-300">
                        {formatBytes(item.originalBytes)}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
