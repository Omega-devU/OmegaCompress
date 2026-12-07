import { CollapsibleSection } from "./CollapsibleSection";
import { HoverTooltip } from "./HoverTooltip";
import { BarChart3, CheckCircle2, ChevronDown, ChevronUp, FlaskConical, X } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../i18n";
import { BatchEstimate } from "../types";
import { formatBytes, formatPercentSaved, getBasename, hasNoEstimatedSavings } from "../utils/format";

interface EstimationBarProps {
  estimate: BatchEstimate | null;
  loading: boolean;
  advanced?: boolean;
  canSampleEstimate?: boolean;
  sampling?: boolean;
  sampleProgress?: { completed: number; total: number } | null;
  onRunSampleEstimate?: () => void;
  onCancelSampleEstimate?: () => void;
}

const ESTIMATE_PAGE_SIZE = 80;

export function EstimationBar({
  estimate,
  loading,
  advanced = false,
  canSampleEstimate = false,
  sampling = false,
  sampleProgress = null,
  onRunSampleEstimate,
  onCancelSampleEstimate,
}: EstimationBarProps) {
  const { tr } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [visibleCount, setVisibleCount] = useState(ESTIMATE_PAGE_SIZE);

  if (!estimate) return null;

  const { total_original_bytes, total_min_bytes, total_max_bytes, items, is_sampled } = estimate;
  const isRange = total_min_bytes !== total_max_bytes;
  const minSizePercent = formatPercentSaved(total_original_bytes, total_min_bytes);
  const maxSizePercent = formatPercentSaved(total_original_bytes, total_max_bytes);
  const rangeSep = tr(" a ", " to ");
  const noSavings = hasNoEstimatedSavings(total_original_bytes, total_min_bytes);
  const savingColor = noSavings ? "text-red-700 dark:text-red-400"
    : total_max_bytes > total_original_bytes ? "text-amber-700 dark:text-amber-300"
      : "text-emerald-600 dark:text-emerald-400";
  const showSampled = is_sampled && !loading && !sampling;

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-zinc-400">
              <span>
                {tr("Estimativa Prévia das Mídias", "Media Pre-Estimation")}
              </span>
              <span className="inline-grid items-center whitespace-nowrap">
                <span
                  aria-hidden={!showSampled}
                  className={`[grid-area:1/1] inline-flex w-fit items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 ${showSampled ? "" : "invisible"}`}
                >
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  {tr("Medido por amostra real", "Measured by real sample")}
                </span>
                <span className={`[grid-area:1/1] ${loading ? "" : "invisible"}`} aria-hidden={!loading}>
                  {tr("Calculando...", "Calculating...")}
                </span>
              </span>
            </div>
            <div className="text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
              {formatBytes(total_original_bytes)} →{" "}
              <span className={noSavings ? undefined : savingColor}>
                {isRange
                  ? `~${formatBytes(total_min_bytes)}${rangeSep}${formatBytes(total_max_bytes)}`
                  : `~${formatBytes(total_min_bytes)}`}
              </span>{" "}
              <span className={`text-base font-bold ${savingColor}`}>
                ({noSavings && total_min_bytes <= total_original_bytes ? tr("sem ganho previsto", "no estimated savings") : isRange ? `${minSizePercent}${rangeSep}${maxSizePercent}` : minSizePercent})
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {advanced && (canSampleEstimate || sampling) && (
            sampling ? (
              <div className="inline-flex items-center gap-2 rounded-xl border border-violet-500/40 bg-violet-500/10 px-3 py-1.5 text-xs font-semibold text-violet-700 dark:text-violet-300">
                <FlaskConical className="w-3.5 h-3.5 animate-pulse shrink-0" />
                <span>
                  {tr(
                    `Testando amostra (${sampleProgress?.completed ?? 0}/${sampleProgress?.total ?? 1})...`,
                    `Sampling (${sampleProgress?.completed ?? 0}/${sampleProgress?.total ?? 1})...`,
                  )}
                </span>
                {onCancelSampleEstimate && (
                  <button
                    type="button"
                    onClick={onCancelSampleEstimate}
                    className="inline-flex items-center gap-1 rounded-md bg-violet-600/20 hover:bg-violet-600/30 px-1.5 py-0.5 text-[11px] font-bold cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    {tr("Cancelar", "Cancel")}
                  </button>
                )}
              </div>
            ) : (
              onRunSampleEstimate && (
                <HoverTooltip
                  content={tr(
                    "Decodifica e codifica trechos reais dos vídeos, áudios e imagens selecionados usando o codec e os filtros atuais para medir o tamanho com precisão.",
                    "Decodes and encodes real samples of selected videos, audio, and images using the current codec and filters to measure output size accurately.",
                  )}
                >
                  <button
                    type="button"
                    disabled={loading}
                    onClick={onRunSampleEstimate}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 disabled:opacity-45 disabled:cursor-not-allowed px-3 py-1.5 text-xs font-bold text-violet-700 dark:text-violet-300 transition cursor-pointer"
                  >
                    <FlaskConical className="w-3.5 h-3.5 shrink-0" />
                    {is_sampled
                      ? tr("Recalcular amostra", "Re-run sample")
                      : tr("Testar amostra", "Sample test")}
                  </button>
                </HoverTooltip>
              )
            )
          )}

          {items.length > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              {expanded
                ? tr("Ocultar detalhes", "Hide details")
                : tr(`Ver por arquivo (${items.length})`, `View by file (${items.length})`)}
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>

      <CollapsibleSection open={expanded} unmountOnClose>{() => (
        <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800 border-t border-slate-100 dark:border-zinc-800 pt-2">
          {items.slice(0, visibleCount).map((item) => {
            const range = item.min_bytes !== item.max_bytes;
            const noItemSavings = hasNoEstimatedSavings(item.original_bytes, item.min_bytes);
            return (
              <div
                key={item.path}
                className="py-2 flex items-center justify-between gap-3 text-sm"
              >
                <span className="truncate font-medium text-slate-700 dark:text-zinc-300" title={item.path}>
                  {getBasename(item.path)}
                </span>
                <span className="shrink-0 text-slate-500 dark:text-zinc-400">
                  {item.passthrough ? (
                    tr("Original mantido", "Original kept")
                  ) : (
                    <>
                      {formatBytes(item.original_bytes)} →{" "}
                      <strong className={item.max_bytes > item.original_bytes ? "text-amber-700 dark:text-amber-300" : noItemSavings ? undefined : "text-emerald-600 dark:text-emerald-400"}>
                        {range
                          ? `~${formatBytes(item.min_bytes)}–${formatBytes(item.max_bytes)}`
                          : `~${formatBytes(item.min_bytes)}`}
                      </strong>{" "}
                      <span className="font-semibold">
                        ({noItemSavings && item.min_bytes <= item.original_bytes ? tr("sem ganho previsto", "no estimated savings") : range
                          ? `${formatPercentSaved(item.original_bytes, item.min_bytes)}${rangeSep}${formatPercentSaved(item.original_bytes, item.max_bytes)}`
                          : formatPercentSaved(item.original_bytes, item.min_bytes)})
                      </span>
                      {item.is_sampled && (
                        <span className="ml-1.5 inline-flex items-center rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                          {tr("amostra", "sample")}
                        </span>
                      )}
                    </>
                  )}
                </span>
              </div>
            );
          })}
          {visibleCount < items.length && (
            <button type="button" onClick={() => setVisibleCount((count) => count + ESTIMATE_PAGE_SIZE)}
              className="w-full py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline">
              {tr(`Mostrar mais (${items.length - visibleCount} restantes)`, `Show more (${items.length - visibleCount} remaining)`)}
            </button>
          )}
        </div>
      )}</CollapsibleSection>
    </div>
  );
}
