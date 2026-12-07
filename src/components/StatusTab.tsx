import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Modal } from "./Modal";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileCheck2,
  FileText,
  FileWarning,
  FolderOpen,
  Loader2,
  PackageOpen,
  RotateCcw,
  ShieldCheck,
  Square,
  X,
} from "lucide-react";
import { type Dispatch, type SetStateAction, useEffect, useState } from "react";
import { StatusTabViewState } from "../utils/entryGroups";
import { useI18n } from "../i18n";
import { ArchiveOutputInfo, FinalizeResult, OptimizedItemResult } from "../types";
import {
  formatBytes,
  formatPercentSaved,
  getBasename,
  getParentDir,
} from "../utils/format";
import { ErrorLogPanel } from "./ErrorLogPanel";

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
  activeMediaCount: number;
  overallMediaPercent: number;
  mediaCompletedCount: number;
  mediaTotalCount: number;
  archivePercent: number;
  stageStartedAt: number | null;
  etaSeconds: number | null;
  finishedDurationSeconds: number | null;
  errorMessage: string | null;
  onCancel: () => void;
  onOpenArchive: (archivePath: string) => void;
  onOpenFolder: (dirPath: string) => void;
  onGoToEntry: () => void;
  onResetForNewBatch: () => void;
  viewState?: StatusTabViewState;
  onChangeViewState?: Dispatch<SetStateAction<StatusTabViewState>>;
}

