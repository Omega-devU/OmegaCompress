import { PUBLIC_EDITION } from "../utils/edition";
import { useEffect, useRef, useState } from "react";
import { Coffee, Cpu, ExternalLink, HardDrive, Mail, MessageSquarePlus, Package, RefreshCw, ShieldCheck, Zap } from "lucide-react";
import { openExternalUrl } from "../api";
import { useI18n } from "../i18n";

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
    case "av1_vaapi":
      return "VA-API (AV1)";
    case "av1_amf":
      return "AMD AMF (AV1)";
    case "hevc_nvenc":
      return "NVIDIA NVENC (H.265 / HEVC)";
    case "hevc_qsv":
      return "Intel Quick Sync (H.265 / HEVC)";
    case "hevc_amf":
      return "AMD AMF (H.265 / HEVC)";
    case "h264_nvenc":
      return "NVIDIA NVENC (H.264 / AVC)";
    case "h264_qsv":
      return "Intel Quick Sync (H.264 / AVC)";
    case "h264_amf":
      return "AMD AMF (H.264 / AVC)";
    case "vp9_qsv":
      return "Intel Quick Sync (VP9)";
    case "vp9_vaapi":
      return "VA-API (VP9)";
    default:
      return enc;
  }
}

export function AboutTab({ gpuEncoders, gpuLoading, onRefreshGpu }: AboutTabProps) {
  const { tr } = useI18n();
  const [feedback, setFeedback] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [refreshSpinTick, setRefreshSpinTick] = useState(0);
  const [refreshSpinning, setRefreshSpinning] = useState(false);
  const refreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  function handleRefreshGpuClick() {
    setRefreshSpinTick((prev) => prev + 1);
    setRefreshSpinning(true);
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = window.setTimeout(() => {
      refreshTimerRef.current = null;
      setRefreshSpinning(false);
    }, 520);
    onRefreshGpu();
  }
  const feedbackTemplate = tr(
    "Feedback sobre o OmegaCompress\n\nO que aconteceu ou o que você sugere?\n\nPassos ou exemplo (opcional):\n",
    "OmegaCompress feedback\n\nWhat happened or what would you suggest?\n\nSteps or example (optional):\n",
  );

  async function copyFeedback() {
    const text = feedback.trim() || feedbackTemplate;
    setFeedback(text);
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus(tr("Texto copiado.", "Text copied."));
    } catch {
      setCopyStatus(tr("Selecione o texto e copie com Ctrl+C.", "Select the text and copy it with Ctrl+C."));
    }
  }
  const av1Encoders = gpuEncoders.filter((e) => e.startsWith("av1_"));
  const hevcEncoders = gpuEncoders.filter((e) => e.startsWith("hevc_"));
  const h264Encoders = gpuEncoders.filter((e) => e.startsWith("h264_"));
  const vp9Encoders = gpuEncoders.filter((e) => e.startsWith("vp9_"));

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      {/* App Summary */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-6 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-2xl font-extrabold text-slate-900 dark:text-zinc-100">
              OmegaCompress
            </h2>
            <p className="text-sm text-slate-600 dark:text-zinc-400">
              {tr(
                "Otimizador de mídias e empacotador inteligente 100% local e offline.",
                "100% local and offline smart media optimizer and file archiver.",
              )}
            </p>
          </div>
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
            {tr("Versão 0.7.0 Desktop", "Version 0.7.0 Desktop")}
          </span>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl bg-emerald-500/8 border border-emerald-500/20 p-3.5 text-sm text-slate-700 dark:text-zinc-300">
          <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
          <span>
            {tr(
              "Todos os arquivos são processados exclusivamente no seu computador. Nenhuma mídia ou documento é enviado para a internet.",
              "All files are processed exclusively on your computer. No media or documents are ever uploaded to the internet.",
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <div className="space-y-0.5">
            <div className="text-sm font-bold text-slate-900 dark:text-zinc-100">
              {tr("Gostou do OmegaCompress?", "Enjoying OmegaCompress?")}
            </div>
            <p className="text-xs text-slate-600 dark:text-zinc-400">
              {tr(
                "Apoio ao desenvolvimento pelo Ko-fi.",
                "Support development through Ko-fi.",
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void openExternalUrl("https://ko-fi.com/omega_dev")}
            className="inline-flex items-center gap-2 rounded-xl border border-amber-500/45 bg-amber-500/15 hover:bg-amber-500/25 px-4 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200 transition cursor-pointer"
          >
            <Coffee className="size-4" aria-hidden="true" />
            {tr("Apoiar no Ko-fi", "Support on Ko-fi")}
            <ExternalLink className="size-3.5 opacity-80" aria-hidden="true" />
          </button>
        </div>
      </section>

      {PUBLIC_EDITION && (
        <p className="rounded-xl border border-emerald-500/20 bg-emerald-500/8 p-4 text-sm">
          {tr("Edição pública · AV1, VP9 e H.264 por GPU quando disponível. Arquivos HEIC, HEIF e vídeo HEVC podem ser copiados ou empacotados como arquivos comuns.",
              "Public edition · GPU AV1, VP9 and H.264 when available. HEIC, HEIF and HEVC video files can be copied or archived as regular files.")}
        </p>
      )}
      {/* Hardware / GPU Detection */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <Zap className="w-5 h-5 text-amber-500" />
            <h3 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
              {tr("Aceleração por Hardware Detectada", "Detected Hardware Acceleration")}
            </h3>
          </div>

          <button
            type="button"
            data-refresh-gpu-btn
            disabled={gpuLoading}
            onClick={handleRefreshGpuClick}
            className="group inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer transition-colors"
          >
            <RefreshCw
              key={gpuLoading ? "loading" : refreshSpinTick}
              className={`w-3.5 h-3.5 ${
                gpuLoading
                  ? "animate-spin"
                  : refreshSpinning
                    ? "refresh-icon-spin text-emerald-600 dark:text-emerald-400"
                    : "transition-transform duration-200 ease-out group-hover:rotate-45 motion-reduce:transition-none motion-reduce:group-hover:rotate-0"
              }`}
              aria-hidden="true"
            />
            {tr("Reverificar Hardware", "Re-scan Hardware")}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/50 p-4 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
              {tr("AV1 por GPU", "GPU AV1")}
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
                {tr("Sem encoder AV1 por GPU (usará CPU)", "No GPU AV1 encoder (will use CPU)")}
              </p>
            )}
          </div>

          {!PUBLIC_EDITION && (
          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/50 p-4 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
              {tr("H.265 / HEVC por GPU", "GPU H.265 / HEVC")}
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
                {tr("Sem encoder H.265 por GPU (usará CPU)", "No GPU H.265 encoder (will use CPU)")}
              </p>
            )}
          </div>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/50 p-4 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
              {tr("H.264 / AVC por GPU", "GPU H.264 / AVC")}
            </div>
            {h264Encoders.length > 0 ? (
              <ul className="space-y-1 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                {h264Encoders.map((enc) => (
                  <li key={enc}>• {formatEncoderLabel(enc)}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-600 dark:text-zinc-400 flex items-center gap-2">
                <Cpu className="w-4 h-4 shrink-0" />
                {tr("Sem encoder H.264 por GPU (usará CPU)", "No GPU H.264 encoder (will use CPU)")}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-950/50 p-4 space-y-2">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
              {tr("VP9 por GPU", "GPU VP9")}
            </div>
            {vp9Encoders.length > 0 ? (
              <ul className="space-y-1 text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                {vp9Encoders.map((enc) => (
                  <li key={enc}>• {formatEncoderLabel(enc)}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-600 dark:text-zinc-400 flex items-center gap-2">
                <Cpu className="w-4 h-4 shrink-0" />
                {tr("Sem encoder VP9 por GPU (usará CPU)", "No GPU VP9 encoder (will use CPU)")}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Bundled Engines */}
      <section className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Package className="w-5 h-5 text-emerald-500" />
          <h3 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
            {tr("Motores Integrados", "Bundled Engines")}
          </h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          {[
            {
              name: tr(
                "Motor de Vídeo e Áudio (FFmpeg + SVT-AV1 / x265 / Opus)",
                "Video & Audio Engine (FFmpeg + SVT-AV1 / x265 / Opus)",
              ),
              desc: tr(
                "Conversão e redução adaptativa para MP4, MKV, WebM, áudio e detecção de GPU.",
                "Adaptive conversion and size reduction for MP4, MKV, WebM, audio, and GPU detection.",
              ),
            },
            {
              name: tr("Motor de Imagens AVIF (libavif)", "AVIF Image Engine (libavif)"),
              desc: tr(
                "Compressão moderna de fotos com suporte a transparência e alta fidelidade.",
                "Modern photo compression with transparency support and high fidelity.",
              ),
            },
            {
              name: tr("Motor de Imagens WebP (libwebp)", "WebP Image Engine (libwebp)"),
              desc: tr(
                "Alternativa rápida e amplamente compatível para imagens na web.",
                "Fast and widely compatible alternative for web images.",
              ),
            },
            {
              name: tr("Empacotador (7-Zip Zstandard)", "Archiver (7-Zip Zstandard)"),
              desc: tr(
                "Criação e extração de pacotes .zst, .tar.zst, .7z (Zstd/LZMA2) e .zip.",
                "Creation and extraction of .zst, .tar.zst, .7z (Zstd/LZMA2), and .zip archives.",
              ),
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

      <section className="space-y-3 rounded-2xl border border-slate-200 bg-paper p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2.5 text-lg font-bold">
            <MessageSquarePlus className="h-5 w-5 text-emerald-500" />
            {tr("Feedback e Sugestões de Melhorias", "Feedback & Improvement Suggestions")}
          </h3>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <Mail className="h-3.5 w-3.5" />
            uomega_dev@proton.me
          </span>
        </div>
        <p className="text-xs text-slate-600 dark:text-zinc-400">
          {tr(
            "Tem alguma sugestão, encontrou um bug ou quer pedir um recurso? Escreva abaixo e envie diretamente para uomega_dev@proton.me.",
            "Have a suggestion, found a bug, or want to request a feature? Write below and send it directly to uomega_dev@proton.me.",
          )}
        </p>
        <textarea rows={5} value={feedback}
          onChange={(event) => {
            setFeedback(event.target.value);
            setCopyStatus("");
          }}
          aria-label={tr("Texto do feedback", "Feedback text")}
          placeholder={tr("Escreva sua sugestão ou copie um modelo.", "Write your suggestion or copy a template.")}
          className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span role="status" className="text-xs text-slate-600 dark:text-zinc-400">{copyStatus}</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const bodyText = feedback.trim() || feedbackTemplate;
                const subject = encodeURIComponent(
                  tr("Sugestão / Feedback - OmegaCompress", "Suggestion / Feedback - OmegaCompress"),
                );
                const body = encodeURIComponent(bodyText);
                void openExternalUrl(`mailto:uomega_dev@proton.me?subject=${subject}&body=${body}`);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white cursor-pointer"
            >
              <Mail className="h-4 w-4" />
              {tr("Enviar e-mail para uomega_dev@proton.me", "Send email to uomega_dev@proton.me")}
            </button>
            <button
              type="button"
              onClick={copyFeedback}
              className="rounded-xl border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 px-3.5 py-2 text-sm font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer"
            >
              {feedback.trim() ? tr("Copiar feedback", "Copy feedback") : tr("Copiar modelo de feedback", "Copy feedback template")}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
