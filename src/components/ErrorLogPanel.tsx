import { Check, Copy, FileWarning, FolderOpen, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { clearErrorLog, getErrorLog, openErrorLogFolder } from "../api";
import { useI18n } from "../i18n";
import { ErrorLogSnapshot } from "../types";
import { formatBytes } from "../utils/format";
import { Modal } from "./Modal";

export function ErrorLogPanel({ compact = false }: { compact?: boolean }) {
  const { tr } = useI18n();
  const [snapshot, setSnapshot] = useState<ErrorLogSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearStatus, setClearStatus] = useState(false);
  const [clearing, setClearing] = useState(false);

  const loadLog = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const data = await getErrorLog(400);
      setSnapshot(data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLog();
  }, [loadLog]);

  async function handleCopy() {
    if (!snapshot?.content) return;
    try {
      await navigator.clipboard.writeText(snapshot.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleClear() {
    setErr(null);
    setClearing(true);
    try {
      await clearErrorLog();
      setConfirmClear(false);
      setClearStatus(true);
      await loadLog();
    } catch (e) {
      setConfirmClear(false);
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setClearing(false);
    }
  }

  async function handleOpenFolder() {
    setErr(null);
    try {
      await openErrorLogFolder();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-slate-600 dark:text-zinc-400 truncate" title={snapshot?.path}>
            {snapshot?.path || "omegacompress_errors.log"}
          </div>
          {snapshot && (
            <div className="text-[11px] text-slate-500 dark:text-zinc-400">
              {snapshot.size_bytes > 0
                ? `${formatBytes(snapshot.size_bytes)} · ${snapshot.line_count} ${tr("linhas", "lines")}`
                : tr("Nenhum erro registrado até o momento.", "No errors recorded yet.")}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={loadLog}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {tr("Atualizar", "Refresh")}
          </button>

          <button
            type="button"
            disabled={!snapshot?.content}
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-45 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? tr("Copiado", "Copied") : tr("Copiar tudo", "Copy all")}
          </button>

          <button
            type="button"
            onClick={handleOpenFolder}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-sky-500" />
            {tr("Abrir pasta", "Open folder")}
          </button>

          <button
            type="button"
            disabled={!snapshot?.content}
            onClick={() => {
              setClearStatus(false);
              setConfirmClear(true);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-red-500/35 text-red-600 dark:text-red-400 hover:bg-red-500/10 disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {tr("Limpar", "Clear")}
          </button>
        </div>
      </div>

      {err && (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          {err}
        </div>
      )}
      {clearStatus && <p role="status" className="text-xs text-emerald-800 dark:text-emerald-300">{tr("Log limpo.", "Log cleared.")}</p>}
      {confirmClear && (
        <Modal title={tr("Limpar o log de erros?", "Clear the error log?")} onClose={clearing ? undefined : () => setConfirmClear(false)}>
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-paper p-6 shadow-xl dark:bg-zinc-900">
            <h3 className="font-bold">{tr("Limpar o log de erros?", "Clear the error log?")}</h3>
            <p className="text-sm">{tr("O histórico de diagnóstico será apagado.", "Diagnostic history will be deleted.")}</p>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={clearing} onClick={() => setConfirmClear(false)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-zinc-700">{tr("Cancelar", "Cancel")}</button>
              <button type="button" disabled={clearing} onClick={handleClear} className="rounded-lg bg-red-600 px-3 py-2 text-sm text-white">{tr("Limpar", "Clear")}</button>
            </div>
          </div>
        </Modal>
      )}

      {snapshot?.content ? (
        <pre
          className={`${
            compact ? "max-h-72" : "max-h-60"
          } overflow-auto rounded-xl border border-slate-300 dark:border-zinc-800 bg-zinc-950 text-zinc-100 p-3 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-all select-text`}
        >
          {snapshot.content}
        </pre>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-zinc-700 bg-slate-50/70 dark:bg-zinc-950/40 px-4 py-6 text-center text-xs text-slate-500 dark:text-zinc-400 flex flex-col items-center gap-1.5">
          <FileWarning className="w-5 h-5 opacity-60" />
          <span>
            {tr(
              "O registro de erros fica vazio enquanto todas as operações forem concluídas sem falhas.",
              "The error log stays empty as long as all operations finish without errors.",
            )}
          </span>
        </div>
      )}
    </div>
  );
}
