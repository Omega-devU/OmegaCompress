import { ResetButton } from "./ResetButton";
import { open } from "@tauri-apps/plugin-dialog";
import { Bell, FileWarning, FolderOpen, Languages, Monitor, Moon, RotateCcw, Sun, ZoomIn } from "lucide-react";
import { useI18n } from "../i18n";
import { AppLanguage, ThemeMode } from "../types";
import { ErrorLogPanel } from "./ErrorLogPanel";

export type UiScaleMode = "compact" | "default" | "large" | "xlarge";

interface SettingsTabProps {
  theme: ThemeMode;
  onChangeTheme: (theme: ThemeMode) => void;
  uiScale: UiScaleMode;
  onChangeUiScale: (scale: UiScaleMode) => void;
  defaultOutputDir: string;
  onChangeDefaultOutputDir: (dir: string) => void;
  onRestoreNotices?: () => void;
  onResetSettings?: () => void;
  rememberSettings: boolean;
  onChangeRememberSettings: (enabled: boolean) => void;
  startAdvanced: boolean;
  onChangeStartAdvanced: (enabled: boolean) => void;
  allowUpscale: boolean;
  onChangeAllowUpscale: (enabled: boolean) => void;
  hideLossyWarning: boolean;
  onChangeHideLossyWarning: (hide: boolean) => void;
}

