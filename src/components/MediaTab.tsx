import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Cpu,
  Film,
  HelpCircle,
  Image as ImageIcon,
  Lightbulb,
  Music,
  Sliders,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { matchingGpuEncoders } from "../api";
import {
  BatchEstimate,
  InputFileItem,
  MediaConfig,
  QualityTier,
  ScaleClass,
  VideoCodecFamily,
} from "../types";
import { formatBytes, getBasename } from "../utils/format";
import { EstimationBar } from "./EstimationBar";
import { HoverTooltip } from "./HoverTooltip";

interface MediaTabProps {
  files: InputFileItem[];
  gpuEncoders: string[];
  config: MediaConfig;
  onChange: (next: MediaConfig) => void;
  onToggleFileIncluded: (path: string, included: boolean) => void;
  estimate: BatchEstimate | null;
  estimating: boolean;
}

const SCALE_CLASSES: { value: ScaleClass; label: string }[] = [
  { value: "P2160", label: "2160p (4K)" },
  { value: "P1440", label: "1440p (QHD)" },
  { value: "P1080", label: "1080p (Full HD)" },
  { value: "P720", label: "720p (HD)" },
  { value: "P540", label: "540p" },
];

const TIER_LABELS: { value: QualityTier; title: string; subtitle: string }[] = [
  { value: "low", title: "Baixa Compressão", subtitle: "Alta Qualidade" },
  { value: "medium", title: "Média Compressão", subtitle: "Recomendado" },
  { value: "high", title: "Alta Compressão", subtitle: "Compacto" },
];

function friendlyGpuName(encoder: string): string {
  if (encoder.startsWith("hevc_qsv")) return "Intel Quick Sync H.265";
  if (encoder.startsWith("av1_qsv")) return "Intel Quick Sync AV1";
  if (encoder.startsWith("hevc_nvenc")) return "NVIDIA NVENC H.265";
  if (encoder.startsWith("av1_nvenc")) return "NVIDIA NVENC AV1";
  if (encoder.startsWith("hevc_amf")) return "AMD AMF H.265";
  if (encoder.startsWith("av1_amf")) return "AMD AMF AV1";
  return encoder;
}

