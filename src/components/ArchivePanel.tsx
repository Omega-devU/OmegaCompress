import { AlertTriangle, Info, Lock, Package, Sliders } from "lucide-react";
import { ArchivePackConfig } from "../types";

interface ArchivePanelProps {
  itemCount: number;
  config: ArchivePackConfig;
  onChange: (next: ArchivePackConfig) => void;
  onBack: () => void;
  onContinue: () => void;
}

export function ArchivePanel({
  itemCount,
  config,
  onChange,
  onBack,
  onContinue,
}: ArchivePanelProps) {
  const passwordMismatch =
    config.encrypt &&
    (config.password.length === 0 || config.password !== config.passwordConfirm);
  const nameEmpty = config.archiveName.trim().length === 0;

  const zstdLevel = Math.min(19, Math.max(3, config.level));
  const zoneInfo =
    zstdLevel <= 9
      ? {
          color: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30",
          label: "Verde (3–9): Rápido e altamente eficiente",
        }
      : zstdLevel <= 15
        ? {
            color: "text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/30",
            label: "Amarelo (10–15): Alta densidade, maior uso de CPU",
          }
        : {
            color: "text-red-600 dark:text-red-400 bg-red-500/10 border-red-500/30",
            label: "Vermelho (16–19): Alerta de retorno decrescente e processamento lento",
          };

  return (
    <div className="w-full max-w-2xl mx-auto rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 shadow-sm space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <Package className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">
              Motor de Compactação Geral
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              {itemCount} {itemCount === 1 ? "item" : "itens"} serão empacotados em{" "}
              <code>.{config.format}</code>
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950 p-1">
          <button
            type="button"
            onClick={() =>
              onChange({
                ...config,
                mode: "basic",
                level: config.format === "7z" ? ([3, 7, 15].includes(config.level) ? config.level : 7) : 5,
              })
            }
            className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
              config.mode === "basic"
                ? "bg-emerald-600 text-white"
                : "text-slate-600 dark:text-zinc-300"
            }`}
          >
            Básico
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...config, mode: "advanced" })}
            className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
              config.mode === "advanced"
                ? "bg-emerald-600 text-white"
                : "text-slate-600 dark:text-zinc-300"
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Avançado
          </button>
        </div>
      </div>

      {/* Archive filename */}
      <div className="space-y-1.5">
        <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
          Nome do pacote
        </label>
        <div className="flex items-center rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 overflow-hidden">
          <input
            type="text"
            value={config.archiveName}
            onChange={(e) => onChange({ ...config, archiveName: e.target.value })}
            placeholder="OmegaPack"
            className="flex-1 px-3 py-2 text-sm bg-transparent outline-none text-slate-900 dark:text-zinc-100"
          />
          <span className="px-3 py-2 text-sm font-mono text-slate-500 dark:text-zinc-400 bg-slate-100 dark:bg-zinc-800 border-l border-slate-200 dark:border-zinc-700">
            .{config.format}
          </span>
        </div>
      </div>

      {/* Basic vs Advanced */}
      {config.mode === "basic" ? (
        <div className="space-y-4">
          {config.format === "7z" && (
            <div className="space-y-2">
              <span className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
                Nível Zstandard (.7z)
              </span>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { level: 3, label: "Rápido", sub: "Nível 3" },
                  { level: 7, label: "Equilibrado", sub: "Nível 7 (Padrão)" },
                  { level: 15, label: "Máximo", sub: "Nível 15" },
                ].map((opt) => (
                  <button
                    key={opt.level}
                    type="button"
                    onClick={() => onChange({ ...config, level: opt.level })}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      config.level === opt.level
                        ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                    }`}
                  >
                    <div className="text-sm font-semibold">{opt.label}</div>
                    <div className="text-xs opacity-80">{opt.sub}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.format === "zip"}
              onChange={(e) =>
                onChange({
                  ...config,
                  format: e.target.checked ? "zip" : "7z",
                  level: e.target.checked ? 5 : 7,
                })
              }
              className="accent-emerald-600"
            />
            Compatibilidade Legada (.zip Deflate nível 5)
          </label>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 text-sm">
            <button
              type="button"
              onClick={() =>
                onChange({ ...config, format: "7z", level: Math.min(19, Math.max(3, config.level)) })
              }
              className={`py-2.5 px-3 rounded-xl border font-medium cursor-pointer ${
                config.format === "7z"
                  ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-slate-200 dark:border-zinc-800"
              }`}
            >
              Zstd (.7z)
            </button>
            <button
              type="button"
              onClick={() => onChange({ ...config, format: "zip", level: 5 })}
              className={`py-2.5 px-3 rounded-xl border font-medium cursor-pointer ${
                config.format === "zip"
                  ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-slate-200 dark:border-zinc-800"
              }`}
            >
              Deflate (.zip)
            </button>
          </div>

          {config.format === "7z" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-zinc-300">
                  Nível Zstandard (travado entre 3 e 19)
                </span>
                <span className="font-semibold">Nível {zstdLevel}</span>
              </div>
              <input
                type="range"
                min={3}
                max={19}
                value={zstdLevel}
                onChange={(e) => onChange({ ...config, level: Number(e.target.value) })}
                className="w-full accent-emerald-600"
              />
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>3 (Rápido)</span>
                <span>9</span>
                <span>15</span>
                <span>19 (Máx. permitido)</span>
              </div>
              <div className={`rounded-xl border px-3 py-2 text-xs ${zoneInfo.color}`}>
                {zoneInfo.label}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Compatibility notice for .7z Zstd */}
      {config.format === "7z" && (
        <div className="flex items-start gap-2.5 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-800 dark:text-sky-300">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Para abrir este pacote, o destinatário precisa de 7-Zip-zstd, NanaZip ou PeaZip (o
            7-Zip padrão e o Explorador do Windows não abrem Zstd). Use a opção .zip para máxima
            compatibilidade.
          </span>
        </div>
      )}

      {/* Encryption */}
      <div className="rounded-xl border border-slate-200 dark:border-zinc-800 p-4 space-y-3">
        <label className="flex items-center justify-between cursor-pointer select-none">
          <span className="inline-flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-zinc-200">
            <Lock className="w-4 h-4 text-slate-500" />
            Proteger pacote com senha (AES-256)
          </span>
          <input
            type="checkbox"
            checked={config.encrypt}
            onChange={(e) => onChange({ ...config, encrypt: e.target.checked })}
            className="w-4 h-4 accent-emerald-600"
          />
        </label>

        {config.encrypt && (
          <div className="space-y-3 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="password"
                value={config.password}
                onChange={(e) => onChange({ ...config, password: e.target.value })}
                placeholder="Senha"
                className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none"
              />
              <input
                type="password"
                value={config.passwordConfirm}
                onChange={(e) => onChange({ ...config, passwordConfirm: e.target.value })}
                placeholder="Confirmar senha"
                className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm outline-none"
              />
            </div>

            {passwordMismatch && (
              <p className="text-xs text-red-600 dark:text-red-400">
                Informe a senha e confirme com o mesmo valor.
              </p>
            )}

            {config.format === "7z" ? (
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                O <code>.7z</code> aplica criptografia AES-256 com ocultação completa da árvore de
                diretórios (<code>-mhe=on</code>).
              </p>
            ) : (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  No formato .zip os nomes dos arquivos continuam visíveis, e o Explorador do
                  Windows não abre ZIP com AES-256.
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex justify-between gap-3 pt-1">
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
        >
          Voltar
        </button>
        <button
          type="button"
          disabled={passwordMismatch || nameEmpty}
          onClick={onContinue}
          className="px-6 py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer"
        >
          Escolher Destino Final
        </button>
      </div>
    </div>
  );
}
