import { BarChart3, ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { BatchEstimate } from "../types";
import { formatBytes, formatPercentSaved, getBasename } from "../utils/format";

interface EstimationBarProps {
  estimate: BatchEstimate | null;
  loading: boolean;
}

export function EstimationBar({ estimate, loading }: EstimationBarProps) {
  const [expanded, setExpanded] = useState(false);

  if (!estimate) return null;

  const { total_original_bytes, total_min_bytes, total_max_bytes, items } = estimate;
  const isRange = total_min_bytes !== total_max_bytes;
  const minSaved = formatPercentSaved(total_original_bytes, total_max_bytes);
  const maxSaved = formatPercentSaved(total_original_bytes, total_min_bytes);

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-zinc-400">
              Estimativa Prévia das Mídias {loading ? "(calculando...)" : ""}
            </div>
            <div className="text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
              {formatBytes(total_original_bytes)} →{" "}
              <span className="text-emerald-600 dark:text-emerald-400">
                {isRange
                  ? `~${formatBytes(total_min_bytes)} a ${formatBytes(total_max_bytes)}`
                  : formatBytes(total_min_bytes)}
              </span>{" "}
              <span className="text-base font-bold text-emerald-600/90 dark:text-emerald-400/90">
                ({isRange ? `${minSaved} a ${maxSaved}` : minSaved})
              </span>
            </div>
          </div>
        </div>

        {items.length > 0 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            {expanded ? "Ocultar detalhes" : `Ver por arquivo (${items.length})`}
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {expanded && (
        <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800 border-t border-slate-100 dark:border-zinc-800 pt-2">
          {items.map((item) => {
            const range = item.min_bytes !== item.max_bytes;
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
                    "Original mantido"
                  ) : (
                    <>
                      {formatBytes(item.original_bytes)} →{" "}
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        {range
                          ? `~${formatBytes(item.min_bytes)}–${formatBytes(item.max_bytes)}`
                          : formatBytes(item.min_bytes)}
                      </strong>{" "}
                      <span className="font-semibold">
                        ({formatPercentSaved(item.original_bytes, item.max_bytes)})
                      </span>
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
