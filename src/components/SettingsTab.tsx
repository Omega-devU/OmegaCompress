import { open } from "@tauri-apps/plugin-dialog";
import { Bell, FolderOpen, Monitor, Moon, RotateCcw, Sun } from "lucide-react";
import { ThemeMode } from "../types";

interface SettingsTabProps {
  theme: ThemeMode;
  onChangeTheme: (theme: ThemeMode) => void;
  defaultOutputDir: string;
  onChangeDefaultOutputDir: (dir: string) => void;
  hideLossyWarning: boolean;
  onChangeHideLossyWarning: (hide: boolean) => void;
}

export function SettingsTab({
  theme,
  onChangeTheme,
  defaultOutputDir,
  onChangeDefaultOutputDir,
  hideLossyWarning,
  onChangeHideLossyWarning,
}: SettingsTabProps) {
  async function handlePickDefaultDir() {
    const dir = await open({
      directory: true,
      multiple: false,
      title: "Escolha a pasta de saída padrão",
    });
    if (typeof dir === "string" && dir.length > 0) {
      onChangeDefaultOutputDir(dir);
    }
  }

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      {/* Theme */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
            Aparência
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            Escolha entre o tema claro, escuro ou seguir as configurações do sistema.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {(
            [
              { id: "system", label: "Sistema", Icon: Monitor },
              { id: "light", label: "Claro", Icon: Sun },
              { id: "dark", label: "Escuro", Icon: Moon },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeTheme(id)}
              className={`flex items-center justify-center gap-2.5 p-3.5 rounded-xl border-2 text-sm font-semibold transition cursor-pointer ${
                theme === id
                  ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Default Output Folder */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
            Pasta de Saída Padrão
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            Quando nenhuma pasta específica for selecionada na aba Saída, o aplicativo salvará seus arquivos aqui.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[240px] rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3.5 py-2.5 text-sm text-slate-700 dark:text-zinc-200 truncate">
            {defaultOutputDir || "Automática (pasta do primeiro arquivo / OmegaCompress_Saida)"}
          </div>

          <button
            type="button"
            onClick={handlePickDefaultDir}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 cursor-pointer"
          >
            <FolderOpen className="w-4 h-4 text-emerald-500" />
            Escolher Pasta
          </button>

          {defaultOutputDir && (
            <button
              type="button"
              onClick={() => onChangeDefaultOutputDir("")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Usar Automática
            </button>
          )}
        </div>
      </section>

      {/* Warnings & Behavior */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2">
              <Bell className="w-5 h-5 text-amber-500" />
              Aviso de Otimização de Mídia
            </h2>
            <p className="text-sm text-slate-600 dark:text-zinc-400">
              Exibe um lembrete explicando a otimização visual antes de processar vídeos, imagens ou áudios pela primeira vez.
            </p>
          </div>

          <button
            type="button"
            onClick={() => onChangeHideLossyWarning(!hideLossyWarning)}
            className={`px-4 py-2 rounded-xl text-sm font-semibold border transition cursor-pointer shrink-0 ${
              !hideLossyWarning
                ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800"
            }`}
          >
            {hideLossyWarning ? "Reativar Aviso" : "Aviso Ativo"}
          </button>
        </div>
      </section>
    </div>
  );
}
