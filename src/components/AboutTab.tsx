import { Cpu, HardDrive, Package, RefreshCw, ShieldCheck, Zap } from "lucide-react";

interface AboutTabProps {
  gpuEncoders: string[];
  gpuLoading: boolean;
  onRefreshGpu: () => void;
}

function formatEncoderLabel(enc: string): string {
  switch (enc) {
    case "av1_nvenc":
      return "NVIDIA NVENC (AV1)";
    case "av1_qsv":
      return "Intel Quick Sync (AV1)";
    case "av1_amf":
      return "AMD AMF (AV1)";
    case "hevc_nvenc":
      return "NVIDIA NVENC (H.265 / HEVC)";
    case "hevc_qsv":
      return "Intel Quick Sync (H.265 / HEVC)";
    case "hevc_amf":
      return "AMD AMF (H.265 / HEVC)";
    default:
      return enc;
  }
}

export function AboutTab({ gpuEncoders, gpuLoading, onRefreshGpu }: AboutTabProps) {
  const av1Encoders = gpuEncoders.filter((e) => e.startsWith("av1_"));
  const hevcEncoders = gpuEncoders.filter((e) => e.startsWith("hevc_"));

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      {/* App Summary */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-2xl font-extrabold text-slate-900 dark:text-zinc-100">
              OmegaCompress
            </h2>
            <p className="text-sm text-slate-600 dark:text-zinc-400">
              Otimizador de mídias e empacotador inteligente 100% local e offline.
            </p>
          </div>
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            Versão 0.1.0 Desktop
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex items-center gap-4 bg-zinc-900 border border-zinc-800 rounded-2xl p-3 shadow-xs">
            <img
              src="/logo-full.png"
              alt="OmegaCompress — Versão com legenda"
              className="w-20 h-20 object-contain shrink-0"
            />
            <div>
              <div className="text-sm font-bold text-white">Logotipo Principal</div>
              <div className="text-xs text-zinc-400">Identidade completa com legenda</div>
            </div>
          </div>

          <div className="flex items-center gap-4 bg-zinc-900 border border-zinc-800 rounded-2xl p-3 shadow-xs">
            <img
              src="/logo-icon.png"
              alt="OmegaCompress — Versão sem legenda"
              className="w-20 h-20 object-contain shrink-0"
            />
            <div>
              <div className="text-sm font-bold text-white">Ícone Oficial</div>
              <div className="text-xs text-zinc-400">Símbolo compacto do aplicativo</div>
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl bg-emerald-500/8 border border-emerald-500/20 p-3.5 text-sm text-slate-700 dark:text-zinc-300">
          <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
          <span>
            Todos os arquivos são processados exclusivamente no seu computador. Nenhuma mídia ou documento é enviado para a internet.
          </span>
        </div>
      </section>

      {/* Hardware / GPU Detection */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <Zap className="w-5 h-5 text-amber-500" />
            <h3 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
              Aceleração por Hardware Detectada
            </h3>
          </div>

          <button
            type="button"
            disabled={gpuLoading}
            onClick={onRefreshGpu}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${gpuLoading ? "animate-spin" : ""}`} />
            Reverificar Hardware
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/50 p-4 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
              AV1 por GPU
            </div>
            {av1Encoders.length > 0 ? (
              <ul className="space-y-1 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                {av1Encoders.map((enc) => (
                  <li key={enc}>• {formatEncoderLabel(enc)}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-600 dark:text-zinc-400 flex items-center gap-2">
                <Cpu className="w-4 h-4 shrink-0" />
                Sem encoder AV1 por GPU (usará CPU)
              </p>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/50 p-4 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
              H.265 / HEVC por GPU
            </div>
            {hevcEncoders.length > 0 ? (
              <ul className="space-y-1 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                {hevcEncoders.map((enc) => (
                  <li key={enc}>• {formatEncoderLabel(enc)}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-600 dark:text-zinc-400 flex items-center gap-2">
                <Cpu className="w-4 h-4 shrink-0" />
                Sem encoder H.265 por GPU (usará CPU)
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Bundled Engines */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Package className="w-5 h-5 text-emerald-500" />
          <h3 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
            Motores Integrados
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          {[
            {
              name: "Motor de Vídeo e Áudio (FFmpeg + SVT-AV1 / x265 / Opus)",
              desc: "Conversão e redução adaptativa para MP4, MKV, WebM, áudio e detecção de GPU.",
            },
            {
              name: "Motor de Imagens AVIF (libavif)",
              desc: "Compressão moderna de fotos com suporte a transparência e alta fidelidade.",
            },
            {
              name: "Motor de Imagens WebP (libwebp)",
              desc: "Alternativa rápida e amplamente compatível para imagens na web.",
            },
            {
              name: "Empacotador (7-Zip Zstandard)",
              desc: "Criação e extração de pacotes .zst, .tar.zst, .7z (Zstd/LZMA2) e .zip.",
            },
          ].map((tool) => (
            <div
              key={tool.name}
              className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/50 p-3.5 space-y-1"
            >
              <div className="font-semibold text-slate-900 dark:text-zinc-100 flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>{tool.name}</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-zinc-400">{tool.desc}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