export function MediaTab({
  files,
  gpuEncoders,
  config,
  onChange,
  onToggleFileIncluded,
  estimate,
  estimating,
}: MediaTabProps) {
  const [showImages, setShowImages] = useState(false);
  const [showVideos, setShowVideos] = useState(false);
  const [showAudios, setShowAudios] = useState(false);

  const images = files.filter((f) => f.probe.category === "Image");
  const videos = files.filter((f) => f.probe.category === "Video");
  const audios = files.filter((f) => f.probe.category === "Audio");

  const imgBytes = images.reduce((a, f) => a + f.probe.size_bytes, 0);
  const vidBytes = videos.reduce((a, f) => a + f.probe.size_bytes, 0);
  const audBytes = audios.reduce((a, f) => a + f.probe.size_bytes, 0);

  const codecFamily = config.video.codecFamily;
  const matchingGpus = matchingGpuEncoders(gpuEncoders, codecFamily);
  const hevcGpus = matchingGpuEncoders(gpuEncoders, "hevc");
  const hasHevcGpu = hevcGpus.length > 0;
  const gpuAvailableForCodec = matchingGpus.length > 0;
  const anyGpuAvailable = gpuEncoders.length > 0;
  const activeGpuEncoder =
    config.video.selectedGpuEncoder && matchingGpus.includes(config.video.selectedGpuEncoder)
      ? config.video.selectedGpuEncoder
      : matchingGpus[0] ?? null;

  const isUsingGpu = codecFamily !== "vp9" && config.video.preferGpu && gpuAvailableForCodec;

  const scaleKind =
    config.video.scaleMode === "Original"
      ? "original"
      : config.video.scaleMode === "StepDown"
        ? "stepdown"
        : "max";
  const maxScaleClass: ScaleClass =
    typeof config.video.scaleMode === "object" && "MaxClass" in config.video.scaleMode
      ? config.video.scaleMode.MaxClass
      : "P1080";

  const rfMin = codecFamily === "vp9" ? 30 : codecFamily === "hevc" ? 20 : 28;
  const rfMax = codecFamily === "vp9" ? 42 : codecFamily === "hevc" ? 36 : isUsingGpu ? 40 : 48;
  const clampedCrf = Math.min(rfMax, Math.max(rfMin, config.video.crfValue));

  function switchCodecFamily(nextFamily: VideoCodecFamily) {
    const nextGpus = matchingGpuEncoders(gpuEncoders, nextFamily);
    const defaultCrf = nextFamily === "hevc" ? 28 : nextFamily === "vp9" ? 36 : 40;
    onChange({
      ...config,
      video: {
        ...config.video,
        codecFamily: nextFamily,
        preferGpu: nextFamily !== "vp9" && nextGpus.length > 0,
        selectedGpuEncoder: nextGpus[0] ?? null,
        crfValue: defaultCrf,
      },
    });
  }

  return (
    <div className="w-full max-w-6xl mx-auto space-y-5">
      {/* Header & Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-zinc-100">
            Otimização Inteligente de Mídia
          </h2>
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            Ajuste formato, aceleração por GPU e nível de compressão para suas imagens, vídeos e áudios.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-1">
          <button
            type="button"
            onClick={() => onChange({ ...config, mode: "basic" })}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              config.mode === "basic"
                ? "bg-emerald-600 text-white"
                : "text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
            }`}
          >
            Modo Padrão
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...config, mode: "advanced" })}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              config.mode === "advanced"
                ? "bg-emerald-600 text-white"
                : "text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Modo Avançado
          </button>
        </div>
      </div>

      {/* 3 Conditional Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* IMAGE CARD */}
        <section
          className={`rounded-2xl border border-t-4 border-t-sky-500 p-5 space-y-4 transition-opacity ${
            images.length === 0
              ? "opacity-45 pointer-events-none border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-900/30"
              : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
              <ImageIcon className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-zinc-100">Imagem</h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {images.length} {images.length === 1 ? "arquivo" : "arquivos"} ·{" "}
                {formatBytes(imgBytes)}
              </p>
            </div>
          </div>

          {images.length > 0 && (
            <button
              type="button"
              onClick={() => setShowImages((v) => !v)}
              className="w-full flex items-center justify-between px-3 py-1.5 rounded-xl border border-slate-200 dark:border-zinc-800 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800/60 cursor-pointer"
            >
              <span>Ver mídias detectadas ({images.length})</span>
              {showImages ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}

          {showImages && images.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/40 overflow-hidden text-xs">
              <div className="px-2.5 py-2 border-b border-slate-200 dark:border-zinc-800 text-[11px] text-slate-600 dark:text-zinc-400">
                Desmarque uma mídia abaixo se quiser mantê-la no tamanho/formato original (sem compressão):
              </div>
              <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800 px-2.5 py-1">
                {images.map((item) => (
                  <label
                    key={item.path}
                    className="py-1.5 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={item.included}
                        onChange={(e) => onToggleFileIncluded(item.path, e.target.checked)}
                        className="accent-sky-600 shrink-0"
                      />
                      <span
                        className={`truncate ${
                          item.included ? "" : "text-slate-400 dark:text-zinc-500"
                        }`}
                        title={item.path}
                      >
                        {getBasename(item.path)}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                          item.included
                            ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                            : "bg-slate-200/80 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400"
                        }`}
                      >
                        {item.included ? "Comprimir" : "Manter original"}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                        {formatBytes(item.probe.size_bytes)}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 p-1 text-xs">
            <button
              type="button"
              onClick={() =>
                onChange({ ...config, image: { ...config.image, enabled: true } })
              }
              className={`py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                config.image.enabled
                  ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              Comprimir
            </button>
            <button
              type="button"
              onClick={() =>
                onChange({ ...config, image: { ...config.image, enabled: false } })
              }
              className={`py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                !config.image.enabled
                  ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              Manter Original
            </button>
          </div>

          {config.image.enabled && images.length > 0 && (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-sky-500 pl-2">
                  Qualidade ({config.image.useLegacyWebp ? "WebP" : "AVIF"})
                  <HoverTooltip content="AVIF comprime até ~40–50% mais que JPEG mantendo ótima nitidez (~5–25 MB/s). WebP comprime mais rápido (~25–70 MB/s) para compatibilidade legada.">
                    <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                  </HoverTooltip>
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {TIER_LABELS.map((t) => {
                    const q = config.image.useLegacyWebp
                      ? t.value === "low"
                        ? 85
                        : t.value === "medium"
                          ? 75
                          : 60
                      : t.value === "low"
                        ? 80
                        : t.value === "medium"
                          ? 68
                          : 52;
                    return (
                      <HoverTooltip
                        key={t.value}
                        className="w-full"
                        content={`${t.title} (${t.subtitle}): fator Q ${q} em ${
                          config.image.useLegacyWebp ? "WebP (~25–70 MB/s)" : "AVIF (~5–25 MB/s)"
                        }.`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onChange({ ...config, image: { ...config.image, tier: t.value } })
                          }
                          className={`w-full p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                            config.image.tier === t.value
                              ? "border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                              : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                          }`}
                        >
                          <div className="font-semibold">Q {q}</div>
                          <div className="text-[11px] opacity-80">{t.title.split(" ")[0]}</div>
                        </button>
                      </HoverTooltip>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-sky-500 pl-2">
                  Opções Adicionais
                </span>
                <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={config.image.useLegacyWebp}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        image: { ...config.image, useLegacyWebp: e.target.checked },
                      })
                    }
                    className="accent-sky-600"
                  />
                  <span>Compatibilidade com dispositivos antigos (WebP)</span>
                  <HoverTooltip content="Gera imagens WebP (~25–70 MB/s), suportadas em navegadores e aparelhos mais antigos, em vez de AVIF.">
                    <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help shrink-0" />
                  </HoverTooltip>
                </label>

                {config.mode === "advanced" && (
                  <label className="flex items-start gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300 pt-2 border-t border-slate-200/80 dark:border-zinc-800">
                    <input
                      type="checkbox"
                      checked={config.image.stripMetadata}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          image: { ...config.image, stripMetadata: e.target.checked },
                        })
                      }
                      className="mt-0.5 accent-amber-600"
                    />
                    <span>Excluir metadados EXIF e GPS</span>
                  </label>
                )}
              </div>

              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Arquivos já em AVIF, WebP, HEIC, JXL ou animados são mantidos intactos.
              </p>
            </div>
          )}
        </section>

        {/* VIDEO CARD */}
        <section
          className={`rounded-2xl border border-t-4 border-t-violet-500 p-5 space-y-4 transition-opacity ${
            videos.length === 0
              ? "opacity-45 pointer-events-none border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-900/30"
              : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400">
              <Film className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-zinc-100">Vídeo</h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {videos.length} {videos.length === 1 ? "arquivo" : "arquivos"} ·{" "}
                {formatBytes(vidBytes)}
              </p>
            </div>
          </div>

          {videos.length > 0 && (
            <button
              type="button"
              onClick={() => setShowVideos((v) => !v)}
              className="w-full flex items-center justify-between px-3 py-1.5 rounded-xl border border-slate-200 dark:border-zinc-800 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800/60 cursor-pointer"
            >
              <span>Ver mídias detectadas ({videos.length})</span>
              {showVideos ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}

          {showVideos && videos.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/40 overflow-hidden text-xs">
              <div className="px-2.5 py-2 border-b border-slate-200 dark:border-zinc-800 text-[11px] text-slate-600 dark:text-zinc-400">
                Desmarque uma mídia abaixo se quiser mantê-la no tamanho/formato original (sem compressão):
              </div>
              <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800 px-2.5 py-1">
                {videos.map((item) => (
                  <label
                    key={item.path}
                    className="py-1.5 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={item.included}
                        onChange={(e) => onToggleFileIncluded(item.path, e.target.checked)}
                        className="accent-violet-600 shrink-0"
                      />
                      <span
                        className={`truncate ${
                          item.included ? "" : "text-slate-400 dark:text-zinc-500"
                        }`}
                        title={item.path}
                      >
                        {getBasename(item.path)}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                          item.included
                            ? "bg-violet-500/10 text-violet-700 dark:text-violet-300"
                            : "bg-slate-200/80 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400"
                        }`}
                      >
                        {item.included ? "Comprimir" : "Manter original"}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                        {formatBytes(item.probe.size_bytes)}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 p-1 text-xs">
            <button
              type="button"
              onClick={() =>
                onChange({ ...config, video: { ...config.video, enabled: true } })
              }
              className={`py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                config.video.enabled
                  ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              Comprimir
            </button>
            <button
              type="button"
              onClick={() =>
                onChange({ ...config, video: { ...config.video, enabled: false } })
              }
              className={`py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                !config.video.enabled
                  ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              Manter Original
            </button>
          </div>

          {config.video.enabled && videos.length > 0 && (
            <div className="space-y-3 text-xs">
              {/* Video Codec Selector */}
              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                  Formato de Vídeo
                </span>
                <div className="grid grid-cols-1 gap-1.5">
                  {[
                    { id: "av1" as const, label: "AV1 (Alta eficiência)" },
                    { id: "hevc" as const, label: "H.265 / HEVC (Compatível com GPU)" },
                    { id: "vp9" as const, label: "VP9 (Dispositivos antigos)" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => switchCodecFamily(opt.id)}
                      className={`px-3 py-2 rounded-xl border text-left font-medium transition-colors cursor-pointer ${
                        codecFamily === opt.id
                          ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                          : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Explicit Hardware (GPU) vs Processor (CPU) Toggle */}
              {codecFamily !== "vp9" && (
                <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                    Processamento
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <HoverTooltip
                      className="w-full"
                      content="Usa aceleração dedicada da placa de vídeo (~15 a 45 MB/s típicos). Muito mais rápida para processar lotes grandes."
                    >
                      <button
                        type="button"
                        disabled={!anyGpuAvailable}
                        onClick={() => {
                          if (gpuAvailableForCodec) {
                            onChange({
                              ...config,
                              video: {
                                ...config.video,
                                preferGpu: true,
                                selectedGpuEncoder: activeGpuEncoder,
                              },
                            });
                          } else if (codecFamily === "av1" && hasHevcGpu) {
                            onChange({
                              ...config,
                              video: {
                                ...config.video,
                                codecFamily: "hevc",
                                preferGpu: true,
                                selectedGpuEncoder: hevcGpus[0],
                                crfValue: 28,
                              },
                            });
                          }
                        }}
                        className={`w-full p-2 rounded-xl border-2 text-left transition-all ${
                          !anyGpuAvailable
                            ? "opacity-45 cursor-not-allowed border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
                            : isUsingGpu
                              ? "border-violet-500 ring-2 ring-violet-500/20 bg-violet-500/10 cursor-pointer"
                              : "border-violet-500/40 bg-white dark:bg-zinc-900 hover:border-violet-500 cursor-pointer"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-zinc-100">
                          <Zap className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                          GPU
                        </div>
                        <div className="text-[11px] text-violet-600 dark:text-violet-300 font-medium">
                          Mais rápida
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
                          {activeGpuEncoder
                            ? friendlyGpuName(activeGpuEncoder)
                            : hasHevcGpu
                              ? `H.265 · ${friendlyGpuName(hevcGpus[0])}`
                              : "Indisponível"}
                        </div>
                      </button>
                    </HoverTooltip>

                    <HoverTooltip
                      className="w-full"
                      content="Usa o processador para máxima eficiência por bit (~1 a 8 MB/s típicos). Arquivos ficam um pouco menores, porém leva bem mais tempo."
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onChange({
                            ...config,
                            video: { ...config.video, preferGpu: false },
                          })
                        }
                        className={`w-full p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                          !isUsingGpu
                            ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                            : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
                          <Cpu className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                          CPU
                        </div>
                        <div className="text-[11px] opacity-85 leading-snug">
                          Bem mais lenta, mas um pouco mais eficiente
                        </div>
                      </button>
                    </HoverTooltip>
                  </div>

                  {matchingGpus.length > 1 && isUsingGpu && (
                    <select
                      value={activeGpuEncoder ?? matchingGpus[0]}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          video: { ...config.video, selectedGpuEncoder: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-2.5 py-1.5 text-xs"
                    >
                      {matchingGpus.map((enc) => (
                        <option key={enc} value={enc}>
                          {friendlyGpuName(enc)}
                        </option>
                      ))}
                    </select>
                  )}

                  {codecFamily === "av1" && !gpuAvailableForCodec && hasHevcGpu && (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-300">
                      <Lightbulb className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        Sua placa de vídeo suporta aceleração por hardware em H.265. Selecione
                        H.265 acima para testar a GPU.
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Standard vs Advanced Quality */}
              {config.mode === "basic" ? (
                <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                  <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                    Nível de Compressão
                    <HoverTooltip
                      content={
                        isUsingGpu
                          ? "Velocidade típica em GPU: ~15 a 45 MB/s. Baixa preserva mais detalhes; Alta prioriza menor tamanho."
                          : "Velocidade típica em CPU: ~1 a 8 MB/s. Baixa preserva mais detalhes; Alta prioriza menor tamanho."
                      }
                    >
                      <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                    </HoverTooltip>
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {TIER_LABELS.map((t) => (
                      <HoverTooltip
                        key={t.value}
                        className="w-full"
                        content={`${t.title} (${t.subtitle}): ${
                          isUsingGpu ? "~15–45 MB/s na GPU" : "~1–8 MB/s na CPU"
                        }.`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onChange({ ...config, video: { ...config.video, tier: t.value } })
                          }
                          className={`w-full p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                            config.video.tier === t.value
                              ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                              : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                          }`}
                        >
                          <div className="font-semibold">{t.title.split(" ")[0]}</div>
                          <div className="text-[11px] opacity-80">{t.subtitle}</div>
                        </button>
                      </HoverTooltip>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-3">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                    Qualidade e Velocidade
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onChange({ ...config, video: { ...config.video, rateMode: "crf" } })
                      }
                      className={`py-1.5 px-2 rounded-lg border font-medium cursor-pointer ${
                        config.video.rateMode === "crf"
                          ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                          : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
                      }`}
                    >
                      Qualidade Constante
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChange({ ...config, video: { ...config.video, rateMode: "vbr" } })
                      }
                      className={`py-1.5 px-2 rounded-lg border font-medium cursor-pointer ${
                        config.video.rateMode === "vbr"
                          ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                          : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900"
                      }`}
                    >
                      Taxa Média (VBR)
                    </button>
                  </div>

                  {config.video.rateMode === "crf" ? (
                    <div className="space-y-1">
                      <div className="flex justify-between">
                        <span>Fator de Qualidade</span>
                        <span className="font-semibold">{clampedCrf}</span>
                      </div>
                      <input
                        type="range"
                        min={rfMin}
                        max={rfMax}
                        value={clampedCrf}
                        onChange={(e) =>
                          onChange({
                            ...config,
                            video: { ...config.video, crfValue: Number(e.target.value) },
                          })
                        }
                        className="w-full accent-violet-600"
                      />
                      <div className="flex justify-between text-[10px] text-slate-400">
                        <span>{rfMin} (Maior qualidade)</span>
                        <span>{rfMax} (Menor tamanho)</span>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <label className="block font-medium text-slate-700 dark:text-zinc-300">
                        Taxa alvo de vídeo (kbps)
                      </label>
                      <input
                        type="number"
                        min={150}
                        max={50000}
                        step={50}
                        value={config.video.vbrKbps}
                        onChange={(e) =>
                          onChange({
                            ...config,
                            video: {
                              ...config.video,
                              vbrKbps: Math.max(150, Number(e.target.value) || 150),
                            },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-2.5 py-1.5"
                      />
                    </div>
                  )}

                  <div className="space-y-1 pt-1">
                    <div className="flex justify-between items-center">
                      <span className="inline-flex items-center gap-1.5">
                        Velocidade de Codificação
                        <HoverTooltip
                          content={
                            isUsingGpu
                              ? "Controla o preset da GPU (slow/p7 até fast/p3; ~15 a 60 MB/s). Mais lento melhora um pouco o tamanho do arquivo."
                              : "Controla o preset da CPU (5 = mais lento ~1–2 MB/s e menor arquivo; 7 = equilibrado ~3–6 MB/s; 9 = mais rápido ~8–14 MB/s)."
                          }
                        >
                          <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                        </HoverTooltip>
                      </span>
                      <span className="font-semibold">
                        {codecFamily === "vp9"
                          ? Math.min(4, Math.max(2, config.video.preset))
                          : Math.min(9, Math.max(5, config.video.preset))}
                        {codecFamily !== "vp9" && config.video.preset === 7
                          ? " · Equilibrado"
                          : ""}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={codecFamily === "vp9" ? 2 : 5}
                      max={codecFamily === "vp9" ? 4 : 9}
                      value={
                        codecFamily === "vp9"
                          ? Math.min(4, Math.max(2, config.video.preset))
                          : Math.min(9, Math.max(5, config.video.preset))
                      }
                      onChange={(e) =>
                        onChange({
                          ...config,
                          video: { ...config.video, preset: Number(e.target.value) },
                        })
                      }
                      className="w-full accent-violet-600"
                    />
                    {codecFamily !== "vp9" && (
                      <div className="flex justify-between text-[10px] text-slate-400">
                        <span>Mais lento / Maior compressão</span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          Equilibrado
                        </span>
                        <span>Mais rápido</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Scale options */}
              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                  Escala de Resolução
                </span>
                <select
                  value={scaleKind}
                  onChange={(e) => {
                    const v = e.target.value;
                    onChange({
                      ...config,
                      video: {
                        ...config.video,
                        scaleMode:
                          v === "original"
                            ? "Original"
                            : v === "stepdown"
                              ? "StepDown"
                              : { MaxClass: maxScaleClass },
                      },
                    });
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-2.5 py-1.5"
                >
                  <option value="original">Manter resolução original (Padrão)</option>
                  <option value="max">Fixar resolução máxima</option>
                  <option value="stepdown">Reduzir 1 degrau automaticamente</option>
                </select>

                {scaleKind === "max" && (
                  <select
                    value={maxScaleClass}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        video: {
                          ...config.video,
                          scaleMode: { MaxClass: e.target.value as ScaleClass },
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-2.5 py-1.5"
                  >
                    {SCALE_CLASSES.map((sc) => (
                      <option key={sc.value} value={sc.value}>
                        {sc.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {config.mode === "advanced" && (
                <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-violet-500 pl-2">
                    Opções Avançadas
                  </span>
                  <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300">
                    <input
                      type="checkbox"
                      checked={config.video.denoise}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          video: { ...config.video, denoise: e.target.checked },
                        })
                      }
                      className="accent-violet-600"
                    />
                    <span>Redução leve de ruído</span>
                    <HoverTooltip content="Usa o filtro espacial/temporal hqdn3d do FFmpeg. Suaviza granulação sutil da imagem, podendo diminuir um pouco o tamanho final do vídeo (5%–15%) sem prejudicar a qualidade visual. (Roda na CPU antes da codificação.)">
                      <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help shrink-0" />
                    </HoverTooltip>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300">
                    <input
                      type="checkbox"
                      checked={config.video.stripMetadata}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          video: { ...config.video, stripMetadata: e.target.checked },
                        })
                      }
                      className="mt-0.5 accent-amber-600"
                    />
                    <span>Excluir metadados (EXIF, GPS e câmera)</span>
                  </label>
                </div>
              )}
            </div>
          )}
        </section>

        {/* AUDIO CARD */}
        <section
          className={`rounded-2xl border border-t-4 border-t-amber-500 p-5 space-y-4 transition-opacity ${
            audios.length === 0
              ? "opacity-45 pointer-events-none border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-900/30"
              : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm"
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
              <Music className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 dark:text-zinc-100">Áudio</h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {audios.length} {audios.length === 1 ? "arquivo" : "arquivos"} ·{" "}
                {formatBytes(audBytes)}
              </p>
            </div>
          </div>

          {audios.length > 0 && (
            <button
              type="button"
              onClick={() => setShowAudios((v) => !v)}
              className="w-full flex items-center justify-between px-3 py-1.5 rounded-xl border border-slate-200 dark:border-zinc-800 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800/60 cursor-pointer"
            >
              <span>Ver mídias detectadas ({audios.length})</span>
              {showAudios ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}

          {showAudios && audios.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/40 overflow-hidden text-xs">
              <div className="px-2.5 py-2 border-b border-slate-200 dark:border-zinc-800 text-[11px] text-slate-600 dark:text-zinc-400">
                Desmarque uma mídia abaixo se quiser mantê-la no tamanho/formato original (sem compressão):
              </div>
              <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800 px-2.5 py-1">
                {audios.map((item) => (
                  <label
                    key={item.path}
                    className="py-1.5 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={item.included}
                        onChange={(e) => onToggleFileIncluded(item.path, e.target.checked)}
                        className="accent-amber-600 shrink-0"
                      />
                      <span
                        className={`truncate ${
                          item.included ? "" : "text-slate-400 dark:text-zinc-500"
                        }`}
                        title={item.path}
                      >
                        {getBasename(item.path)}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                          item.included
                            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : "bg-slate-200/80 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400"
                        }`}
                      >
                        {item.included ? "Comprimir" : "Manter original"}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                        {formatBytes(item.probe.size_bytes)}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 p-1 text-xs">
            <button
              type="button"
              onClick={() =>
                onChange({ ...config, audio: { ...config.audio, enabled: true } })
              }
              className={`py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                config.audio.enabled
                  ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              Comprimir
            </button>
            <button
              type="button"
              onClick={() =>
                onChange({ ...config, audio: { ...config.audio, enabled: false } })
              }
              className={`py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                !config.audio.enabled
                  ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-zinc-400"
              }`}
            >
              Manter Original
            </button>
          </div>

          {config.audio.enabled && audios.length > 0 && (
            <div className="space-y-3 text-xs">
              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-amber-500 pl-2">
                  Qualidade ({config.audio.useLegacyMp3 ? "MP3" : "Opus"})
                  <HoverTooltip content="Opus entrega excelente qualidade mesmo em bitrates baixos (~20–45 MB/s). MP3 (~15–35 MB/s) é indicado apenas para aparelhos muito antigos.">
                    <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help" />
                  </HoverTooltip>
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {TIER_LABELS.map((t) => {
                    const kbps = config.audio.useLegacyMp3
                      ? t.value === "low"
                        ? "192k"
                        : t.value === "medium"
                          ? "128k"
                          : "96k"
                      : t.value === "low"
                        ? "128k"
                        : t.value === "medium"
                          ? "96k"
                          : "64k";
                    return (
                      <HoverTooltip
                        key={t.value}
                        className="w-full"
                        content={`${t.title} (${t.subtitle}): ${kbps} em ${
                          config.audio.useLegacyMp3
                            ? "MP3 (~15–35 MB/s)"
                            : "Opus (~20–45 MB/s)"
                        }.`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onChange({ ...config, audio: { ...config.audio, tier: t.value } })
                          }
                          className={`w-full p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                            config.audio.tier === t.value
                              ? "border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                              : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                          }`}
                        >
                          <div className="font-semibold">{kbps}</div>
                          <div className="text-[11px] opacity-80">{t.title.split(" ")[0]}</div>
                        </button>
                      </HoverTooltip>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl bg-slate-50/90 dark:bg-zinc-950/45 border border-slate-200/80 dark:border-zinc-800/80 p-3 space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-zinc-200 border-l-2 border-amber-500 pl-2">
                  Opções Adicionais
                </span>
                <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={config.audio.useLegacyMp3}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        audio: { ...config.audio, useLegacyMp3: e.target.checked },
                      })
                    }
                    className="accent-amber-600"
                  />
                  <span>Compatibilidade com dispositivos antigos (MP3)</span>
                  <HoverTooltip content="Usa MP3 em vez de Opus para rádios automotivos ou reprodutores antigos (~15–35 MB/s).">
                    <HelpCircle className="w-3.5 h-3.5 text-slate-400 cursor-help shrink-0" />
                  </HoverTooltip>
                </label>

                {config.audio.useLegacyMp3 && config.audio.tier === "high" && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      O formato MP3 apresenta perda perceptível de agudos em taxas reduzidas.
                    </span>
                  </div>
                )}

                {config.mode === "advanced" && (
                  <label className="flex items-start gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300 pt-2 border-t border-slate-200/80 dark:border-zinc-800">
                    <input
                      type="checkbox"
                      checked={config.audio.stripMetadata}
                      onChange={(e) =>
                        onChange({
                          ...config,
                          audio: { ...config.audio, stripMetadata: e.target.checked },
                        })
                      }
                      className="mt-0.5 accent-amber-600"
                    />
                    <span>Excluir metadados (tags ID3/Vorbis)</span>
                  </label>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Large Typography Live Estimation Bar */}
      <EstimationBar estimate={estimate} loading={estimating} />
    </div>
  );
}
