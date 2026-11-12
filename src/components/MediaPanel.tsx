import {
  AlertTriangle,
  Cpu,
  Film,
  Image as ImageIcon,
  Music,
  Play,
  Sliders,
  Zap,
} from "lucide-react";
import {
  BatchEstimate,
  InputFileItem,
  MediaConfig,
  QualityTier,
  ScaleClass,
} from "../types";
import { formatBytes } from "../utils/format";
import { EstimationBar } from "./EstimationBar";

interface MediaPanelProps {
  files: InputFileItem[];
  gpuEncoders: string[];
  config: MediaConfig;
  onChange: (next: MediaConfig) => void;
  estimate: BatchEstimate | null;
  estimating: boolean;
  onBack: () => void;
  onStart: () => void;
}

const SCALE_CLASSES: { value: ScaleClass; label: string }[] = [
  { value: "P2160", label: "2160p (4K — 3840 px)" },
  { value: "P1440", label: "1440p (QHD — 2560 px)" },
  { value: "P1080", label: "1080p (Full HD — 1920 px)" },
  { value: "P720", label: "720p (HD — 1280 px)" },
  { value: "P540", label: "540p (960 px)" },
];

const TIER_LABELS: { value: QualityTier; title: string; subtitle: string }[] = [
  { value: "low", title: "Baixa Compressão", subtitle: "Alta Qualidade" },
  { value: "medium", title: "Média Compressão", subtitle: "Recomendado" },
  { value: "high", title: "Alta Compressão", subtitle: "Compacto" },
];

function gpuLabel(encoder: string): string {
  if (encoder.includes("nvenc")) return "NVIDIA NVENC (AV1)";
  if (encoder.includes("qsv")) return "Intel QSV (AV1)";
  if (encoder.includes("amf")) return "AMD AMF (AV1)";
  return encoder;
}