export function SettingsTab({
  theme,
  onChangeTheme,
  uiScale,
  onChangeUiScale,
  defaultOutputDir,
  onChangeDefaultOutputDir,
  onRestoreNotices,
  onResetSettings,
  rememberSettings,
  onChangeRememberSettings,
  startAdvanced,
  onChangeStartAdvanced,
  allowUpscale,
  onChangeAllowUpscale,
  hideLossyWarning,
  onChangeHideLossyWarning,
}: SettingsTabProps) {
  const { lang, setLang, tr } = useI18n();

  async function handlePickDefaultDir() {
    const dir = await open({
      directory: true,
      multiple: false,
      title: tr("Escolha a pasta de saída padrão", "Choose the default output folder"),
    });
    if (typeof dir === "string" && dir.length > 0) {
      onChangeDefaultOutputDir(dir);
    }
  }

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      {/* Language */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5 space-y-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2">
              <Languages className="w-5 h-5 text-emerald-500" />
              {tr("Idioma", "Language")}
            </h2>
            <p className="text-sm text-slate-600 dark:text-zinc-400">
              {tr(
                "Escolha o idioma da interface no compressor e no visualizador de pacotes.",
                "Choose the interface language for the compressor and the archive viewer.",
              )}
            </p>
          </div>
          {onResetSettings && <ResetButton onClick={onResetSettings} />}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {(
            [
              { id: "pt", label: "Português (Brasil)", tag: "PT-BR" },
              { id: "en", label: "English", tag: "EN" },
            ] as { id: AppLanguage; label: string; tag: string }[]
          ).map(({ id, label, tag }) => (
            <button
              key={id}
              type="button"
              onClick={() => setLang(id)}
              className={`flex items-center justify-between gap-2.5 p-3.5 rounded-xl border-2 text-sm font-semibold transition cursor-pointer ${
                lang === id
                  ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
              }`}
            >
              <span>{label}</span>
              <span className="text-[11px] font-bold uppercase tracking-wider opacity-75">
                {tag}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Theme */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
            {tr("Aparência", "Appearance")}
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            {tr(
              "Escolha entre o tema claro, escuro ou seguir as configurações do sistema.",
              "Choose between light, dark, or following your system appearance settings.",
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {(
            [
              { id: "system", label: tr("Sistema", "System"), Icon: Monitor },
              { id: "light", label: tr("Claro", "Light"), Icon: Sun },
              { id: "dark", label: tr("Escuro", "Dark"), Icon: Moon },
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

        <div className="pt-3 border-t border-slate-200 dark:border-zinc-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2">
                <ZoomIn className="w-4 h-4 text-emerald-500" />
                {tr("Tamanho da Interface", "Interface Size")}
              </h3>
              <p className="text-xs text-slate-600 dark:text-zinc-400">
                {tr(
                  "Ajusta a escala dos textos e controles do aplicativo.",
                  "Adjusts the scale of text and controls across the application.",
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {(
              [
                { id: "compact", label: tr("Compacto", "Compact"), tag: "90%" },
                { id: "default", label: tr("Padrão", "Default"), tag: "100%" },
                { id: "large", label: tr("Grande", "Large"), tag: "110%" },
                { id: "xlarge", label: tr("Extra Grande", "Extra Large"), tag: "120%" },
              ] as { id: UiScaleMode; label: string; tag: string }[]
            ).map(({ id, label, tag }) => (
              <button
                key={id}
                type="button"
                onClick={() => onChangeUiScale(id)}
                className={`flex flex-col items-center justify-center gap-0.5 py-2.5 px-3 rounded-xl border-2 text-xs font-semibold transition cursor-pointer ${
                  uiScale === id
                    ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700"
                }`}
              >
                <span>{label}</span>
                <span className="text-[10px] font-bold opacity-75">{tag}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Default Output Folder */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
            {tr("Pasta de Saída Padrão", "Default Output Folder")}
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            {tr(
              "Quando nenhuma pasta específica for selecionada na aba Saída, o aplicativo salvará seus arquivos aqui.",
              "When no specific folder is selected on the Output tab, the app will save your files here.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div title={defaultOutputDir || undefined} className="flex-1 min-w-[240px] rounded-xl border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3.5 py-2.5 text-sm text-slate-700 dark:text-zinc-200 truncate">
            {defaultOutputDir ||
              tr(
                "Automática (pasta do primeiro arquivo / OmegaCompress_Saida)",
                "Automatic (first file's folder / OmegaCompress_Saida)",
              )}
          </div>

          <button
            type="button"
            onClick={handlePickDefaultDir}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 cursor-pointer"
          >
            <FolderOpen className="w-4 h-4 text-emerald-500" />
            {tr("Escolher Pasta", "Choose Folder")}
          </button>

          {defaultOutputDir && (
            <button
              type="button"
              onClick={() => onChangeDefaultOutputDir("")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              {tr("Usar Automática", "Use Automatic")}
            </button>
          )}
        </div>
      </section>

      {/* Warnings & Behavior */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5 space-y-4">
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
            <input type="checkbox" checked={rememberSettings} className="accent-emerald-600"
              onChange={(event) => onChangeRememberSettings(event.target.checked)} />
            {tr("Manter as últimas configurações ao iniciar", "Remember last settings on startup")}
          </label>
          <p className="ml-6 text-xs text-slate-600 dark:text-zinc-400">
            {tr("Reabre com o último modo, compressão, organização dos pacotes e destino. Cada sessão começa com a fila vazia e pede novamente as senhas.",
              "Restores your last mode, compression settings, archive organization and destination. Each session starts with an empty queue and asks for passwords again.")}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
          <input type="checkbox" checked={rememberSettings ? false : startAdvanced} disabled={rememberSettings}
            onChange={(event) => onChangeStartAdvanced(event.target.checked)} className="accent-emerald-600" />
          {tr("Iniciar no Modo Avançado", "Start in Advanced Mode")}
        </label>

        <div className="pt-3 border-t border-slate-200 dark:border-zinc-800 space-y-1.5">
          <label className="flex items-center gap-2 text-sm font-medium cursor-pointer text-slate-900 dark:text-zinc-100">
            <input
              type="checkbox"
              checked={allowUpscale}
              onChange={(event) => onChangeAllowUpscale(event.target.checked)}
              className="accent-emerald-600"
            />
            {tr(
              "Permitir resolução maior que a fonte (Upscale)",
              "Allow resolution higher than source (Upscale)",
            )}
          </label>
          <p className="text-xs text-slate-600 dark:text-zinc-400 pl-6 leading-relaxed">
            {tr(
              "Na maioria das vezes não faz sentido ampliar a resolução, pois isso não cria detalhes reais e costuma aumentar o tamanho e o tempo de codificação. Ative apenas se precisar padronizar fotos ou vídeos menores em uma resolução fixa (desbloqueia resolução fixa global e mantém a resolução personalizada no editor individual mesmo quando a fonte for menor).",
              "In most cases upscaling does not make sense, as it adds no real detail and usually increases file size and encoding time. Enable only when standardizing smaller photos or videos to a fixed resolution (unlocks global fixed resolution and preserves chosen per-file resolution even when the source is smaller).",
            )}
          </p>
        </div>
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2">
              <Bell className="w-5 h-5 text-amber-500" />
              {tr("Aviso de Otimização de Mídia", "Media Optimization Notice")}
            </h2>
            <p className="text-sm text-slate-600 dark:text-zinc-400">
              {tr(
                "Exibe um lembrete explicando a otimização visual antes de processar vídeos, imagens ou áudios pela primeira vez.",
                "Shows a reminder explaining visual optimization before processing videos, images, or audio for the first time.",
              )}
            </p>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={!hideLossyWarning}
              onChange={(e) => onChangeHideLossyWarning(!e.target.checked)} className="accent-emerald-600" />
            {tr("Mostrar antes da otimização", "Show before optimization")}
          </label>
        </div>
      </section>

      {onRestoreNotices && (
        <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                {tr("Dicas e avisos da interface", "Interface tips and notices")}
              </h2>
              <p className="text-xs text-slate-600 dark:text-zinc-400">
                {tr(
                  "Reexibe todos os lembretes e avisos que foram dispensados anteriormente.",
                  "Re-enables all reminders and notices that were previously dismissed.",
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={onRestoreNotices}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-100 dark:border-zinc-700 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
            >
              {tr("Restaurar dicas e avisos", "Restore tips and notices")}
            </button>
          </div>
        </section>
      )}

      {/* Error Log */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5 space-y-4">
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-2">
            <FileWarning className="w-5 h-5 text-red-500" />
            {tr("Log de Erros", "Error Log")}
          </h2>
          <p className="text-sm text-slate-600 dark:text-zinc-400">
            {tr(
              "Registro automático de falhas do FFmpeg, empacotamento e fallback de GPU para diagnóstico.",
              "Automatic log of FFmpeg, archiving, and GPU fallback errors for troubleshooting.",
            )}
          </p>
        </div>
        <ErrorLogPanel />
      </section>
    </div>
  );
}
