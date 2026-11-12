import {
  AlertOctagon,
  Check,
  Edit3,
  Flame,
  FolderCheck,
  Loader2,
} from "lucide-react";
import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ArchiveProgressEvent, DestinationMode } from "../types";

interface DestinationPanelProps {
  packing: boolean;
  running: boolean;
  progress: ArchiveProgressEvent | null;
  error: string | null;
  trashUnavailablePrompt: boolean;
  onDismissTrashPrompt: () => void;
  onConfirmPermanentDelete: () => void;
  onBack: () => void;
  onFinalize: (mode: DestinationMode) => void;
}

export function DestinationPanel({
  packing,
  running,
  progress,
  error,
  trashUnavailablePrompt,
  onDismissTrashPrompt,
  onConfirmPermanentDelete,
  onBack,
  onFinalize,
}: DestinationPanelProps) {
  const [selectedKind, setSelectedKind] = useState<
    "another_folder" | "rename_omega" | "replace_originals"
  >("another_folder");
  const [targetDir, setTargetDir] = useState<string>("");
  const [showReplaceConfirm, setShowReplaceConfirm] = useState(false);

  async function pickTargetDir() {
    const dir = await open({
      directory: true,
      multiple: false,
      title: "Escolher pasta de destino",
    });
    if (typeof dir === "string" && dir.length > 0) {
      setTargetDir(dir);
    }
  }

  function handleConfirm() {
    if (selectedKind === "another_folder") {
      if (!targetDir) return;
      onFinalize({ mode: "another_folder", target_dir: targetDir });
    } else if (selectedKind === "rename_omega") {
      onFinalize({ mode: "rename_omega" });
    } else {
      setShowReplaceConfirm(true);
    }
  }

  return (
    <div className="w-full max-w-2xl mx-auto rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 shadow-sm space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">
          Destino dos Arquivos
        </h2>
        <p className="text-xs text-slate-500 dark:text-zinc-400">
          Escolha onde salvar {packing ? "o pacote final" : "os arquivos processados"}.
        </p>
      </div>

      <div className="space-y-3">
        {/* 1. Another Folder (Recommended Green) */}
        <div
          onClick={() => setSelectedKind("another_folder")}
          className={`rounded-xl border-2 p-4 cursor-pointer transition-colors space-y-3 ${
            selectedKind === "another_folder"
              ? "border-emerald-500 bg-emerald-500/10"
              : "border-emerald-500/40 hover:border-emerald-500"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <FolderCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  Salvar em Outra Pasta (Padrão Recomendado)
                </div>
                <p className="text-xs text-slate-600 dark:text-zinc-300">
                  Recria a estrutura de subpastas no destino escolhido e mantém os originais
                  intocados.
                </p>
              </div>
            </div>
            {selectedKind === "another_folder" && (
              <Check className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
          </div>

          {selectedKind === "another_folder" && (
            <div className="flex items-center gap-2 pl-8">
              <input
                type="text"
                readOnly
                value={targetDir}
                placeholder="Nenhuma pasta selecionada..."
                className="flex-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs text-slate-700 dark:text-zinc-300"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  pickTargetDir();
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                Escolher Pasta
              </button>
            </div>
          )}
        </div>

        {/* 2. Rename (_omega) */}
        <div
          onClick={() => setSelectedKind("rename_omega")}
          className={`rounded-xl border p-4 cursor-pointer transition-colors flex items-start justify-between gap-3 ${
            selectedKind === "rename_omega"
              ? "border-sky-500 bg-sky-500/10"
              : "border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
          }`}
        >
          <div className="flex items-start gap-3">
            <Edit3 className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                Renomear (_omega)
              </div>
              <p className="text-xs text-slate-600 dark:text-zinc-300">
                Salva na mesma pasta com sufixo <code>_omega</code> (ex.:{" "}
                <code>video_omega.mkv</code>) sem sobrescrever arquivos existentes.
              </p>
            </div>
          </div>
          {selectedKind === "rename_omega" && (
            <Check className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0" />
          )}
        </div>

        {/* 3. Replace Originals (Red Alert) */}
        <div
          onClick={() => setSelectedKind("replace_originals")}
          className={`rounded-xl border-2 p-4 cursor-pointer transition-colors flex items-start justify-between gap-3 ${
            selectedKind === "replace_originals"
              ? "border-red-500 bg-red-500/10"
              : "border-red-500/35 hover:border-red-500"
          }`}
        >
          <div className="flex items-start gap-3">
            <Flame className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-red-700 dark:text-red-300">
                Substituir Originais
              </div>
              <p className="text-xs text-red-700/80 dark:text-red-300/80">
                Envia os originais otimizados para a Lixeira após validação completa. Itens
                mantidos pela Trava Anti-Inflação não são removidos.
              </p>
            </div>
          </div>
          {selectedKind === "replace_originals" && (
            <Check className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0" />
          )}
        </div>
      </div>

      {running && (
        <div className="space-y-1.5 rounded-xl border border-slate-200 dark:border-zinc-800 p-3">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-zinc-300">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
            {packing ? "Compactando e gravando destino..." : "Gravando arquivos no destino..."}
            {progress ? ` (${progress.percent.toFixed(0)}%)` : ""}
          </div>
          {progress && (
            <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${Math.min(100, progress.percent)}%` }}
              />
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="flex justify-between gap-3">
        <button
          type="button"
          disabled={running}
          onClick={onBack}
          className="px-4 py-2.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
        >
          Voltar
        </button>
        <button
          type="button"
          disabled={running || (selectedKind === "another_folder" && !targetDir)}
          onClick={handleConfirm}
          className={`px-6 py-2.5 rounded-xl text-sm font-semibold text-white disabled:opacity-50 cursor-pointer ${
            selectedKind === "replace_originals"
              ? "bg-red-600 hover:bg-red-500"
              : "bg-emerald-600 hover:bg-emerald-500"
          }`}
        >
          {packing ? "Compactar e Salvar" : "Salvar Arquivos"}
        </button>
      </div>

      {/* Red Replace Warning Modal */}
      {showReplaceConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-red-500/40 bg-white dark:bg-zinc-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 shrink-0">
                <AlertOctagon className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-semibold text-red-700 dark:text-red-300">
                  Confirmar Substituição dos Originais
                </h3>
                <p className="text-sm text-slate-700 dark:text-zinc-300 leading-relaxed">
                  Atenção: Os arquivos originais serão removidos e substituídos pelas versões
                  otimizadas. O recomendado é salvar em outra pasta, conferir o resultado e só
                  depois excluir os originais.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowReplaceConfirm(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowReplaceConfirm(false);
                  onFinalize({ mode: "replace_originals", allow_permanent_delete: false });
                }}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
              >
                Substituir Originais
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Second Modal when Recycle Bin is unavailable */}
      {trashUnavailablePrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-red-600/50 bg-white dark:bg-zinc-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-red-500/20 text-red-600 dark:text-red-400 shrink-0">
                <Flame className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-semibold text-red-700 dark:text-red-300">
                  Lixeira Indisponível — Remoção Permanente
                </h3>
                <p className="text-sm text-slate-700 dark:text-zinc-300 leading-relaxed">
                  A Lixeira do sistema não está disponível para este local (ex.: unidade de rede ou
                  volume removível). Deseja prosseguir com a remoção{" "}
                  <strong>permanente</strong> dos originais substituídos?
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={onDismissTrashPrompt}
                className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={onConfirmPermanentDelete}
                className="px-4 py-2 rounded-xl text-sm font-semibold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
              >
                Excluir Permanentemente
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