export function MediaPanel({
  files,
  gpuEncoders,
  config,
  onChange,
  estimate,
  estimating,
  onBack,
  onStart,
}: MediaPanelProps) {
  const images = files.filter((f) => f.probe.category === "Image");
  const videos = files.filter((f) => f.probe.category === "Video");
  const audios = files.filter((f) => f.probe.category === "Audio");

  const imgBytes = images.reduce((a, f) => a + f.probe.size_bytes, 0);
  const vidBytes = videos.reduce((a, f) => a + f.probe.size_bytes, 0);
  const audBytes = audios.reduce((a, f) => a + f.probe.size_bytes, 0);

  const hasGpu = gpuEncoders.length > 0;
  const anyCompressEnabled =
    (images.length > 0 && config.image.enabled) ||
    (videos.length > 0 && config.video.enabled) ||
    (audios.length > 0 && config.audio.enabled);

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

  const rfMin = config.video.useLegacyVp9 ? 30 : config.video.preferGpu && hasGpu ? 28 : 28;
  const rfMax = config.video.useLegacyVp9 ? 42 : config.video.preferGpu && hasGpu ? 40 : 48;

  return (
    <div className="w-full max-w-5xl mx-auto space-y-5">
      {/* Header & Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-zinc-100">
            Painel de Otimização Inteligente
          </h2>
          <p className="text-sm text-slate-500 dark:text-zinc-400">
            Categorias ausentes no lote ficam desabilitadas. Metadados são preservados por padrão.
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
            Modo Básico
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
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* IMAGE CARD */}
        <section
          className={`rounded-2xl border p-5 space-y-4 transition-opacity ${
            images.length === 0
              ? "opacity-45 pointer-events-none border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-900/30"
              : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-sm"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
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
          </div>

          {/* Comprimir vs Passthrough */}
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
              <div className="space-y-1.5">
                <span className="font-medium text-slate-700 dark:text-zinc-300">
                  Qualidade ({config.image.useLegacyWebp ? "WebP" : "AVIF"})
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
                      <button
                        key={t.value}
                        type="button"
                        onClick={() =>
                          onChange({ ...config, image: { ...config.image, tier: t.value } })
                        }
                        className={`p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                          config.image.tier === t.value
                            ? "border-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300"
                            : "border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                        }`}
                      >
                        <div className="font-semibold">Q {q}</div>
                        <div className="text-[11px] opacity-80">{t.title.split(" ")[0]}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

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
                Compatibilidade Legada (WebP em vez de AVIF)
              </label>

              {config.mode === "advanced" && (
                <label className="flex items-start gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300 pt-1 border-t border-slate-100 dark:border-zinc-800">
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
                  <span>Excluir metadados EXIF e GPS (mantém perfil ICC)</span>
                </label>
              )}

              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Arquivos já em AVIF, WebP, HEIC, JXL ou GIF/APNG são mantidos intactos.
              </p>
            </div>
          )}
        </section>

        {/* VIDEO CARD */}
        <section
          className={`rounded-2xl border p-5 space-y-4 transition-opacity ${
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
              {/* Hardware vs CPU routing */}
              {!config.video.useLegacyVp9 && hasGpu && (
                <div className="space-y-1.5">
                  <span className="font-medium text-slate-700 dark:text-zinc-300">
                    Aceleração AV1
                  </span>
                  <div className="grid grid-cols-1 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...config,
                          video: {
                            ...config.video,
                            preferGpu: true,
                            selectedGpuEncoder:
                              config.video.selectedGpuEncoder ?? gpuEncoders[0],
                          },
                        })
                      }
                      className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                        config.video.preferGpu
                          ? "border-emerald-500 ring-2 ring-emerald-500/25 bg-emerald-500/10"
                          : "border-emerald-500/50 hover:border-emerald-500"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Zap className="w-4 h-4 text-emerald-500 shrink-0" />
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-zinc-100">
                            GPU ({gpuLabel(config.video.selectedGpuEncoder ?? gpuEncoders[0])})
                          </div>
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
                            Preferível para velocidade
                          </div>
                        </div>
                      </div>
                    </button>

                    {gpuEncoders.length > 1 && config.video.preferGpu && (
                      <select
                        value={config.video.selectedGpuEncoder ?? gpuEncoders[0]}
                        onChange={(e) =>
                          onChange({
                            ...config,
                            video: { ...config.video, selectedGpuEncoder: e.target.value },
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-2.5 py-1.5 text-xs"
                      >
                        {gpuEncoders.map((enc) => (
                          <option key={enc} value={enc}>
                            {gpuLabel(enc)}
                          </option>
                        ))}
                      </select>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...config,
                          video: { ...config.video, preferGpu: false },
                        })
                      }
                      className={`p-2 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-2 ${
                        !config.video.preferGpu
                          ? "border-violet-500 bg-violet-500/10"
                          : "border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                      }`}
                    >
                      <Cpu className="w-4 h-4 text-violet-500 shrink-0" />
                      <div>
                        <div className="font-semibold">CPU (SVT-AV1)</div>
                        <div className="text-[11px] opacity-80">Máxima eficiência</div>
                      </div>
                    </button>
                  </div>
                </div>
              )}

              {/* Basic vs Advanced Quality */}
              {config.mode === "basic" ? (
                <div className="space-y-1.5">
                  <span className="font-medium text-slate-700 dark:text-zinc-300">
                    Perfil ({config.video.useLegacyVp9 ? "VP9" : config.video.preferGpu && hasGpu ? "GPU AV1" : "SVT-AV1"})
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {TIER_LABELS.map((t) => (
                      <button
                        key={t.value}
                        type="button"
                        onClick={() =>
                          onChange({ ...config, video: { ...config.video, tier: t.value } })
                        }
                        className={`p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                          config.video.tier === t.value
                            ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                            : "border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                        }`}
                      >
                        <div className="font-semibold">{t.title.split(" ")[0]}</div>
                        <div className="text-[11px] opacity-80">{t.subtitle}</div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Rate control mode */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...config,
                          video: { ...config.video, rateMode: "crf" },
                        })
                      }
                      className={`py-1.5 px-2 rounded-lg border font-medium cursor-pointer ${
                        config.video.rateMode === "crf"
                          ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                          : "border-slate-200 dark:border-zinc-800"
                      }`}
                    >
                      Qualidade (RF/CRF)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...config,
                          video: { ...config.video, rateMode: "vbr" },
                        })
                      }
                      className={`py-1.5 px-2 rounded-lg border font-medium cursor-pointer ${
                        config.video.rateMode === "vbr"
                          ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                          : "border-slate-200 dark:border-zinc-800"
                      }`}
                    >
                      Taxa Média (VBR)
                    </button>
                  </div>

                  {config.video.rateMode === "crf" ? (
                    <div className="space-y-1">
                      <div className="flex justify-between">
                        <span>
                          {config.video.useLegacyVp9
                            ? "CRF (VP9)"
                            : config.video.preferGpu && hasGpu
                              ? "CQ Ref (GPU)"
                              : "RF (SVT-AV1)"}
                        </span>
                        <span className="font-semibold">
                          {Math.min(rfMax, Math.max(rfMin, config.video.crfValue))}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={rfMin}
                        max={rfMax}
                        value={Math.min(rfMax, Math.max(rfMin, config.video.crfValue))}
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
                        Meta de bitrate de vídeo (kbps)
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

                  {/* Preset locked 5..9 for SVT-AV1 or 2..4 for VP9 */}
                  {!config.video.preferGpu || config.video.useLegacyVp9 || !hasGpu ? (
                    <div className="space-y-1">
                      <div className="flex justify-between">
                        <span>
                          {config.video.useLegacyVp9
                            ? "cpu-used (VP9: 2–4)"
                            : "Preset SVT-AV1 (5–9)"}
                        </span>
                        <span className="font-semibold">
                          {config.video.useLegacyVp9
                            ? Math.min(4, Math.max(2, config.video.preset))
                            : Math.min(9, Math.max(5, config.video.preset))}
                          {!config.video.useLegacyVp9 && config.video.preset === 7
                            ? " · Sweet Spot"
                            : ""}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={config.video.useLegacyVp9 ? 2 : 5}
                        max={config.video.useLegacyVp9 ? 4 : 9}
                        value={
                          config.video.useLegacyVp9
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
                      {!config.video.useLegacyVp9 && (
                        <div className="flex justify-between text-[10px] text-slate-400">
                          <span>5 (Lento)</span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                            7 (Sweet Spot)
                          </span>
                          <span>9 (Rápido)</span>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              )}

              {/* Scale options */}
              <div className="space-y-1.5">
                <span className="font-medium text-slate-700 dark:text-zinc-300">
                  Escala de Resolução (nunca aumenta)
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
                  <option value="max">Fixar resolução máxima para todos</option>
                  <option value="stepdown">Descer 1 degrau de escala (Step-down)</option>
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

              <label className="flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300">
                <input
                  type="checkbox"
                  checked={config.video.useLegacyVp9}
                  onChange={(e) =>
                    onChange({
                      ...config,
                      video: { ...config.video, useLegacyVp9: e.target.checked },
                    })
                  }
                  className="accent-violet-600"
                />
                Compatibilidade Legada (VP9 em CPU)
              </label>

              {config.mode === "advanced" && (
                <div className="space-y-2 pt-1 border-t border-slate-100 dark:border-zinc-800">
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
                    Redução leve de ruído (hqdn3d)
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
                    <span>Excluir metadados (EXIF, GPS e informações de câmera)</span>
                  </label>
                </div>
              )}
            </div>
          )}
        </section>

        {/* AUDIO CARD */}
        <section
          className={`rounded-2xl border p-5 space-y-4 transition-opacity ${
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
              <div className="space-y-1.5">
                <span className="font-medium text-slate-700 dark:text-zinc-300">
                  Bitrate estéreo ({config.audio.useLegacyMp3 ? "MP3" : "Opus"})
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
                      <button
                        key={t.value}
                        type="button"
                        onClick={() =>
                          onChange({ ...config, audio: { ...config.audio, tier: t.value } })
                        }
                        className={`p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                          config.audio.tier === t.value
                            ? "border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : "border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-800/50"
                        }`}
                      >
                        <div className="font-semibold">{kbps}</div>
                        <div className="text-[11px] opacity-80">{t.title.split(" ")[0]}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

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
                Compatibilidade Legada (MP3 em vez de Opus)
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
                <label className="flex items-start gap-2 cursor-pointer select-none text-slate-700 dark:text-zinc-300 pt-1 border-t border-slate-100 dark:border-zinc-800">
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
          )}
        </section>
      </div>

      {/* Live Estimation Bar */}
      <EstimationBar estimate={estimate} loading={estimating} />

      {/* Action Footer */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2.5 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          Voltar
        </button>
        <button
          type="button"
          disabled={!anyCompressEnabled}
          onClick={onStart}
          className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors cursor-pointer"
        >
          <Play className="w-4 h-4" />
          Iniciar Otimização
        </button>
      </div>
    </div>
  );
}