export function StatusTab({
  stage,
  results,
  finalizeResult,
  wantPack,
  currentMediaPath,
  currentMediaPercent,
  activeMediaCount,
  overallMediaPercent,
  mediaCompletedCount,
  mediaTotalCount,
  archivePercent,
  stageStartedAt,
  etaSeconds,
  finishedDurationSeconds,
  errorMessage,
  onCancel,
  onOpenArchive,
  onOpenFolder,
  onGoToEntry,
  onResetForNewBatch,
  viewState,
  onChangeViewState,
}: StatusTabProps) {
  const { tr } = useI18n();
  const isRunning = stage === "media" || stage === "finalizing";
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [showErrorLogModal, setShowErrorLogModal] = useState(false);
  const [localQuery, setLocalQuery] = useState("");
  const [localResultFilter, setLocalResultFilter] = useState("all");
  const query = viewState ? viewState.query : localQuery;
  const resultFilter = viewState ? viewState.resultFilter : localResultFilter;
  const setQuery = (nextQuery: string) => {
    if (onChangeViewState) {
      onChangeViewState((prev) => ({ ...prev, query: nextQuery }));
    } else {
      setLocalQuery(nextQuery);
    }
  };
  const setResultFilter = (nextFilter: string) => {
    if (onChangeViewState) {
      onChangeViewState((prev) => ({ ...prev, resultFilter: nextFilter }));
    } else {
      setLocalResultFilter(nextFilter);
    }
  };
  const [revealError, setRevealError] = useState(false);
  const search = query.trim().toLocaleLowerCase();
  const visibleResults = results.filter((item) => {
    if (!item.originalPath.toLocaleLowerCase().includes(search)) return false;
    if (resultFilter === "kept") return ["kept_original", "document_included", "passthrough"].includes(item.status);
    return resultFilter === "all" || resultFilter === item.status;
  });
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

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
  const clampedCurrentMediaPercent = Math.min(100, Math.max(0, currentMediaPercent));

  const finalItemsByPath = new Map(finalizeResult?.items.map((item) => [item.original_path, item]));
  const archives: ArchiveOutputInfo[] =
    finalizeResult?.archives && finalizeResult.archives.length > 0
      ? finalizeResult.archives
      : finalizeResult?.archive_path && finalizeResult.archive_size_bytes != null
        ? [
            {
              path: finalizeResult.archive_path,
              size_bytes: finalizeResult.archive_size_bytes,
              format: "zst" as const,
              item_count: results.length,
            },
          ]
        : [];
  const volumeCountLabel = (count: number) => count === 1
    ? tr("1 volume", "1 volume")
    : tr(`${count} volumes`, `${count} volumes`);
  const archivePathSet = new Set(archives.map((a) => a.path));
  const archiveTotalBytes = archives.reduce((acc, a) => acc + a.size_bytes, 0);
  const nonArchivedFinalBytes = results.reduce((acc, r) => {
    const fin = finalItemsByPath.get(r.originalPath);
    if (fin && archivePathSet.has(fin.final_path)) return acc;
    return acc + (r.outputBytes > 0 ? r.outputBytes : r.originalBytes);
  }, 0);

  const totalOriginalBytes = results.reduce((acc, r) => acc + r.originalBytes, 0);
  const sumIndividualFinalBytes = results.reduce(
    (acc, r) => acc + (r.outputBytes > 0 ? r.outputBytes : r.originalBytes),
    0,
  );

  const hasPackedArchiveSize = archives.length > 0;
  const hasSingleArchiveOnly = archives.length === 1 && nonArchivedFinalBytes === 0;

  const totalFinalBytes = finalizeResult
    ? archives.length > 0
      ? archiveTotalBytes + nonArchivedFinalBytes
      : sumIndividualFinalBytes
    : sumIndividualFinalBytes;

  const totalSavedBytes = totalOriginalBytes - totalFinalBytes;
  const totalSavedPercent =
    totalOriginalBytes > 0 ? (totalSavedBytes / totalOriginalBytes) * 100 : 0;

  const optimizedCount = results.filter((r) => r.status === "optimized" && r.outputBytes < r.originalBytes).length;
  const convertedCount = results.filter((r) => r.status === "optimized" && r.outputBytes >= r.originalBytes).length;
  const keptCount = results.filter((r) => (r.status === "kept_original" || (r.status === "passthrough" && r.category !== "Other"))).length;
  const documentCount = results.filter(
    (r) => r.status === "document_included" || (r.status === "passthrough" && r.category === "Other"),
  ).length;
  const failedCount = results.filter((r) => r.status === "failed").length;
  const completedWithFailures = failedCount > 0 || Boolean(finalizeResult?.replacement_error);
  const originalDispositions: Record<string, string> = {
    original_trashed: tr("Original movido para a Lixeira", "Original moved to the Recycle Bin"),
    original_deleted: tr("Original excluído", "Original deleted"),
    original_missing: tr("Original já ausente", "Original already missing"),
    original_left: tr("Original mantido no local", "Original left in place"),
    original_recoverable: tr("Original guardado na pasta de recuperação", "Original saved in recovery folder"),
  };

  const outputFolderToOpen = archives[0]?.path
    ? getParentDir(archives[0].path)
    : finalizeResult?.archive_path
      ? getParentDir(finalizeResult.archive_path)
      : finalizeResult?.items[0]?.final_path
        ? getParentDir(finalizeResult.items[0].final_path)
        : "";

  if (stage === "idle" && results.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-10 text-center space-y-4">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-slate-100 dark:bg-zinc-800 flex items-center justify-center text-slate-500 dark:text-zinc-400">
          <FileCheck2 className="w-7 h-7" />
        </div>
        <div className="space-y-1">
          <h2 className="text-xl font-bold text-slate-900 dark:text-zinc-100">
            {tr("Nenhum processamento em andamento", "No processing in progress")}
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400 max-w-md mx-auto">
            {tr(
              "Adicione seus arquivos na aba Entrada, ajuste as preferências em Mídia e Saída e clique em Iniciar Processamento.",
              "Add your files on the Input tab, adjust preferences on Media and Output, and click Start Processing.",
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToEntry}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer"
        >
          {tr("Ir para Entrada", "Go to Input")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Running Progress Card */}
      {isRunning && (
        <section className="rounded-2xl border border-emerald-500/30 bg-paper dark:bg-zinc-900 p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Loader2 className="w-6 h-6 text-emerald-500 animate-spin shrink-0" />
              <div>
                <h2 className="text-xl font-bold text-slate-900 dark:text-zinc-100">
                  {stage === "media"
                    ? tr("Otimizando Mídias...", "Optimizing Media...")
                    : wantPack
                      ? tr("Empacotando e Finalizando...", "Packaging & Finalizing...")
                      : tr(
                          "Salvando Arquivos na Pasta de Destino...",
                          "Saving Files to Destination Folder...",
                        )}
                </h2>
                <p className="text-sm text-slate-600 dark:text-zinc-400">
                  {stage === "media" && currentMediaPath
                    ? tr(
                        `Arquivo atual: ${getBasename(currentMediaPath)} (${mediaCompletedCount}/${Math.max(1, mediaTotalCount)})`,
                        `Current file: ${getBasename(currentMediaPath)} (${mediaCompletedCount}/${Math.max(1, mediaTotalCount)})`,
                      )
                    : stage === "finalizing"
                      ? tr(
                          "Aplicando compactação final e organizando os arquivos...",
                          "Applying final compression and organizing files...",
                        )
                      : tr("Preparando fila de processamento...", "Preparing processing queue...")}
                </p>
              </div>
            </div>

            {(stage === "media" || stage === "finalizing") && (
              <button
                type="button"
                onClick={onCancel}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-red-300 dark:border-red-800/70 bg-red-500/10 hover:bg-red-500/20 text-red-700 dark:text-red-300 text-sm font-semibold cursor-pointer"
              >
                <Square className="w-4 h-4 fill-current" />
                {tr("Cancelar", "Cancel")}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 px-4 py-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-emerald-500" />
                {tr("Tempo nesta etapa", "Time in this stage")}
              </div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                {formatDuration(elapsedSeconds)}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 px-4 py-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                {tr("Tempo restante estimado", "Estimated time remaining")}
              </div>
              <div className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                {etaSeconds === null
                  ? tr("Calculando...", "Calculating...")
                  : etaSeconds === 0
                    ? tr("Quase pronto...", "Almost done...")
                    : `~${formatDuration(etaSeconds)}`}
              </div>
              <div className="mt-0.5 min-h-8 text-[11px] text-slate-500 dark:text-zinc-400">
                {etaSeconds !== null
                  ? tr("Baseado no ritmo de progresso real", "Based on real progress rate")
                  : activePercent <= 0
                    ? tr(
                        "Aguardando feedback inicial de progresso...",
                        "Waiting for initial progress feedback...",
                      )
                    : tr("Medindo ritmo do processamento...", "Measuring processing speed...")}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 px-4 py-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                {tr("Progresso geral da etapa", "Overall stage progress")}
              </div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                {Math.round(activePercent)}%
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-semibold text-slate-600 dark:text-zinc-400">
                <span>
                  {stage === "media"
                    ? tr("Progresso geral da etapa (mídias)", "Overall stage progress (media)")
                    : wantPack
                      ? tr("Progresso do empacotamento", "Packaging progress")
                      : tr("Progresso da finalização", "Finalizing progress")}
                </span>
                <span className="tabular-nums">{Math.round(activePercent)}%</span>
              </div>
              <div role="progressbar" aria-label={tr("Progresso da etapa", "Stage progress")}
                aria-valuenow={Math.round(activePercent)}
                className="h-3 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-200"
                  style={{
                    width: `${Math.min(100, Math.max(0, activePercent))}%`,
                  }}
                />
              </div>
            </div>

            {stage === "media" && (
              <div className="min-h-8">
                {activeMediaCount > 1 ? (
                  <p className="text-xs text-slate-600 dark:text-zinc-400">
                    {tr(`Processando ${activeMediaCount} arquivos em paralelo`, `Processing ${activeMediaCount} files in parallel`)}
                  </p>
                ) : currentMediaPath && (
                  <div className="space-y-1 pt-0.5">
                    <div className="flex justify-between items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
                      <span className="truncate">
                        {tr("Arquivo atual:", "Current file:")}{" "}
                        <strong className="text-slate-700 dark:text-zinc-200">
                          {getBasename(currentMediaPath)}
                        </strong>
                      </span>
                      <span className="font-semibold tabular-nums shrink-0">
                        {Math.round(clampedCurrentMediaPercent)}%
                      </span>
                    </div>
                    <div role="progressbar" aria-label={getBasename(currentMediaPath)}
                      aria-valuenow={Math.round(clampedCurrentMediaPercent)}
                      className="h-1.5 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className="h-full bg-sky-500 transition-all duration-200"
                        style={{
                          width: `${Math.min(100, Math.max(0, clampedCurrentMediaPercent))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Error Banner */}
      {errorMessage && (
        <div className="flex items-start gap-3 rounded-2xl border border-red-500/35 bg-red-500/10 px-5 py-4 text-sm text-red-700 dark:text-red-300">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">
              {tr("Não foi possível concluir o processamento", "Could not complete processing")}
            </p>
            <p>{errorMessage}</p>
          </div>
        </div>
      )}

      {/* Summary Banner when Done / Cancelled / Error */}
      {!isRunning &&
        (results.length > 0 ||
          finalizeResult !== null ||
          stage === "error" ||
          stage === "cancelled") && (
          <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-6 shadow-sm space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div
                  className={`p-3 rounded-2xl ${
                    stage === "cancelled"
                      ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      : stage === "error"
                        ? "bg-red-500/15 text-red-600 dark:text-red-400"
                        : completedWithFailures
                          ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                          : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  }`}
                >
                  {stage === "error" || completedWithFailures ? (
                    <AlertCircle className="w-7 h-7" />
                  ) : stage === "cancelled" ? (
                    <Ban className="w-7 h-7" />
                  ) : (
                    <CheckCircle2 className="w-7 h-7" />
                  )}
                </div>
                <div>
                  <h2 className="text-2xl font-extrabold text-slate-900 dark:text-zinc-100">
                    {stage === "cancelled"
                      ? tr("Processamento Cancelado", "Processing Cancelled")
                      : stage === "error"
                        ? tr("Processamento Interrompido", "Processing Interrupted")
                        : completedWithFailures
                          ? tr("Concluído com falhas", "Completed with issues")
                          : tr("Processamento Concluído", "Processing Complete")}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-zinc-400 mt-0.5">
                    {results.length > 0 ? (
                      <>
                        {tr(
                          `${optimizedCount} otimizado(s) · ${keptCount} mantido(s) · ${documentCount} documento(s)/outro(s)`,
                          `${optimizedCount} optimized · ${keptCount} kept · ${documentCount} document(s)/other`,
                        )}
                        {convertedCount > 0 && tr(` · ${convertedCount} convertido(s) sem redução`, ` · ${convertedCount} converted without savings`)}
                        {failedCount > 0
                          ? tr(` · ${failedCount} falha(s)`, ` · ${failedCount} failed`)
                          : ""}
                        {stage === "done" && finishedDurationSeconds != null
                          ? tr(
                              ` · Concluído em ${formatDuration(finishedDurationSeconds)}`,
                              ` · Finished in ${formatDuration(finishedDurationSeconds)}`,
                            )
                          : ""}
                      </>
                    ) : stage === "error" ? (
                      tr(
                        "Falha antes da conclusão do lote. Volte para ajustar ou inicie um novo lote.",
                        "Failed before batch completion. Go back to adjust or start a new batch.",
                      )
                    ) : (
                      tr("Operação cancelada pelo usuário.", "Operation cancelled by user.")
                    )}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {(stage === "done" || finalizeResult !== null) && outputFolderToOpen && (
                  <button
                    type="button"
                    onClick={() => onOpenFolder(outputFolderToOpen)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold shadow-md cursor-pointer"
                  >
                    <FolderOpen className="w-4 h-4" />
                    {tr("Abrir Pasta de Saída", "Open Output Folder")}
                  </button>
                )}

                {archives.length === 1 && (
                  <button
                    type="button"
                    onClick={() => onOpenArchive(archives[0].path)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-bold shadow-sm cursor-pointer"
                  >
                    <PackageOpen className="w-4 h-4" />
                    {tr("Abrir Pacote", "Open Archive")}
                  </button>
                )}

                {(completedWithFailures || stage === "error") && (
                  <button
                    type="button"
                    onClick={() => setShowErrorLogModal(true)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-700 dark:text-red-300 text-sm font-semibold cursor-pointer"
                  >
                    <FileWarning className="w-4 h-4" />
                    {tr("Ver Log de Erros", "View Error Log")}
                  </button>
                )}

                <button
                  type="button"
                  onClick={onGoToEntry}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-sm font-semibold cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  {tr("Voltar para Entrada", "Back to Input")}
                </button>

                <button
                  type="button"
                  onClick={onResetForNewBatch}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-sm font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  {tr("Novo Lote", "New Batch")}
                </button>
              </div>
            </div>

            {finalizeResult?.replacement_error && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
                <p>{tr(
                  "O pacote foi gravado. A substituição dos originais ficou incompleta. Consulte o estado de cada arquivo abaixo.",
                  "The archive was saved. Original replacement was incomplete. See each file's status below.",
                )}</p>
                <p className="mt-1 break-all text-xs">{finalizeResult.replacement_error}</p>
              </div>
            )}

            {/* Big Size Comparison */}
            {finalizeResult !== null && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-200 dark:border-zinc-800">
                <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 p-4 border border-slate-200/80 dark:border-zinc-800">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    {tr("Tamanho Original", "Original Size")}
                  </div>
                  <div className="text-2xl font-extrabold text-slate-900 dark:text-zinc-100 mt-1">
                    {formatBytes(totalOriginalBytes)}
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 p-4 border border-slate-200/80 dark:border-zinc-800">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    {hasSingleArchiveOnly
                      ? tr("Tamanho do Pacote Final", "Final Archive Size")
                      : hasPackedArchiveSize
                        ? tr("Tamanho Total Final", "Total Final Size")
                        : tr("Tamanho Final", "Final Size")}
                  </div>
                  <div className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1 flex items-center gap-2">
                    <span>{formatBytes(totalFinalBytes)}</span>
                  </div>
                </div>

                <div className={`rounded-xl p-4 border ${totalSavedBytes <= 0
                  ? "bg-red-500/10 border-red-500/25 text-red-800 dark:text-red-300"
                  : "bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300"}`}>
                  <div className="text-xs font-semibold uppercase tracking-wide">
                    {totalSavedBytes < 0 ? tr("Aumento de tamanho", "Size increase") : tr("Economia Total", "Total Savings")}
                  </div>
                  <div className="text-3xl font-extrabold mt-1">
                    {totalSavedBytes < 0
                      ? `+${formatBytes(-totalSavedBytes)}${totalOriginalBytes > 0 ? ` (+${(-totalSavedPercent).toFixed(1)}%)` : ""}`
                      : totalSavedBytes === 0 ? tr("Sem redução", "No reduction")
                        : `${totalSavedPercent.toFixed(1)}% (${formatBytes(totalSavedBytes)})`}
                  </div>
                </div>
              </div>
            )}

            {archives.length === 1 && (
              <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 px-4 py-3 text-sm text-slate-700 dark:text-zinc-300 flex items-center gap-2">
                <PackageOpen className="w-4 h-4 text-emerald-500 shrink-0" />
                <span className="font-semibold">{tr("Pacote gerado:", "Archive created:")}</span>
                <span className="truncate font-mono text-xs sm:text-sm">
                  {archives[0].path}
                </span>
                {archives[0].volume_count != null && (
                  <span className="ml-auto shrink-0 whitespace-nowrap text-xs text-slate-500 dark:text-zinc-400">
                    {volumeCountLabel(archives[0].volume_count)}
                  </span>
                )}
              </div>
            )}

            {archives.length > 1 && (
              <div className="rounded-xl bg-slate-50 dark:bg-zinc-950/60 border border-slate-200 dark:border-zinc-800 p-3.5 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 flex items-center gap-1.5">
                  <PackageOpen className="w-4 h-4 text-emerald-500 shrink-0" />
                  {tr(`Pacotes gerados (${archives.length})`, `Archives created (${archives.length})`)}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {archives.map((arc) => (
                    <div
                      key={arc.path}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-slate-900 dark:text-zinc-100 truncate" title={arc.path}>
                          {getBasename(arc.path)}
                        </div>
                        <div className="text-slate-500 dark:text-zinc-400">
                          {formatBytes(arc.size_bytes)} · {arc.item_count}{" "}
                          {arc.item_count === 1 ? tr("item", "item") : tr("itens", "items")}
                          {arc.volume_count != null && ` · ${volumeCountLabel(arc.volume_count)}`}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenArchive(arc.path)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold shrink-0 cursor-pointer"
                      >
                        <PackageOpen className="w-3.5 h-3.5" />
                        {tr("Abrir", "Open")}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

      {/* Tall Per-File List */}
      {results.length > 0 && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
              {tr(
                `Detalhamento por Arquivo (${results.length})`,
                `Per-File Breakdown (${results.length})`,
              )}
            </h3>
          </div>

          <div className="flex flex-wrap gap-2 border-b border-slate-200 px-5 py-2 text-xs dark:border-zinc-800">
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
              aria-label={tr("Buscar resultado", "Search results")} placeholder={tr("Buscar resultado", "Search results")}
              className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-zinc-700" />
            <select value={resultFilter} onChange={(event) => setResultFilter(event.target.value)}
              aria-label={tr("Filtrar resultados", "Filter results")} className="rounded-lg border border-slate-300 px-2 py-1.5 dark:border-zinc-700">
              <option value="all">{tr("Todos", "All")}</option>
              <option value="optimized">{tr("Otimizados", "Optimized")}</option>
              <option value="kept">{tr("Mantidos", "Kept")}</option>
              <option value="failed">{tr("Falhas", "Failed")}</option>
              <option value="cancelled">{tr("Cancelados", "Cancelled")}</option>
            </select>
          </div>
          {revealError && <p role="alert" className="px-5 py-2 text-xs text-red-700 dark:text-red-400">{tr("Não foi possível mostrar o arquivo.", "Could not reveal the file.")}</p>}
          <div className="divide-y divide-slate-200 dark:divide-zinc-800">
            {visibleResults.length === 0 && <p className="px-5 py-4 text-sm text-slate-600 dark:text-zinc-400">{tr("Nenhum resultado encontrado.", "No matching results.")}</p>}
            {visibleResults.map((item) => {
              const isKept = item.status === "kept_original";
              const isDoc =
                item.status === "document_included" || item.status === "passthrough";
              const isFailed = item.status === "failed";
              const isCancelled = item.status === "cancelled";
              const finalItem = finalItemsByPath.get(item.originalPath);
              const disposition = finalItem && originalDispositions[finalItem.status];

              return (
                <div
                  key={item.originalPath}
                  data-context-file-path={finalItem?.final_path || item.originalPath}
                  data-context-scope="status"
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
                          {item.outputBytes < item.originalBytes ? tr("Otimizado", "Optimized") : tr("Convertido", "Converted")}
                        </span>
                      )}

                      {isKept && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-sky-500/15 text-sky-700 dark:text-sky-300">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          {item.badge}
                        </span>
                      )}

                      {isDoc && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
                          <FileText className="w-3.5 h-3.5" />
                          {finalItem?.status === "kept_original"
                            ? tr("Original mantido", "Original kept")
                            : item.status === "passthrough" || !finalItem
                              ? item.badge
                              : archivePathSet.has(finalItem.final_path)
                                ? tr("Incluído no pacote final", "Included in final archive")
                                : tr("Copiado sem alteração", "Copied without changes")}
                        </span>
                      )}

                      {isFailed && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-500/15 text-red-700 dark:text-red-300">
                          <AlertCircle className="w-3.5 h-3.5" />
                          {finalItem
                            ? tr("Conversão falhou · original usado", "Conversion failed · original used")
                            : tr("Falha na otimização · original mantido na origem", "Optimization failed · original kept at source")}
                        </span>
                      )}

                      {isCancelled && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                          {tr("Cancelado", "Cancelled")}
                        </span>
                      )}
                    </div>

                    {item.relativePath && item.relativePath !== (item.originalPath.split(/[/\\]/).pop() ?? item.originalPath) && (
                      <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                        {item.relativePath}
                      </p>
                    )}

                    {finalItem && archivePathSet.has(finalItem.final_path) && archives.length > 1 && (
                      <p className="text-xs font-medium text-violet-700 dark:text-violet-300">
                        {tr("Empacotado em:", "Packed in:")}{" "}
                        <span className="font-mono">{getBasename(finalItem.final_path)}</span>
                      </p>
                    )}
                    {disposition && <p className="text-xs font-medium">{disposition}</p>}
                    {disposition && finalItem && finalItem.final_path !== finalItem.original_path && (
                      <p className="break-all text-xs">{tr("Saída gravada em", "Output saved to")} {finalItem.final_path}</p>
                    )}
                    {finalItem?.final_path && !archivePathSet.has(finalItem.final_path) && (
                      <button type="button" onClick={() => {
                        setRevealError(false);
                        revealItemInDir(finalItem.final_path).catch(() => setRevealError(true));
                      }} className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 underline hover:text-emerald-700 dark:text-emerald-300 dark:hover:text-emerald-200 cursor-pointer">
                        <FolderOpen className="h-3.5 w-3.5" /> {tr("Mostrar na pasta", "Show in folder")}
                      </button>
                    )}
                    {item.metadataStatus && <p className="text-xs">
                      {item.metadataStatus === "verified"
                        ? tr("Tags conferidas pelo FFprobe", "Tags checked by FFprobe")
                        : tr("Remoção de metadados solicitada na conversão", "Metadata removal requested during conversion")}
                    </p>}
                    {item.warning && <p className="break-words text-xs text-amber-800 dark:text-amber-300">{item.warning}</p>}

                    {item.errorDetail && (
                      <div className="flex flex-wrap items-start gap-2 pt-0.5">
                        <p className="text-xs text-red-600 dark:text-red-400 break-all flex-1 min-w-0">
                          {item.errorDetail}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard
                              .writeText(`${item.originalPath}\n${item.errorDetail}`)
                              .then(() => {
                                setCopiedPath(item.originalPath);
                                window.setTimeout(() => setCopiedPath(null), 1800);
                              })
                              .catch(() => {});
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-red-500/30 text-[11px] font-medium text-red-600 dark:text-red-300 hover:bg-red-500/10 cursor-pointer shrink-0"
                        >
                          {copiedPath === item.originalPath ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-500" />
                              {tr("Copiado", "Copied")}
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              {tr("Copiar erro", "Copy error")}
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-right shrink-0">
                    {item.status === "optimized" ? (() => {
                      const origStr = formatBytes(item.originalBytes);
                      const outStr = formatBytes(item.outputBytes);
                      const sameDisplay = origStr === outStr && item.originalBytes !== item.outputBytes && item.originalBytes >= 1024 * 1024;
                      const dispOrig = sameDisplay ? `${(item.originalBytes / (1024 * 1024)).toFixed(2)} MB` : origStr;
                      const dispOut = sameDisplay ? `${(item.outputBytes / (1024 * 1024)).toFixed(2)} MB` : outStr;
                      return (
                        <div className="flex items-center gap-2 text-base font-bold">
                          <span className="text-slate-500 dark:text-zinc-400">
                            {dispOrig}
                          </span>
                          <ArrowRight className="w-4 h-4 text-slate-400" />
                          <span className="text-slate-900 dark:text-zinc-100">
                            {dispOut}
                          </span>
                          <span className={["ml-1 px-2 py-0.5 rounded-lg text-sm font-extrabold", item.outputBytes < item.originalBytes ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-slate-100 dark:bg-zinc-800"].join(" ")}>
                            {formatPercentSaved(item.originalBytes, item.outputBytes)}
                          </span>
                        </div>
                      );
                    })() : (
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

      {showErrorLogModal && (
        <Modal title={tr("Log de Erros do OmegaCompress", "OmegaCompress Error Log")} onClose={() => setShowErrorLogModal(false)}>
          <div
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileWarning className="w-5 h-5 text-red-500" />
                <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                  {tr("Log de Erros do OmegaCompress", "OmegaCompress Error Log")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowErrorLogModal(false)}
                aria-label={tr("Fechar", "Close")}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ErrorLogPanel compact />
          </div>
        </Modal>
      )}
    </div>
  );
}
