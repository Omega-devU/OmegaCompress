import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FlaskConical,
  FolderInput,
  FolderOpen,
  Loader2,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import {
  appendFrontendErrorLog,
  appendProgressiveZip,
  beginProgressiveZip,
  cancelFileProbe,
  cancelMediaBatch,
  cancelSampleEstimate,
  cleanupMediaTemps,
  collectInputFiles,
  detectGpu,
  estimateBatch,
  finalizeBatchOutput,
  finishProgressiveZip,
  forceCloseMainWindow,
  getDefaultBrowseDir,
  getProgressiveZip,
  getSystemThreads,
  matchingGpuEncoders,
  onArchiveProgress,
  onMainAddPaths,
  onMediaProgress,
  onSampleEstimateProgress,
  openArchiveViewerWindow,
  openFolderInExplorer,
  optimizeMediaBatch,
  permanentlyDeleteRecoverableOriginals,
  prepareMediaEstimate,
  previewArchiveName,
  probeFile,
  resolveEffectivePackFormat,
  resumeProgressiveZip,
  revealWindow,
  sampleArchiveEstimate,
  sampleEstimateBatch,
  sampleEstimateSingle,
  snapshotBatchSources,
  takeStartupCliPaths,
  verifyOutputMetadata,
  type ArchiveGroupFinalizeSpec,
  type PendingProgressiveZip,
  type SkippedInput,
} from "./api";
import { useI18n } from "./i18n";
import {
  AppTab,
  ArchiveFormat,
  ArchivePackConfig,
  BatchEstimate,
  Category,
  ConfigMode,
  DestinationKind,
  DestinationMode,
  FinalizeResult,
  InputFileItem,
  MediaConfig,
  OptimizedItemResult,
  OutputAdvancedConfig,
  PermanentDeleteRequestItem,
  ThemeMode,
} from "./types";

import { AboutTab } from "./components/AboutTab";
import { EntryTab } from "./components/EntryTab";
import { HoverTooltip } from "./components/HoverTooltip";
import { HEADER_ACTION_HOVER_DELAY_MS, HeaderActionIcon } from "./components/HeaderActionIcon";
import { LossyWarningModal } from "./components/LossyWarningModal";
import { MediaTab } from "./components/MediaTab";
import { Modal } from "./components/Modal";
import { ModeSwitch } from "./components/ModeSwitch";
import { OutputTab } from "./components/OutputTab";
import { SettingsTab, type UiScaleMode } from "./components/SettingsTab";
import { StatusTab } from "./components/StatusTab";
import { TAB_ICON_HOVER_DELAY_MS, TabNavIcon } from "./components/TabNavIcon";

import {
  defaultEntryTabViewState,
  defaultMediaTabViewState,
  defaultStatusTabViewState,
  EntryTabViewState,
  MediaTabViewState,
  StatusTabViewState,
} from "./utils/entryGroups";
import {
  computeEtaSeconds,
  computeWeightedProgress,
  createEtaTracker,
  estimateMediaItemWeight,
  EtaTracker,
  recordProgressSample,
  type ImageWeightContext,
  type VideoWeightContext,
} from "./utils/eta";
import {
  classifyByExtension,
  formatBytes,
  formatPercentSaved,
  getBasename,
  getExtension,
  getParentDir,
  hasNoEstimatedSavings,
  isArchivePath,
  joinPath,
} from "./utils/format";
import {
  batchRepresentativeVideoLongSide,
  defaultCrf,
  defaultPackLevel,
  effectiveVideoLongSide,
  estimateFinalOutputRange,
  isAnimatedImageItem,
  isImageConvertibleForConfig,
  mediaAction,
  primaryVideoStream,
  probeMediaDimensions,
  probeVideoFps,
  type SampledArchiveRatioEntry,
} from "./utils/media";
import { resetModalScrollMemory } from "./utils/modalScrollMemory";
import { buildCustomPackConfig, defaultOutputAdvancedConfig, summarizeOutputPlan } from "./utils/output";
import { detectProgramFolders } from "./utils/programFolder";
import { installScrollbarDoubleClickJump } from "./utils/scrollbarJump";
import { readStartupSettings, writeStartupSettings } from "./utils/startupSettings";
import { useSlidingIndicator } from "./utils/useSlidingIndicator";

const LOSSY_WARNING_STORAGE_KEY = "omegacompress_hide_lossy_warning";
const THEME_STORAGE_KEY = "omegacompress_theme";
const DEFAULT_DIR_STORAGE_KEY = "omegacompress_default_output_dir";
const NO_GPU_ENCODERS: string[] = [];
const GPU_TIP_STORAGE_KEY = "omegacompress_hide_hevc_gpu_tip";
const APP_TAB_ORDER: readonly AppTab[] = ["entry", "media", "output", "status", "settings", "about"];
const GIF_TIP_STORAGE_KEY = "omegacompress_hide_gif_avif_tip";
const IMAGE_DENOISE_TIP_STORAGE_KEY = "omegacompress_hide_image_denoise_tip";
const START_ADVANCED_STORAGE_KEY = "omegacompress_start_advanced";
const MEDIA_SECTIONS = ["image", "video", "audio"] as const;
type MediaSection = (typeof MEDIA_SECTIONS)[number];
type MediaEstimateInputs = ReturnType<typeof prepareMediaEstimate>["inputs"];

function matchesEstimateInput(
  path: string,
  previous: MediaEstimateInputs | null,
  next: MediaEstimateInputs | null,
) {
  const before = previous?.get(path);
  const after = next?.get(path);
  return before != null && after != null &&
    before.item.probe === after.item.probe && before.action === after.action &&
    before.settingsKey === after.settingsKey;
}

function summarizeMediaEstimate(items: BatchEstimate["items"]): BatchEstimate {
  let original = 0;
  let min = 0;
  let max = 0;
  let hasSample = false;
  let needsSample = false;
  for (const item of items) {
    original += item.original_bytes;
    min += item.min_bytes;
    max += item.max_bytes;
    hasSample ||= Boolean(item.is_sampled);
    needsSample ||= !item.is_sampled && !item.passthrough && !item.is_exact_vbr;
  }
  return {
    items,
    total_original_bytes: original,
    total_min_bytes: min,
    total_max_bytes: max,
    is_sampled: hasSample && !needsSample,
  };
}

function parseCommandError(err: unknown): { code: string | null; message: string } {
  if (typeof err === "object" && err !== null && "message" in err) {
    const obj = err as { code?: unknown; message?: unknown };
    return {
      code: typeof obj.code === "string" ? obj.code : null,
      message: typeof obj.message === "string" ? obj.message : JSON.stringify(err),
    };
  }
  return { code: null, message: String(err) };
}

function isTempDirectoryPath(path: string): boolean {
  return /(^|[\\/])(appdata[\\/]local[\\/]temp|temp[\\/]omega[^\\/]*|tmp|var[\\/]tmp)([\\/]|$)/i.test(
    path.trim(),
  );
}

function emptyMetadataOverrides() {
  return {
    title: "",
    artist: "",
    album: "",
    date: "",
    comment: "",
  };
}

function predictSingleFileInnerExt(file: InputFileItem, cfg: MediaConfig): string {
  const origExt = getExtension(file.path).toLowerCase();
  if (mediaAction(file, cfg) !== "convert") return origExt;

  const ov = cfg.fileOverrides?.[file.path];
  if (file.probe.category === "Image") {
    const img = { ...cfg.image, ...(ov?.image ?? {}) };
    if (!img.enabled) return origExt;
    const codec = img.codec ?? (img.useLegacyWebp ? "webp" : "avif");
    if (isImageConvertibleForConfig(file, img)) {
      return codec === "jpeg" ? "jpg" : codec;
    }
    return origExt;
  }

  if (file.probe.category === "Audio") {
    const aud = { ...cfg.audio, ...(ov?.audio ?? {}) };
    if (!aud.enabled) return origExt;
    return aud.codec ?? (aud.useLegacyMp3 ? "mp3" : "opus");
  }

  const vid = { ...cfg.video, ...(ov?.video ?? {}) };
  if (!vid.enabled) return origExt;
  const rawContainer = cfg.mode === "advanced" ? (vid.outputContainer ?? "auto") : "auto";
  const resolvedContainer =
    rawContainer === "webm" && (vid.codecFamily === "hevc" || vid.codecFamily === "h264")
      ? "mkv"
      : rawContainer;
  if (resolvedContainer !== "auto") return resolvedContainer;

  const hasBitmapOrAttachment = file.probe.streams.some((s) => {
    const t = s.codec_type.toLowerCase();
    if (t === "attachment") return true;
    if (t === "subtitle" && s.codec_name) {
      return [
        "hdmv_pgs_subtitle",
        "pgssub",
        "dvd_subtitle",
        "dvdsub",
        "dvb_subtitle",
        "dvbsub",
        "xsub",
      ].includes(s.codec_name.toLowerCase());
    }
    return false;
  });
  if (!hasBitmapOrAttachment && (origExt === "mp4" || origExt === "mov" || origExt === "m4v")) {
    return vid.codecFamily === "vp9" ? "webm" : "mp4";
  }
  return "mkv";
}

function defaultMediaConfig(gpuEncoders: string[]): MediaConfig {
  const av1Gpus = matchingGpuEncoders(gpuEncoders, "av1");
  const hevcGpus = matchingGpuEncoders(gpuEncoders, "hevc");
  const useAv1Gpu = av1Gpus.length > 0;
  const useHevcGpu = !useAv1Gpu && hevcGpus.length > 0;
  const initialCodec = useHevcGpu ? "hevc" : "av1";
  const initialUsingGpu = useAv1Gpu || useHevcGpu;

  return {
    mode: "basic",
    allowLarger: false,
    originalAction: "copy",
    video: {
      enabled: true,
      codecFamily: initialCodec,
      tier: "medium",
      scaleMode: "Original",
      preferGpu: initialUsingGpu,
      selectedGpuEncoder: useAv1Gpu ? av1Gpus[0] : useHevcGpu ? hevcGpus[0] : null,
      rateMode: "crf",
      multipass: true,
      crfValue: defaultCrf(initialCodec, initialUsingGpu),
      vbrKbps: 2000,
      adaptiveEffort: 50,
      preset: !initialUsingGpu && initialCodec === "av1" ? 6 : 7,
      maxFps: null,
      denoise: false,
      stripMetadata: false,
      metadataOverrides: emptyMetadataOverrides(),
      outputContainer: "auto",
      audioCodec: "auto",
    },
    audio: {
      enabled: true,
      codec: "opus",
      tier: "medium",
      bitrateKbps: 96,
      useLegacyMp3: false,
      stripMetadata: false,
      metadataOverrides: emptyMetadataOverrides(),
    },
    image: {
      enabled: true,
      codec: "avif",
      tier: "medium",
      scaleMode: "Original",
      quality: 78,
      speed: 6,
      denoise: "off",
      avifLossless: false,
      keepOptimizedFormats: true,
      useLegacyWebp: false,
      stripMetadata: false,
      metadataOverrides: emptyMetadataOverrides(),
    },
  };
}

function defaultArchiveConfig(): ArchivePackConfig {
  return {
    mode: "basic",
    format: "zst",
    level: 7,
    threads: null,
    encrypt: false,
    useZipCompat: false,
    password: "",
    passwordConfirm: "",
    archiveName: "OmegaPack",
  };
}

const UI_SCALE_PX: Record<UiScaleMode, string> = {
  compact: "14.4px",
  default: "16px",
  large: "17.6px",
  xlarge: "19.2px",
};

function applyUiScaleRoot(scale: UiScaleMode) {
  localStorage.setItem("omega_ui_scale", scale);
  document.documentElement.style.fontSize = UI_SCALE_PX[scale] ?? "16px";
}

export function App() {
  const { lang, setLang, tr } = useI18n();
  const [tabView, setTabView] = useState({
    id: "entry" as AppTab, direction: "right", motion: "initial", rapid: false,
    outgoingIndicator: null as CSSProperties | null,
  });
  const activeTab = tabView.id;
  const { ref: tabNavRef, style: tabIndicator } = useSlidingIndicator<HTMLElement>(
    activeTab, 'button[aria-current="page"]',
  );
  const lastNavigation = useRef<{ id: AppTab; at: number }>({ id: "entry", at: -Infinity });
  const setActiveTab = useCallback((id: AppTab) => {
    const previous = lastNavigation.current;
    if (id === previous.id) return;
    const from = APP_TAB_ORDER.indexOf(previous.id);
    const to = APP_TAB_ORDER.indexOf(id);
    const now = performance.now();
    const crossGroup = (from < 4) !== (to < 4);
    const direction = to < from ? "left" : "right";
    const motion = crossGroup ? "group" : "slide";
    const rapid = now - previous.at < 200;
    const indicator = crossGroup ? tabNavRef.current?.querySelector(".tab-selection-indicator") : null;
    const surface = indicator?.firstElementChild;
    let outgoingIndicator: CSSProperties | null = null;
    if (indicator && surface) {
      const { width, height, transform } = getComputedStyle(indicator);
      outgoingIndicator = { width, height, transform, opacity: getComputedStyle(surface).opacity };
    }
    lastNavigation.current = { id, at: now };

    // Animate the live tab so its controls remain hit-testable during navigation.
    setTabView({ id, direction, motion, rapid, outgoingIndicator });
  }, [tabNavRef]);
  const [entryViewState, setEntryViewState] = useState<EntryTabViewState>(defaultEntryTabViewState);
  const entryViewStateRef = useRef(entryViewState);
  entryViewStateRef.current = entryViewState;
  const modalMultiSelectRef = useRef<
    Record<"media-modal" | "output-modal", { active: boolean; selectedPaths: string[] }>
  >({
    "media-modal": { active: false, selectedPaths: [] },
    "output-modal": { active: false, selectedPaths: [] },
  });
  const [mediaViewState, setMediaViewState] = useState<MediaTabViewState>(defaultMediaTabViewState);
  const [statusViewState, setStatusViewState] = useState<StatusTabViewState>(defaultStatusTabViewState);

  // Preferences
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
    return "system";
  });
  const themeMountedRef = useRef(false);
  const [uiScale, setUiScale] = useState<UiScaleMode>(() => {
    const saved = localStorage.getItem("omega_ui_scale");
    if (saved === "compact" || saved === "default" || saved === "large" || saved === "xlarge") {
      return saved;
    }
    return "default";
  });
  const [defaultOutputDir, setDefaultOutputDir] = useState<string>(() => {
    const saved = localStorage.getItem(DEFAULT_DIR_STORAGE_KEY) ?? "";
    return saved && !isTempDirectoryPath(saved) ? saved : "";
  });
  const [fallbackBrowseDir, setFallbackBrowseDir] = useState<string>("");
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    path: string;
    targetPaths: string[];
    multiSelectActive: boolean;
    scope: string | null;
    container: HTMLElement;
  } | null>(null);
  const [hideLossyWarning, setHideLossyWarning] = useState<boolean>(
    () => localStorage.getItem(LOSSY_WARNING_STORAGE_KEY) === "1",
  );
  const [hideGpuTip, setHideGpuTip] = useState(
    () => localStorage.getItem(GPU_TIP_STORAGE_KEY) === "1",
  );
  const [hideGifTip, setHideGifTip] = useState(
    () => localStorage.getItem(GIF_TIP_STORAGE_KEY) === "1",
  );
  const [hideImageDenoiseTip, setHideImageDenoiseTip] = useState(
    () => localStorage.getItem(IMAGE_DENOISE_TIP_STORAGE_KEY) === "1",
  );

  // Hardware detection
  const [gpuEncoders, setGpuEncoders] = useState<string[]>([]);
  const [gpuLoading, setGpuLoading] = useState(false);
  const [systemThreads, setSystemThreads] = useState<number>(() =>
    Math.max(1, navigator.hardwareConcurrency || 4),
  );

  // Input queue
  const [files, setFiles] = useState<InputFileItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeProgressText, setProbeProgressText] = useState<string | null>(null);
  const [probePercent, setProbePercent] = useState(0);
  const cancelImport = useRef(false);
  const skipProbe = useRef<((all?: boolean) => void) | null>(null);
  const [canSkipProbe, setCanSkipProbe] = useState(false);
  const probeSequence = useRef(0);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [skippedInputs, setSkippedInputs] = useState<SkippedInput[]>([]);
  const [rejectedInputs, setRejectedInputs] = useState<number | null>(null);
  const [outputError, setOutputError] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // Media & Output configuration (unified mode synchronized across all tabs)
  const [startup] = useState(readStartupSettings);
  const [rememberSettings, setRememberSettings] = useState(Boolean(startup));
  const [startAdvanced, setStartAdvanced] = useState(() => localStorage.getItem(START_ADVANCED_STORAGE_KEY) === "1");
  const [appMode, setAppMode] = useState<ConfigMode>(startup?.mode ?? (startAdvanced ? "advanced" : "basic"));
  const [modeExitTab, setModeExitTab] = useState<AppTab | null>(null);
  const [hoveredTabIcon, setHoveredTabIcon] = useState<AppTab | null>(null);
  const tabHoverTimerRef = useRef<number | null>(null);
  const [viewerBtnHovered, setViewerBtnHovered] = useState(false);
  const viewerHoverTimerRef = useRef<number | null>(null);
  const mainContentRef = useRef<HTMLElement>(null);
  const leavingAdvanced = modeExitTab === activeTab && appMode === "advanced";

  const clearTabHoverTimer = useCallback(() => {
    if (tabHoverTimerRef.current !== null) {
      window.clearTimeout(tabHoverTimerRef.current);
      tabHoverTimerRef.current = null;
    }
  }, []);

  const clearViewerHoverTimer = useCallback(() => {
    if (viewerHoverTimerRef.current !== null) {
      window.clearTimeout(viewerHoverTimerRef.current);
      viewerHoverTimerRef.current = null;
    }
  }, []);

  const handleTabPointerEnter = useCallback((tabId: AppTab) => {
    clearTabHoverTimer();
    setHoveredTabIcon((prev) => (prev === tabId ? prev : null));
    tabHoverTimerRef.current = window.setTimeout(() => {
      tabHoverTimerRef.current = null;
      setHoveredTabIcon(tabId);
    }, TAB_ICON_HOVER_DELAY_MS);
  }, [clearTabHoverTimer]);

  const handleTabPointerLeave = useCallback((tabId: AppTab) => {
    clearTabHoverTimer();
    setHoveredTabIcon((prev) => (prev === tabId ? null : prev));
  }, [clearTabHoverTimer]);

  useEffect(() => {
    const onBlur = () => {
      clearTabHoverTimer();
      clearViewerHoverTimer();
      setHoveredTabIcon(null);
      setViewerBtnHovered(false);
    };
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      clearTabHoverTimer();
      clearViewerHoverTimer();
    };
  }, [clearTabHoverTimer, clearViewerHoverTimer]);
  const [rawMediaConfig, setRawMediaConfig] = useState<MediaConfig>(() =>
    startup?.media ?? ({ ...defaultMediaConfig([]), allowLarger: localStorage.getItem("omega_allow_larger") === "1",
      allowUpscale: localStorage.getItem("omegacompress_allow_upscale") === "1",
      originalAction: localStorage.getItem("omega_original_action") === "skip" ? "skip" : "copy" }),
  );
  const [estimate, setEstimate] = useState<BatchEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [estimatingScope, setEstimatingScope] = useState<"all" | Category | null>(null);
  const [samplingEstimate, setSamplingEstimate] = useState(false);
  const [sampleProgress, setSampleProgress] = useState<{ completed: number; total: number } | null>(null);
  const [samplingItemPaths, setSamplingItemPaths] = useState<Set<string>>(() => new Set());
  const samplingItemPathsRef = useRef(new Set<string>());
  const samplingEstimateRef = useRef(false);
  const batchSampleRequestRef = useRef(0);
  const sampleTotalStepsOverrideRef = useRef<number | null>(null);
  const requestedEstimateInputsRef = useRef<MediaEstimateInputs | null>(null);
  const appliedEstimateInputsRef = useRef<MediaEstimateInputs | null>(null);
  const cancelEstimateRef = useRef<(() => void) | null>(null);
  const [completionNoticeDismissed, setCompletionNoticeDismissed] = useState(false);

  const [wantPack, setWantPack] = useState(startup?.wantPack ?? false);
  const [rawPackConfig, setRawPackConfig] = useState<ArchivePackConfig>(() => startup?.pack ?? defaultArchiveConfig());
  const [outputAdvancedConfig, setOutputAdvancedConfig] = useState<OutputAdvancedConfig>(() => startup?.output ?? defaultOutputAdvancedConfig());
  const [sampledArchiveRatios, setSampledArchiveRatios] = useState<
    Record<string, SampledArchiveRatioEntry>
  >({});
  const [destinationKind, setDestinationKind] = useState<DestinationKind>(startup?.destination ?? "another_folder");
  const [customTargetDir, setCustomTargetDir] = useState(startup?.directory ?? "");

  // Execution state
  const [execStage, setExecStage] = useState<
    "idle" | "media" | "finalizing" | "done" | "cancelled" | "error"
  >("idle");
  const isRunning = execStage === "media" || execStage === "finalizing";

  const mediaConfig = useMemo<MediaConfig>(() => {
    if (rawMediaConfig.mode === appMode) return rawMediaConfig;
    return { ...rawMediaConfig, mode: appMode };
  }, [rawMediaConfig, appMode]);
  const packConfig = useMemo<ArchivePackConfig>(
    () => (rawPackConfig.mode === appMode ? rawPackConfig : { ...rawPackConfig, mode: appMode }),
    [rawPackConfig, appMode],
  );

  const outputPlan = useMemo(
    () =>
      summarizeOutputPlan(
        files,
        mediaConfig,
        wantPack,
        packConfig,
        outputAdvancedConfig,
        lang,
      ),
    [files, mediaConfig, wantPack, packConfig, outputAdvancedConfig, lang],
  );
  const outputFiles = outputPlan.activeFiles;
  const checkedMediaItems = useMemo(
    () => outputFiles.filter((f) => {
      const action = mediaAction(f, mediaConfig);
      return action === "convert" || action === "metadata";
    }),
    [outputFiles, mediaConfig],
  );
  const mp3TrackReductionCount = useMemo(() => checkedMediaItems.filter((item) => {
    if (item.probe.category !== "Audio" || mediaAction(item, mediaConfig) !== "convert") return false;
    const audio = { ...mediaConfig.audio, ...mediaConfig.fileOverrides?.[item.path]?.audio };
    const codec = audio.codec ?? (audio.useLegacyMp3 ? "mp3" : "opus");
    return codec === "mp3" && item.probe.streams.filter((stream) => stream.codec_type === "audio").length > 1;
  }).length, [checkedMediaItems, mediaConfig]);
  const activeMediaItems = useMemo(
    () => outputFiles.filter((f) => f.probe.category !== "Other"),
    [outputFiles],
  );
  const documentItems = useMemo(
    () => outputFiles.filter((f) => f.probe.category === "Other"),
    [outputFiles],
  );

  useEffect(() => {
    if (outputPlan.hasAnyPack) {
      setDestinationKind((prev) => (prev === "rename_omega" ? "another_folder" : prev));
    }
  }, [outputPlan.hasAnyPack]);

  const handleChangeAppMode = useCallback(
    (mode: ConfigMode) => {
      if (isRunning) return;
      if (mode === "basic" && appMode === "advanced" &&
          (activeTab === "media" || activeTab === "output") &&
          window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
        setModeExitTab(activeTab);
      } else {
        setModeExitTab(null);
        setAppMode(mode);
      }
    },
    [activeTab, appMode, isRunning],
  );

  useEffect(() => {
    if (!modeExitTab) return;
    const animations = leavingAdvanced
      ? mainContentRef.current?.getAnimations({ subtree: true }).filter(
          (animation) => animation instanceof CSSAnimation && animation.animationName === "advanced-disappear",
        ) ?? []
      : [];
    let cancelled = false;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (cancelled) return;
      setAppMode("basic");
      setModeExitTab(null);
    });
    return () => { cancelled = true; };
  }, [leavingAdvanced, modeExitTab]);

  const handleChangeMediaConfig = useCallback(
    (next: MediaConfig | ((current: MediaConfig) => MediaConfig)) => {
      if (isRunning) return;
      if (typeof next === "function") {
        setRawMediaConfig((current) => {
          const resolved = next(current);
          if (resolved.video !== current.video) hasAutoSelectedGpuRef.current = true;
          return resolved;
        });
        return;
      }
      if (next.video !== mediaConfig.video) hasAutoSelectedGpuRef.current = true;
      setRawMediaConfig(next);
      setAppMode(next.mode);
    },
    [isRunning, mediaConfig.video],
  );

  const handleChangePackConfig = useCallback(
    (next: ArchivePackConfig) => {
      if (isRunning) return;
      setOutputError(null);
      setRawPackConfig(next);
      setAppMode(next.mode);
    },
    [isRunning],
  );

  const handleChangeDestinationKind = useCallback(
    (kind: DestinationKind) => {
      if (isRunning) return;
      setDestinationKind(kind);
    },
    [isRunning],
  );

  const handleChangeCustomTargetDir = useCallback(
    (dir: string) => {
      if (isRunning) return;
      setCustomTargetDir(dir);
    },
    [isRunning],
  );
  const [execResults, setExecResults] = useState<OptimizedItemResult[]>([]);
  const [finalizeResult, setFinalizeResult] = useState<FinalizeResult | null>(null);
  const [batchPacked, setBatchPacked] = useState(false);
  const [currentMediaPath, setCurrentMediaPath] = useState<string | null>(null);
  const [activeMediaCount, setActiveMediaCount] = useState(0);
  const [currentMediaPercent, setCurrentMediaPercent] = useState(0);
  const [overallMediaPercent, setOverallMediaPercent] = useState(0);
  const [mediaCompletedCount, setMediaCompletedCount] = useState(0);
  const [mediaTotalCount, setMediaTotalCount] = useState(0);
  const [archivePercent, setArchivePercent] = useState(0);
  const [stageStartedAt, setStageStartedAt] = useState<number | null>(null);
  const [etaSeconds, setEtaSeconds] = useState<number | null>(null);
  const [finishedDurationSeconds, setFinishedDurationSeconds] = useState<number | null>(null);
  const [execError, setExecError] = useState<string | null>(null);

  const batchStartedAtRef = useRef<number | null>(null);
  const hasAutoSelectedGpuRef = useRef(Boolean(startup));
  const etaTrackerRef = useRef<EtaTracker>(createEtaTracker());
  const etaTrackedStageRef = useRef<"media" | "finalizing" | null>(null);

  // Modals
  const [lossyModalOpen, setLossyModalOpen] = useState(false);
  const [confirmReplaceModalOpen, setConfirmReplaceModalOpen] = useState(false);
  const [deleteAfterEach, setDeleteAfterEach] = useState(false);
  const effectivePackFormat = resolveEffectivePackFormat(packConfig);
  const usesArchiveVolumes = wantPack && appMode === "advanced" && packConfig.volumeSizeMiB != null;
  const canUseProgressivePack = wantPack && (effectivePackFormat === "zip" || effectivePackFormat === "zst") &&
    !packConfig.encrypt && !outputAdvancedConfig.enabled && !usesArchiveVolumes;
  const progressivePackName = effectivePackFormat === "zst" ? "TAR.ZST" : "ZIP";
  const canDeleteAfterEach = appMode === "advanced" && destinationKind === "replace_originals" &&
    ((!wantPack && !outputPlan.hasAnyPack) || canUseProgressivePack);
  const [pendingZip, setPendingZip] = useState<PendingProgressiveZip | null>(null);
  const [progressiveZipRunning, setProgressiveZipRunning] = useState(false);
  const pendingPackName = pendingZip?.format === "zst" ? "TAR.ZST" : "ZIP";
  useEffect(() => {
    let active = true;
    getProgressiveZip().then((job) => {
      if (active) setPendingZip(job);
    }).catch((error) => {
      if (active) setGlobalError(parseCommandError(error).message);
    });
    return () => { active = false; };
  }, []);
  const deleteImmediately = canDeleteAfterEach && deleteAfterEach;
  const useProgressivePack = deleteImmediately && canUseProgressivePack;
  useEffect(() => {
    if (!canDeleteAfterEach) setDeleteAfterEach(false);
  }, [canDeleteAfterEach]);
  const [confirmCloseModalOpen, setConfirmCloseModalOpen] = useState(false);
  const [closingApp, setClosingApp] = useState(false);
  const [trashFallbackPrompt, setTrashFallbackPrompt] = useState<{
    items: PermanentDeleteRequestItem[];
    sourceStamps?: Record<string, unknown>;
  } | null>(null);
  const [deletingPermanently, setDeletingPermanently] = useState(false);
  const [requireCleanMetadata, setRequireCleanMetadata] = useState(startup?.requireCleanMetadata ?? false);

  useEffect(() => {
    writeStartupSettings(rememberSettings ? {
      mode: appMode, media: rawMediaConfig, pack: rawPackConfig, output: outputAdvancedConfig,
      wantPack, destination: destinationKind, directory: customTargetDir, requireCleanMetadata,
    } : null);
  }, [rememberSettings, appMode, rawMediaConfig, rawPackConfig, outputAdvancedConfig,
    wantPack, destinationKind, customTargetDir, requireCleanMetadata]);
  const [pendingConfirmation, setPendingConfirmation] = useState<{
    title: string;
    description: string;
    confirmLabel?: string;
    destructive?: boolean;
    action: () => void;
  } | null>(null);
  const cancelRequested = useRef(false);
  const confirmationPending =
    lossyModalOpen ||
    confirmReplaceModalOpen ||
    confirmCloseModalOpen ||
    Boolean(trashFallbackPrompt || pendingConfirmation);
  const confirmationPendingRef = useRef(false);
  confirmationPendingRef.current = confirmationPending;

  const mediaDefaults = useMemo(() => defaultMediaConfig(gpuEncoders), [gpuEncoders]);
  const videoEffectiveLongSide = useMemo(
    () =>
      batchRepresentativeVideoLongSide(
        files,
        rawMediaConfig.video.scaleMode,
        Boolean(rawMediaConfig.allowUpscale),
      ),
    [files, rawMediaConfig.video.scaleMode, rawMediaConfig.allowUpscale],
  );
  const videoOriginalLongSide = useMemo(
    () => batchRepresentativeVideoLongSide(files, "Original"),
    [files],
  );
  const currentVideoUsingGpu =
    rawMediaConfig.video.codecFamily !== "vp9" &&
    rawMediaConfig.video.preferGpu &&
    matchingGpuEncoders(gpuEncoders, rawMediaConfig.video.codecFamily).length > 0;
  const defaultVideoUsingGpu =
    mediaDefaults.video.codecFamily !== "vp9" &&
    mediaDefaults.video.preferGpu &&
    matchingGpuEncoders(gpuEncoders, mediaDefaults.video.codecFamily).length > 0;
  const resolvedMediaDefaults = useMemo<MediaConfig>(
    () => ({
      ...mediaDefaults,
      video: {
        ...mediaDefaults.video,
        crfValue: defaultCrf(
          mediaDefaults.video.codecFamily,
          defaultVideoUsingGpu,
          videoOriginalLongSide,
        ),
      },
    }),
    [mediaDefaults, defaultVideoUsingGpu, videoOriginalLongSide],
  );

  const lastAutoCrfRef = useRef<number | null>(startup ? null : rawMediaConfig.video.crfValue);
  useEffect(() => {
    const targetIdealCrf = defaultCrf(
      rawMediaConfig.video.codecFamily,
      currentVideoUsingGpu,
      videoEffectiveLongSide,
    );
    if (rawMediaConfig.video.crfValue === targetIdealCrf) {
      lastAutoCrfRef.current = targetIdealCrf;
      return;
    }
    if (rawMediaConfig.video.crfValue === lastAutoCrfRef.current) {
      lastAutoCrfRef.current = targetIdealCrf;
      setRawMediaConfig((prev) =>
        prev.video.crfValue === targetIdealCrf
          ? prev
          : { ...prev, video: { ...prev.video, crfValue: targetIdealCrf } },
      );
    }
  }, [
    rawMediaConfig.video.codecFamily,
    rawMediaConfig.video.crfValue,
    currentVideoUsingGpu,
    videoEffectiveLongSide,
  ]);

  const packLevelDefault = defaultPackLevel(rawPackConfig.format);
  useEffect(() => {
    localStorage.setItem("omega_allow_larger", rawMediaConfig.allowLarger ? "1" : "0");
    localStorage.setItem(
      "omegacompress_allow_upscale",
      rawMediaConfig.allowUpscale ? "1" : "0",
    );
    localStorage.setItem("omega_original_action", rawMediaConfig.originalAction);
  }, [rawMediaConfig.allowLarger, rawMediaConfig.allowUpscale, rawMediaConfig.originalAction]);
  const dirtyMediaSections = MEDIA_SECTIONS.filter((section) =>
    JSON.stringify({ ...rawMediaConfig[section], enabled: true }) !== JSON.stringify(resolvedMediaDefaults[section]) ||
    Object.values(rawMediaConfig.fileOverrides ?? {}).some((override) => override[section] !== undefined),
  );
  const packChanged = rawPackConfig.level !== packLevelDefault || rawPackConfig.threads != null;
  const settingsChanged = dirtyMediaSections.length > 0 || packChanged ||
    rawMediaConfig.cpuThreads != null || rawMediaConfig.allowLarger || Boolean(rawMediaConfig.allowUpscale) || rawMediaConfig.originalAction === "skip" ||
    MEDIA_SECTIONS.some((section) => !rawMediaConfig[section].enabled) ||
    files.some((file) => !file.included || file.originalAction !== undefined) ||
    wantPack || rawPackConfig.format !== "zst" || rawPackConfig.useZipCompat ||
    rawPackConfig.encrypt || Boolean(rawPackConfig.password || rawPackConfig.passwordConfirm) ||
    rawPackConfig.archiveName !== "OmegaPack" || rawPackConfig.volumeSizeMiB != null || outputAdvancedConfig.enabled ||
    outputAdvancedConfig.splitMode !== "none" || outputAdvancedConfig.detachedPaths.length > 0 ||
    Object.keys(outputAdvancedConfig.fileOverrides).length > 0 || Object.keys(outputAdvancedConfig.blockRules).length > 0 ||
    Object.keys(outputAdvancedConfig.customBlocks ?? {}).length > 0 ||
    destinationKind !== "another_folder" || Boolean(customTargetDir) || requireCleanMetadata || deleteAfterEach ||
    Boolean(defaultOutputDir) || theme !== "system" || uiScale !== "default" || lang !== "pt" || hideLossyWarning || hideGpuTip || hideGifTip || hideImageDenoiseTip || startAdvanced || rememberSettings ||
    entryViewState.collapsedGroups.size > 0 || !entryViewState.separateByType ||
    entryViewState.sortBy !== "added" || entryViewState.sortDir !== "asc" ||
    entryViewState.search.length > 0 ||
    mediaViewState.showImages || mediaViewState.showVideos || mediaViewState.showAudios ||
    mediaViewState.dismissedImageWarnings.length > 0 ||
    statusViewState.query.length > 0 || statusViewState.resultFilter !== "all";
  const resetSettingsLabel = tr("Resetar todas as configurações para o padrão", "Reset all settings to defaults");
  const resetBlocked = isRunning || probing || progressiveZipRunning || confirmationPending;

  function resetMediaSection(section: MediaSection) {
    if (isRunning) return;
    setRawMediaConfig((current) => {
      const fileOverrides = { ...current.fileOverrides };
      for (const [path, override] of Object.entries(fileOverrides)) {
        const { [section]: removed, ...remaining } = override;
        if (removed === undefined) continue;
        if (Object.keys(remaining).length > 0) fileOverrides[path] = remaining;
        else delete fileOverrides[path];
      }
      return { ...current, [section]: { ...resolvedMediaDefaults[section], enabled: current[section].enabled }, fileOverrides };
    });
  }

  function restoreNotices() {
    setHideLossyWarning(false);
    setHideGpuTip(false);
    setHideGifTip(false);
    setHideImageDenoiseTip(false);
  }

  const [globalResetSpinTick, setGlobalResetSpinTick] = useState(0);
  const [globalResetSpinning, setGlobalResetSpinning] = useState(false);
  const globalResetSpinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (globalResetSpinTimerRef.current) clearTimeout(globalResetSpinTimerRef.current);
    };
  }, []);

  function triggerGlobalResetSpin() {
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    if (globalResetSpinTimerRef.current) clearTimeout(globalResetSpinTimerRef.current);
    setGlobalResetSpinning(true);
    setGlobalResetSpinTick((t) => t + 1);
    globalResetSpinTimerRef.current = setTimeout(() => {
      setGlobalResetSpinning(false);
      globalResetSpinTimerRef.current = null;
    }, 420);
  }

  function resetSettings() {
    triggerGlobalResetSpin();
    setRememberSettings(false);
    setStartAdvanced(false);
    setAppMode("basic");
    lastAutoCrfRef.current = resolvedMediaDefaults.video.crfValue;
    setRawMediaConfig(resolvedMediaDefaults);
    setFiles((current) => current.map((file) =>
      file.included && file.originalAction === undefined ? file : { ...file, included: true, originalAction: undefined },
    ));
    setWantPack(false);
    setRawPackConfig(defaultArchiveConfig());
    setOutputAdvancedConfig(defaultOutputAdvancedConfig());
    setDestinationKind("another_folder");
    setCustomTargetDir("");
    setRequireCleanMetadata(false);
    setDeleteAfterEach(false);
    setDefaultOutputDir("");
    setOutputError(null);
    setTheme("system");
    handleChangeUiScale("default");
    setLang("pt");
    setEntryViewState(defaultEntryTabViewState());
    setMediaViewState(defaultMediaTabViewState());
    setStatusViewState(defaultStatusTabViewState());
    resetModalScrollMemory();
    restoreNotices();
  }

  useEffect(() => installScrollbarDoubleClickJump(), []);

  function requestResetSettings() {
    if (resetBlocked) return;
    setPendingConfirmation({
      title: tr("Restaurar todos os padrões?", "Restore all defaults?"),
      description: tr(
        "Restaura as preferências do app, as opções de saída e os ajustes por arquivo. Os arquivos continuam na fila.",
        "Resets app preferences, output options, and per-file settings. Files stay in the queue.",
      ),
      action: resetSettings,
    });
  }

  useEffect(() => {
    if (hideGpuTip) localStorage.setItem(GPU_TIP_STORAGE_KEY, "1");
    else localStorage.removeItem(GPU_TIP_STORAGE_KEY);
  }, [hideGpuTip]);

  useEffect(() => {
    if (hideGifTip) localStorage.setItem(GIF_TIP_STORAGE_KEY, "1");
    else localStorage.removeItem(GIF_TIP_STORAGE_KEY);
  }, [hideGifTip]);

  useEffect(() => {
    if (hideImageDenoiseTip) localStorage.setItem(IMAGE_DENOISE_TIP_STORAGE_KEY, "1");
    else localStorage.removeItem(IMAGE_DENOISE_TIP_STORAGE_KEY);
  }, [hideImageDenoiseTip]);

  useEffect(() => {
    if (startAdvanced) localStorage.setItem(START_ADVANCED_STORAGE_KEY, "1");
    else localStorage.removeItem(START_ADVANCED_STORAGE_KEY);
  }, [startAdvanced]);

  // Theme application (.dark class on <html>)
  useEffect(() => {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    const root = document.documentElement;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");

    const apply = () => {
      const shouldDark = theme === "dark" || (theme === "system" && mq.matches);
      if (!themeMountedRef.current) {
        themeMountedRef.current = true;
        root.classList.toggle("dark", shouldDark);
        return;
      }
      if (shouldDark === root.classList.contains("dark")) return;
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      type DocWithVt = Document & {
        startViewTransition?: (cb: () => void) => { finished: Promise<void> };
      };
      const startVt = (document as DocWithVt).startViewTransition?.bind(document);
      if (!reducedMotion && startVt) {
        root.setAttribute("data-theme-vt", "fade");
        const vt = startVt(() => {
          root.classList.toggle("dark", shouldDark);
        });
        vt.finished.finally(() => {
          if (root.getAttribute("data-theme-vt") === "fade") {
            root.removeAttribute("data-theme-vt");
          }
        });
      } else {
        root.classList.toggle("dark", shouldDark);
      }
    };

    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  const handleChangeUiScale = useCallback((nextScale: UiScaleMode) => {
    applyUiScaleRoot(nextScale);
    setUiScale(nextScale);
  }, []);

  // Apply UI scale preference synchronously before paint (90%, 100%, 110%, 120%)
  useLayoutEffect(() => {
    localStorage.setItem("omega_ui_scale", uiScale);
    document.documentElement.style.fontSize = UI_SCALE_PX[uiScale] ?? "16px";
    window.dispatchEvent(new CustomEvent("omega:uiscale"));
  }, [uiScale]);

  // Detect whether a native <select> will open upwards or downwards so its CSS transition originates from the button
  useEffect(() => {
    const updateSelectDropDirection = (e: Event) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const selectEl = target.closest("select");
      if (!selectEl) return;
      const rect = selectEl.getBoundingClientRect();
      const remPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const estHeight = Math.min(
        18 * remPx,
        window.innerHeight * 0.45,
        Math.max(120, selectEl.options.length * (2.2 * remPx) + 20),
      );
      const spaceBelow = window.innerHeight - rect.bottom;
      const shouldDropUp = spaceBelow < estHeight + 16 && rect.top > spaceBelow;
      selectEl.dataset.dropUp = shouldDropUp ? "true" : "false";
    };
    document.addEventListener("pointerenter", updateSelectDropDirection, true);
    document.addEventListener("pointerdown", updateSelectDropDirection, true);
    document.addEventListener("focusin", updateSelectDropDirection, true);
    return () => {
      document.removeEventListener("pointerenter", updateSelectDropDirection, true);
      document.removeEventListener("pointerdown", updateSelectDropDirection, true);
      document.removeEventListener("focusin", updateSelectDropDirection, true);
    };
  }, []);

  // Persist default output dir & lossy warning flag
  useEffect(() => {
    localStorage.setItem(DEFAULT_DIR_STORAGE_KEY, defaultOutputDir);
  }, [defaultOutputDir]);

  useEffect(() => {
    getDefaultBrowseDir()
      .then((dir) => {
        if (dir && !isTempDirectoryPath(dir)) setFallbackBrowseDir(dir);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const target =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-context-file-path]")
          : null;
      const filePath = target?.dataset.contextFilePath?.trim();
      if (!target || !filePath) {
        setContextMenu(null);
        return;
      }
      const scope = target.dataset.contextScope ?? null;
      let multiSelectActive = false;
      let selectedInScope: string[] = [];
      if (scope === "entry") {
        selectedInScope = Array.from(entryViewStateRef.current.selectedForRemoval);
        multiSelectActive = selectedInScope.length > 0;
      } else if (scope === "media-modal" || scope === "output-modal") {
        const state = modalMultiSelectRef.current[scope];
        multiSelectActive = state.active;
        selectedInScope = state.selectedPaths;
      }
      const targetPaths =
        multiSelectActive && selectedInScope.length > 0
          ? selectedInScope.includes(filePath)
            ? selectedInScope
            : [filePath]
          : [filePath];
      const container = target.closest<HTMLElement>("dialog[open]") ?? document.body;
      const x = Math.max(8, Math.min(event.clientX, window.innerWidth - 240));
      const y = Math.max(8, Math.min(event.clientY, window.innerHeight - 160));
      setContextMenu({ x, y, path: filePath, targetPaths, multiSelectActive, scope, container });
    };

    window.addEventListener("contextmenu", handleContextMenu);
    return () => window.removeEventListener("contextmenu", handleContextMenu);
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const closeOnPointer = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-omega-context-menu]")
      ) {
        return;
      }
      setContextMenu(null);
    };
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setContextMenu(null);
      }
    };
    const close = () => setContextMenu(null);
    window.addEventListener("pointerdown", closeOnPointer, true);
    window.addEventListener("keydown", closeOnKey, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", closeOnPointer, true);
      window.removeEventListener("keydown", closeOnKey, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (hideLossyWarning) {
      localStorage.setItem(LOSSY_WARNING_STORAGE_KEY, "1");
    } else {
      localStorage.removeItem(LOSSY_WARNING_STORAGE_KEY);
    }
  }, [hideLossyWarning]);

  const refreshGpu = useCallback(() => {
    setGpuLoading(true);
    detectGpu()
      .then((encoders) => {
        setGpuEncoders(encoders);
        const av1Gpus = matchingGpuEncoders(encoders, "av1");
        const hevcGpus = matchingGpuEncoders(encoders, "hevc");

        if (!hasAutoSelectedGpuRef.current) {
          hasAutoSelectedGpuRef.current = true;
          setRawMediaConfig((prev) => {
            if (av1Gpus.length > 0) {
              const nextCrf = defaultCrf("av1", true);
              if (
                prev.video.codecFamily === "av1" &&
                prev.video.preferGpu &&
                prev.video.selectedGpuEncoder === av1Gpus[0] &&
                prev.video.crfValue === nextCrf
              ) {
                return prev;
              }
              return {
                ...prev,
                video: {
                  ...prev.video,
                  codecFamily: "av1",
                  preferGpu: true,
                  selectedGpuEncoder: av1Gpus[0],
                  crfValue: nextCrf,
                },
              };
            }
            if (hevcGpus.length > 0) {
              const nextCrf = defaultCrf("hevc", true);
              if (
                prev.video.codecFamily === "hevc" &&
                prev.video.preferGpu &&
                prev.video.selectedGpuEncoder === hevcGpus[0] &&
                prev.video.crfValue === nextCrf
              ) {
                return prev;
              }
              return {
                ...prev,
                video: {
                  ...prev.video,
                  codecFamily: "hevc",
                  preferGpu: true,
                  selectedGpuEncoder: hevcGpus[0],
                  crfValue: nextCrf,
                },
              };
            }
            return prev;
          });
        }
      })
      .catch(() => {})
      .finally(() => setGpuLoading(false));
  }, []);

  useEffect(() => {
    refreshGpu();
    getSystemThreads()
      .then((count) => {
        if (count >= 1) setSystemThreads(count);
      })
      .catch(() => {});
  }, [refreshGpu]);

  // Reveal window only after the initial React frame is painted (avoids white flash)
  useEffect(() => {
    let cancelled = false;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (!cancelled) {
          revealWindow().catch(() => {});
        }
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, []);

  const estimationGpuEncoders = mediaConfig.video.preferGpu ||
    Object.values(mediaConfig.fileOverrides ?? {}).some(o => o.video?.preferGpu)
    ? gpuEncoders : NO_GPU_ENCODERS;

  const estimationRequest = useMemo(
    () => prepareMediaEstimate(files, mediaConfig, estimationGpuEncoders),
    [files, mediaConfig, estimationGpuEncoders],
  );

  useEffect(() => () => {
    cancelEstimateRef.current?.();
    requestedEstimateInputsRef.current = null;
    appliedEstimateInputsRef.current = null;
  }, []);

  useEffect(() => {
    const { inputs } = estimationRequest;
    const previousRequest = requestedEstimateInputsRef.current;
    // An individual override may store a copy of the current settings.
    // Compare the effective encoder options before cancelling any work.
    if (previousRequest?.size === inputs.size &&
        Array.from(inputs.keys()).every((path) => matchesEstimateInput(path, previousRequest, inputs))) {
      return;
    }
    requestedEstimateInputsRef.current = inputs;
    cancelEstimateRef.current?.();
    cancelEstimateRef.current = null;

    if (inputs.size === 0) {
      appliedEstimateInputsRef.current = null;
      setEstimate(null);
      setEstimating(false);
      setEstimatingScope(null);
    }
    if (samplingEstimateRef.current) {
      batchSampleRequestRef.current++;
      samplingEstimateRef.current = false;
      sampleTotalStepsOverrideRef.current = null;
      setSamplingEstimate(false);
      setSampleProgress(null);
      cancelSampleEstimate().catch(() => {});
    }
    if (inputs.size === 0) return;

    const previousApplied = appliedEstimateInputsRef.current;
    const paths = new Set<string>();
    const categories = new Set<Category>();
    for (const [path, { item }] of inputs) {
      if (!matchesEstimateInput(path, previousApplied, inputs)) {
        paths.add(path);
        categories.add(item.probe.category);
      }
    }
    const hasRemovedItems = previousApplied != null &&
      Array.from(previousApplied.keys()).some((path) => !inputs.has(path));
    if (paths.size === 0 && !hasRemovedItems) {
      setEstimating(false);
      setEstimatingScope(null);
      return;
    }

    function applyEstimate(items: BatchEstimate["items"], validInputs: MediaEstimateInputs) {
      appliedEstimateInputsRef.current = validInputs;
      setEstimate((prev) => {
        const preserved = prev?.items.filter((item) =>
          matchesEstimateInput(item.path, previousApplied, validInputs),
        ) ?? [];
        return summarizeMediaEstimate([...preserved, ...items]);
      });
    }
    let cancelled = false;
    setEstimatingScope(categories.size === 1 ? Array.from(categories)[0] : "all");
    setEstimating(true);
    const timer = window.setTimeout(() => {
      estimateBatch(estimationRequest, paths)
        .then((res) => {
          if (!cancelled) applyEstimate(res, inputs);
        })
        .catch(() => {
          if (!cancelled) {
            const preservedInputs = new Map(Array.from(inputs).filter(([path]) => !paths.has(path)));
            // Keep the estimates that are still valid when a partial request fails.
            applyEstimate([], preservedInputs);
          }
        })
        .finally(() => {
          if (!cancelled) {
            cancelEstimateRef.current = null;
            setEstimating(false);
            setEstimatingScope(null);
          }
        });
    }, 250);

    cancelEstimateRef.current = () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [estimationRequest]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    onSampleEstimateProgress((payload) => {
      if (samplingEstimateRef.current) {
        const total = sampleTotalStepsOverrideRef.current ?? payload.total;
        setSampleProgress({ completed: payload.completed, total: Math.max(1, total) });
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleRunSampleEstimate = useCallback(async () => {
    if (isRunningRef.current || probingRef.current || samplingEstimateRef.current) return;
    const convertibleCount = outputFiles.filter((f) => mediaAction(f, mediaConfig) === "convert").length;
    const estByPath = new Map(estimate?.items.map((it) => [it.path, it]) ?? []);
    const archiveRequests: Array<{ path: string; format: ArchiveFormat; level: number }> = [];
    for (const f of outputFiles) {
      const packSpec = outputPlan.effectivePackByPath.get(f.path);
      if (!packSpec) continue;
      const act = mediaAction(f, mediaConfig);
      const estIt = estByPath.get(f.path);
      if (act === "convert" && (!estIt || !estIt.passthrough)) continue;
      archiveRequests.push({
        path: f.path,
        format: packSpec.format,
        level: packSpec.level,
      });
    }

    const totalSteps = convertibleCount + archiveRequests.length;
    if (totalSteps === 0) return;

    const requestId = ++batchSampleRequestRef.current;
    const isCurrentRequest = () => requestId === batchSampleRequestRef.current && samplingEstimateRef.current;
    samplingEstimateRef.current = true;
    sampleTotalStepsOverrideRef.current = totalSteps;
    setSamplingEstimate(true);
    setSampleProgress({ completed: 0, total: totalSteps });

    try {
      if (convertibleCount > 0) {
        const res = await sampleEstimateBatch(outputFiles, mediaConfig, gpuEncoders);
        if (!isCurrentRequest()) return;
        setEstimate((prev) => {
          if (!prev || outputFiles.length === files.length) return res;
          const byPath = new Map(res.items.map((it) => [it.path, it]));
          const merged = prev.items.map((it) => byPath.get(it.path) ?? it);
          return { ...summarizeMediaEstimate(merged), is_sampled: res.is_sampled };
        });
      }

      if (isCurrentRequest() && archiveRequests.length > 0) {
        const arcResults = await sampleArchiveEstimate(
          archiveRequests,
          convertibleCount,
          totalSteps,
          convertibleCount === 0,
        );
        if (!isCurrentRequest()) return;
        setSampledArchiveRatios((prev) => {
          const next = { ...prev };
          const reqByPath = new Map(archiveRequests.map((r) => [r.path, r]));
          for (const item of arcResults) {
            const req = reqByPath.get(item.path);
            if (!req) continue;
            next[item.path] = {
              specKey: `${req.format}:${req.level}`,
              ratio: item.ratio,
              fullFile: item.full_file,
            };
          }
          return next;
        });
      }
    } catch (err) {
      const msg = parseCommandError(err).message;
      if (isCurrentRequest() && !msg.toLowerCase().includes("cancel")) {
        appendFrontendErrorLog("estimate::sample", msg).catch(() => {});
      }
    } finally {
      if (isCurrentRequest()) {
        samplingEstimateRef.current = false;
        sampleTotalStepsOverrideRef.current = null;
        setSamplingEstimate(false);
        setSampleProgress(null);
      }
    }
  }, [outputFiles, files.length, mediaConfig, gpuEncoders, estimate, outputPlan.effectivePackByPath]);

  const handleCancelSampleEstimate = useCallback(() => {
    batchSampleRequestRef.current++;
    samplingEstimateRef.current = false;
    sampleTotalStepsOverrideRef.current = null;
    setSamplingEstimate(false);
    setSampleProgress(null);
    cancelSampleEstimate().catch(() => {});
  }, []);

  const handleSampleSingleItem = useCallback(
    async (item: InputFileItem) => {
      const path = item.path;
      const inputs = estimationRequest.inputs;
      if (isRunningRef.current || probingRef.current || samplingItemPathsRef.current.has(path) ||
          inputs.get(path)?.action !== "convert" ||
          !matchesEstimateInput(path, appliedEstimateInputsRef.current, inputs)) return;
      samplingItemPathsRef.current.add(path);
      setSamplingItemPaths(new Set(samplingItemPathsRef.current));
      try {
        const sampledItem = await sampleEstimateSingle(item, mediaConfig, estimationGpuEncoders, files);
        if (!sampledItem.is_sampled ||
            !matchesEstimateInput(path, requestedEstimateInputsRef.current, inputs)) return;
        setEstimate((prev) => {
          if (!prev) return prev;
          const items = prev.items.map((it) => (it.path === sampledItem.path ? sampledItem : it));
          const summary = summarizeMediaEstimate(items);
          return { ...summary, is_sampled: prev.is_sampled || summary.is_sampled };
        });
      } catch {
        // Ignore single sample failure and keep fast heuristic estimate
      } finally {
        samplingItemPathsRef.current.delete(path);
        setSamplingItemPaths(new Set(samplingItemPathsRef.current));
      }
    },
    [estimationRequest, mediaConfig, estimationGpuEncoders, files],
  );

  // Keep destination valid when toggling wantPack (hide rename_omega when packing)
  const handleChangeWantPack = useCallback(
    (nextWantPack: boolean) => {
      if (isRunning) return;
      setOutputError(null);
      setWantPack(nextWantPack);
      if (nextWantPack) {
        setDestinationKind((prev) => (prev === "rename_omega" ? "another_folder" : prev));
      }
    },
    [isRunning],
  );

  const openArchiveViewer = useCallback(
    (archivePath: string | null, password: string | null) => {
      openArchiveViewerWindow(archivePath, password).catch((err) => {
        const msg = parseCommandError(err).message;
        setEntryError(msg);
        setGlobalError(msg);
      });
    },
    [],
  );

  const handlePathsAdded = useCallback(
    async (rawPaths: string[], forceQueue = false) => {
      if (rawPaths.length === 0) return;
      if (isRunningRef.current || probingRef.current || confirmationPendingRef.current) {
        setRejectedInputs(rawPaths.length);
        return;
      }
      setEntryError(null);
      setSkippedInputs([]);
      setRejectedInputs(null);

      // Single archive dropped when queue is empty -> open in standalone Viewer window
      if (!forceQueue && rawPaths.length === 1 && isArchivePath(rawPaths[0]) && files.length === 0) {
        openArchiveViewer(rawPaths[0], null);
        return;
      }

      probingRef.current = true;
      cancelImport.current = false;
      setProbing(true);
      setProbePercent(0);
      setProbeProgressText(tr("Listando novos arquivos...", "Listing new files..."));
      try {
        const { files: collected, skipped } = await collectInputFiles(rawPaths);
        if (cancelImport.current) return;
        setSkippedInputs(skipped);
        if (collected.length === 0) {
          setEntryError(
            tr(
              "Nenhum arquivo encontrado nos caminhos selecionados.",
              "No files found in the selected paths.",
            ),
          );
          return;
        }

        const existingPaths = new Set(files.map((f) => f.path));
        const newCollected = collected.filter((c) => {
          if (existingPaths.has(c.path)) return false;
          existingPaths.add(c.path);
          return true;
        });
        if (newCollected.length === 0) {
          return;
        }

        const probedNew: Array<InputFileItem | undefined> = Array(newCollected.length);
        const pending: number[] = [];
        let completed = 0;
        for (const [i, item] of newCollected.entries()) {
          if (!item.known_document) {
            pending.push(i);
            continue;
          }
          probedNew[i] = {
            path: item.path,
            relativePath: item.relative_path,
            modifiedAtMs: item.modified_at_ms,
            archiveSampleRatio: item.archive_sample_ratio,
            probe: {
              path: item.path, size_bytes: item.size_bytes, format_name: "",
              duration_s: null, bit_rate: null, streams: [], chapters: 0, category: "Other",
            },
            included: true,
          };
          completed++;
        }

        let next = 0;
        const active = new Map<number, () => void>();
        function updateProgress() {
          const current = active.entries().next().value;
          const total = newCollected.length;
          setProbePercent(Math.round(completed * 100 / total));
          setCanSkipProbe(Boolean(current));
          skipProbe.current = current ? (all) => {
            if (all) for (const cancel of active.values()) cancel();
            else current[1]();
          } : null;
          if (current) {
            const name = getBasename(newCollected[current[0]].path);
            setProbeProgressText(tr(
              `Analisando (${completed + 1}/${total}): ${name}`,
              `Analyzing (${completed + 1}/${total}): ${name}`,
            ));
          }
        }

        async function analyzePending() {
          while (!cancelImport.current && next < pending.length) {
            const i = pending[next++];
            const item = newCollected[i];
            const probeId = `${Date.now()}-${++probeSequence.current}`;
            const cancelled = new Promise<null>((resolve) => {
              active.set(i, () => {
                resolve(null);
                void cancelFileProbe(probeId).catch(() => {});
              });
            });
            updateProgress();

            let probe: InputFileItem["probe"] | null = null;
            try {
              probe = await Promise.race([probeFile(item.path, probeId), cancelled]);
              if (!probe) skipped.push({ path: item.path, reason: tr("Análise interrompida", "Analysis skipped") });
            } catch (err) {
              const detail = parseCommandError(err).message;
              if (detail.includes("ffprobe timed out")) {
                skipped.push({ path: item.path, reason: tr("Tempo limite de análise excedido", "Analysis timed out") });
              } else {
                probe = {
                  path: item.path, size_bytes: item.size_bytes, format_name: "unknown",
                  duration_s: null, bit_rate: null, streams: [], chapters: 0,
                  category: classifyByExtension(item.path),
                };
              }
            } finally {
              active.delete(i);
              completed++;
              updateProgress();
            }

            if (probe) {
              probedNew[i] = {
                path: item.path,
                relativePath: item.relative_path,
                modifiedAtMs: item.modified_at_ms,
                archiveSampleRatio: item.archive_sample_ratio,
                probe,
                included: probe.category === "Other" || probe.size_bytes > 0,
              };
            }
          }
        }

        const workers = Math.min(pending.length, newCollected.length >= 32 ? 4 : 1);
        await Promise.all(Array.from({ length: workers }, analyzePending));
        const newlyAdded = probedNew.filter((item): item is InputFileItem => item !== undefined);
        const combinedForProgramCheck = [...files, ...newlyAdded];
        const progDetection = detectProgramFolders(combinedForProgramCheck);
        const finalNewlyAdded =
          progDetection.programMediaPaths.size > 0
            ? newlyAdded.map((item) =>
                progDetection.programMediaPaths.has(item.path)
                  ? { ...item, included: false }
                  : item,
              )
            : newlyAdded;
        if (progDetection.programMediaPaths.size > 0) {
          setWantPack(true);
        }
        setFiles((prev) => [...prev, ...finalNewlyAdded]);
        setSkippedInputs([...skipped]);

      } catch (err) {
        setEntryError(parseCommandError(err).message);
      } finally {
        probingRef.current = false;
        setProbing(false);
        setProbeProgressText(null);
      }
    },
    [files, openArchiveViewer, tr],
  );

  // Global Tauri native drag-and-drop listener so drops work from any tab
  const onPathsAddedRef = useRef(handlePathsAdded);
  const probingRef = useRef(probing);
  const isRunningRef = useRef(isRunning);
  const filesLengthRef = useRef(files.length);

  useEffect(() => {
    onPathsAddedRef.current = handlePathsAdded;
  }, [handlePathsAdded]);

  useEffect(() => {
    probingRef.current = probing;
  }, [probing]);

  useEffect(() => {
    isRunningRef.current = isRunning;
  }, [isRunning]);

  useEffect(() => {
    if (!isRunning) {
      setConfirmCloseModalOpen(false);
      setClosingApp(false);
    }
  }, [isRunning]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    getCurrentWindow()
      .onCloseRequested((event) => {
        if (isRunningRef.current) {
          event.preventDefault();
          setConfirmCloseModalOpen(true);
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    filesLengthRef.current = files.length;
  }, [files.length]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;

    takeStartupCliPaths()
      .then((cliPaths) => {
        if (!disposed && cliPaths.length > 0 && !isRunningRef.current) {
          setActiveTab("entry");
          void onPathsAddedRef.current(cliPaths, true);
        }
      })
      .catch(() => {});

    onMainAddPaths((cliPaths) => {
      if (!disposed && cliPaths.length > 0) {
        if (!isRunningRef.current && !probingRef.current && !confirmationPendingRef.current) setActiveTab("entry");
        void onPathsAddedRef.current(cliPaths, true);
      }
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          if (isRunningRef.current || probingRef.current || confirmationPendingRef.current) return;
          setIsDragging(true);
        } else if (payload.type === "leave") {
          setIsDragging(false);
        } else if (payload.type === "drop") {
          setIsDragging(false);
          if (payload.paths.length === 0) return;
          if (probingRef.current || isRunningRef.current || confirmationPendingRef.current) {
            setRejectedInputs(payload.paths.length);
            return;
          }

          const paths = payload.paths;
          const isSingleArchive = paths.length === 1 && isArchivePath(paths[0]);

          if (!(isSingleArchive && filesLengthRef.current === 0)) {
            setActiveTab("entry");
          }
          void onPathsAddedRef.current(paths);
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleToggleMediaIncluded = useCallback(
    (path: string, included: boolean) => {
      if (isRunning) return;
      setFiles((prev) =>
        prev.map((item) => (item.path === path ? { ...item, included } : item)),
      );
    },
    [isRunning],
  );

  const handleSetPathsIncluded = useCallback(
    (
      paths: string[],
      included: boolean,
      originalAction?: InputFileItem["originalAction"],
    ) => {
      if (isRunning || paths.length === 0) return;
      const pathSet = new Set(paths);
      setFiles((prev) =>
        prev.map((item) =>
          pathSet.has(item.path)
            ? {
                ...item,
                included,
                ...(originalAction !== undefined ? { originalAction } : {}),
              }
            : item,
        ),
      );
    },
    [isRunning],
  );

  const dismissGifTip = useCallback(() => {
    try {
      localStorage.setItem(GIF_TIP_STORAGE_KEY, "1");
    } catch {
      // ignore storage failure
    }
    setHideGifTip(true);
  }, []);

  const dismissImageDenoiseTip = useCallback(() => {
    try {
      localStorage.setItem(IMAGE_DENOISE_TIP_STORAGE_KEY, "1");
    } catch {
      // ignore storage failure
    }
    setHideImageDenoiseTip(true);
  }, []);

  const handleMediaMultiSelectChange = useCallback(
    (active: boolean, selectedPaths: string[]) => {
      modalMultiSelectRef.current["media-modal"] = { active, selectedPaths };
    },
    [],
  );

  const handleOutputMultiSelectChange = useCallback(
    (active: boolean, selectedPaths: string[]) => {
      modalMultiSelectRef.current["output-modal"] = { active, selectedPaths };
    },
    [],
  );

  const programFolderDetection = useMemo(
    () => detectProgramFolders(files),
    [files],
  );

  function handleOriginalAction(path: string, originalAction?: InputFileItem["originalAction"]) {
    if (!isRunning) setFiles((prev) => prev.map((file) => file.path === path ? { ...file, originalAction } : file));
  }

  const handleRemovePaths = useCallback(
    (pathsToRemove: string[]) => {
      if (isRunning) return;
      const removeSet = new Set(pathsToRemove);
      setFiles((prev) => prev.filter((item) => !removeSet.has(item.path)));
      setRawMediaConfig((prev) => {
        if (!prev.fileOverrides || Object.keys(prev.fileOverrides).length === 0) return prev;
        const nextOv = { ...prev.fileOverrides };
        let changed = false;
        for (const p of pathsToRemove) {
          if (p in nextOv) {
            delete nextOv[p];
            changed = true;
          }
        }
        return changed ? { ...prev, fileOverrides: nextOv } : prev;
      });
      setOutputAdvancedConfig((prev) => {
        const detachedPaths = prev.detachedPaths.filter((path) => !removeSet.has(path));
        const fileOverrides = { ...prev.fileOverrides };
        let changed = detachedPaths.length !== prev.detachedPaths.length;
        for (const path of pathsToRemove) {
          if (path in fileOverrides) {
            delete fileOverrides[path];
            changed = true;
          }
        }
        return changed ? { ...prev, detachedPaths, fileOverrides } : prev;
      });
      setSampledArchiveRatios((prev) => {
        if (Object.keys(prev).length === 0) return prev;
        const next = { ...prev };
        let changed = false;
        for (const p of pathsToRemove) {
          if (p in next) {
            delete next[p];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    [isRunning],
  );

  const handleClearAll = useCallback(() => {
    if (isRunning) return;
    setFiles([]);
    setEstimate(null);
    setOutputAdvancedConfig(defaultOutputAdvancedConfig());
    setSampledArchiveRatios({});
    setEntryError(null);
    setSkippedInputs([]);
    setOutputError(null);
    setEntryViewState((prev) =>
      prev.selectedForRemoval.size > 0 ? { ...prev, selectedForRemoval: new Set() } : prev,
    );
    setRawMediaConfig((prev) =>
      prev.fileOverrides && Object.keys(prev.fileOverrides).length > 0
        ? { ...prev, fileOverrides: {} }
        : prev,
    );
  }, [isRunning]);

  const resetForNewBatch = useCallback(() => {
    cleanupMediaTemps().catch(() => {});
    setFiles([]);
    setSkippedInputs([]);
    setRejectedInputs(null);
    setEstimate(null);
    setOutputAdvancedConfig(defaultOutputAdvancedConfig());
    setSampledArchiveRatios({});
    setRawMediaConfig((prev) =>
      prev.fileOverrides && Object.keys(prev.fileOverrides).length > 0
        ? { ...prev, fileOverrides: {} }
        : prev,
    );
    setExecStage("idle");
    setExecResults([]);
    setFinalizeResult(null);
    setTrashFallbackPrompt(null);
    setExecError(null);
    setOutputError(null);
    setGlobalError(null);
    setCurrentMediaPath(null);
    setActiveMediaCount(0);
    setCurrentMediaPercent(0);
    setOverallMediaPercent(0);
    setMediaCompletedCount(0);
    setMediaTotalCount(0);
    setArchivePercent(0);
    setStageStartedAt(null);
    setEtaSeconds(null);
    etaTrackerRef.current = createEtaTracker();
    etaTrackedStageRef.current = null;
    setFinishedDurationSeconds(null);
    batchStartedAtRef.current = null;
    setStatusViewState(defaultStatusTabViewState());
    setActiveTab("entry");
  }, []);

  // Derived summaries
  const resolvedDefaultDir = useMemo(() => {
    const chosenDefault = defaultOutputDir.trim();
    if (chosenDefault && !isTempDirectoryPath(chosenDefault)) return chosenDefault;
    if (files.length > 0) {
      const parent = getParentDir(files[0].path);
      if (parent && !isTempDirectoryPath(parent)) {
        return joinPath(parent, "OmegaCompress_Saida");
      }
    }
    if (fallbackBrowseDir) {
      return joinPath(fallbackBrowseDir, "OmegaCompress_Saida");
    }
    return files.length > 0 ? "OmegaCompress_Saida" : "";
  }, [defaultOutputDir, files, fallbackBrowseDir]);

  const effectiveTargetDir = customTargetDir.trim() || resolvedDefaultDir;
  const usesMainArchive = outputPlan.mainPackFiles.length > 0;
  const previewFormat = resolveEffectivePackFormat(packConfig);
  const previewSingle = outputPlan.mainPackFiles.length === 1 && !(useProgressivePack && previewFormat === "zst");
  const previewInnerExt = previewSingle
    ? predictSingleFileInnerExt(outputPlan.mainPackFiles[0], mediaConfig) || null
    : null;
  const previewTarget = destinationKind === "another_folder" && effectiveTargetDir ? effectiveTargetDir : null;
  const previewKey = JSON.stringify([packConfig.archiveName, previewFormat, previewSingle, previewInnerExt, previewTarget, usesArchiveVolumes]);
  const [preview, setPreview] = useState<{ key: string; name?: string; invalid?: boolean }>();
  const currentPreview = preview?.key === previewKey ? preview : undefined;
  useEffect(() => {
    if (!usesMainArchive) return;
    let active = true;
    previewArchiveName(packConfig.archiveName, previewFormat, previewSingle, previewInnerExt, previewTarget, usesArchiveVolumes)
      .then((name) => { if (active) setPreview({ key: previewKey, name }); })
      .catch(() => { if (active) setPreview({ key: previewKey, invalid: true }); });
    return () => { active = false; };
  }, [usesMainArchive, packConfig.archiveName, previewFormat, previewSingle, previewInnerExt, previewTarget, usesArchiveVolumes, previewKey]);

  const buildDestinationMode = useCallback(
    (allowPermanentDelete: boolean): DestinationMode => {
      if (destinationKind === "rename_omega" && !outputPlan.hasAnyPack) {
        return { mode: "rename_omega" };
      }
      if (destinationKind === "replace_originals") {
        return {
          mode: "replace_originals",
          allow_permanent_delete: allowPermanentDelete,
        };
      }
      return {
        mode: "another_folder",
        target_dir: effectiveTargetDir || "OmegaCompress_Saida",
      };
    },
    [destinationKind, outputPlan.hasAnyPack, effectiveTargetDir],
  );

  const runFinalizeStep = useCallback(
    async (mergedResults: OptimizedItemResult[], sourceStamps?: Record<string, unknown>) => {
      etaTrackerRef.current = createEtaTracker();
      etaTrackedStageRef.current = "finalizing";
      setEtaSeconds(null);
      setExecStage("finalizing");
      setStageStartedAt(Date.now());
      setArchivePercent(0);
      setExecError(null);
      const mode = buildDestinationMode(false);

      const unlistenArchive = await onArchiveProgress((payload) => {
        setArchivePercent(payload.percent);
      }).catch(() => undefined);

      try {
        let res: FinalizeResult;
        const finalizableResults = mergedResults.filter((r) => r.status !== "failed");
        const emptyFinalizeResult: FinalizeResult = {
          archive_path: null,
          archive_size_bytes: null,
          archives: [],
          items: [],
          replacement_error: null,
        };
        if (outputPlan.hasMixedOutputs || outputPlan.customPacks.length > 0) {
          const resultByPath = new Map(finalizableResults.map((r) => [r.originalPath, r]));
          const looseResults = outputPlan.separateFiles
            .map((f) => resultByPath.get(f.path))
            .filter((r): r is OptimizedItemResult => Boolean(r));
          const archiveGroups: ArchiveGroupFinalizeSpec[] = [];
          if (outputPlan.mainPackFiles.length > 0) {
            const mainItems = outputPlan.mainPackFiles
              .map((f) => resultByPath.get(f.path))
              .filter((r): r is OptimizedItemResult => Boolean(r));
            if (mainItems.length > 0) {
              archiveGroups.push({ items: mainItems, packConfig });
            }
          }
          for (const group of outputPlan.customPacks) {
            const groupItems = group.files
              .map((f) => resultByPath.get(f.path))
              .filter((r): r is OptimizedItemResult => Boolean(r));
            if (groupItems.length > 0) {
              archiveGroups.push({
                items: groupItems,
                packConfig: buildCustomPackConfig(packConfig, group),
              });
            }
          }
          res =
            looseResults.length === 0 && archiveGroups.length === 0
              ? emptyFinalizeResult
              : await finalizeBatchOutput(
                  looseResults,
                  null,
                  mode,
                  systemThreads,
                  sourceStamps,
                  archiveGroups,
                );
        } else {
          res =
            finalizableResults.length === 0
              ? emptyFinalizeResult
              : await finalizeBatchOutput(
                  finalizableResults,
                  outputPlan.hasAnyPack ? packConfig : null,
                  mode,
                  systemThreads,
                  sourceStamps,
                );
        }
        setFinalizeResult(res);
        const pendingTrashItems = res.items
          .filter((it) => it.trash_unavailable && it.recovery_path)
          .map((it) => ({
            original_path: it.original_path,
            final_path: it.final_path,
            recovery_path: it.recovery_path!,
          }));
        if (pendingTrashItems.length > 0) {
          setTrashFallbackPrompt({ items: pendingTrashItems, sourceStamps });
        }
        if (res.replacement_error) {
          appendFrontendErrorLog("pipeline::replace_originals", res.replacement_error).catch(() => {});
        }
        if (batchStartedAtRef.current != null) {
          setFinishedDurationSeconds(
            Math.max(1, Math.floor((Date.now() - batchStartedAtRef.current) / 1000)),
          );
        }
        setExecStage("done");
        cleanupMediaTemps().catch(() => {});
      } catch (err) {
        const parsed = parseCommandError(err);
        if (parsed.code === "Cancelled" || cancelRequested.current) {
          setExecStage("cancelled");
          cleanupMediaTemps().catch(() => {});
        } else {
          setExecStage("error");
          setExecError(parsed.message);
          appendFrontendErrorLog("pipeline::finalize", parsed.message).catch(() => {});
        }
      } finally {
        unlistenArchive?.();
      }
    },
    [buildDestinationMode, outputPlan, packConfig, systemThreads],
  );

  const verifyRequestedMetadata = useCallback(async (
    file: InputFileItem, result: OptimizedItemResult, config = mediaConfig, requireClean = requireCleanMetadata,
  ) => {
    const action = mediaAction(file, config);
    if (action !== "convert" && action !== "metadata") return false;
    if (action === "metadata" && result.status !== "optimized") {
      result.warning = tr("Alteração de metadados não aplicada. O original foi preservado.", "Metadata change failed. The original was preserved.");
      return true;
    }

    const category = file.probe.category === "Image" ? "image" : file.probe.category === "Audio" ? "audio" : "video";
    const override = action === "convert" ? config.fileOverrides?.[file.path]?.[category] : undefined;
    const options = { ...config[category], ...override };
    if (!options.stripMetadata || (action === "convert" && !options.enabled)) return false;
    if (result.status !== "optimized") {
      result.warning = [result.warning, tr(
        "Remoção de metadados não aplicada. O arquivo original ainda contém os dados que tinha antes.",
        "Metadata removal was not applied. The original still contains its previous data.",
      )].filter(Boolean).join(" ");
      return requireClean;
    }

    if (requireClean) {
      const overrides = action === "metadata" || config.mode === "advanced"
        ? Object.fromEntries(Object.entries(options.metadataOverrides ?? {}).filter(([, value]) => value?.trim()).map(([key, value]) => [key, value.trim()]))
        : {};
      const clean = await verifyOutputMetadata(result.outputPath, overrides).catch(() => false);
      if (!clean) {
        result.warning = tr("A verificação encontrou metadados ou não conseguiu ler a saída.", "Verification detected metadata or could not read the output.");
        return true;
      }
      result.metadataStatus = "verified";
    } else {
      result.metadataStatus = "requested";
    }
    return false;
  }, [mediaConfig, requireCleanMetadata, tr]);

  const runProgressiveZip = useCallback(async (operation: "start" | "resume" | "partial") => {
    if (isRunningRef.current || probingRef.current) return;
    isRunningRef.current = true;
    cancelRequested.current = false;
    const now = Date.now();
    batchStartedAtRef.current = now;
    setProgressiveZipRunning(true);
    setCompletionNoticeDismissed(false);
    setBatchPacked(true);
    setActiveTab("status");
    setExecStage(operation === "partial" ? "finalizing" : "media");
    setExecResults([]);
    setFinalizeResult(null);
    setTrashFallbackPrompt(null);
    setExecError(null);
    setGlobalError(null);
    setOutputError(null);
    setFinishedDurationSeconds(null);
    setStageStartedAt(now);
    setCurrentMediaPath(null);
    setCurrentMediaPercent(0);
    setActiveMediaCount(0);
    setMediaCompletedCount(0);
    setMediaTotalCount(0);
    setOverallMediaPercent(0);
    setArchivePercent(0);
    setEtaSeconds(null);

    const results: OptimizedItemResult[] = [];
    const published: FinalizeResult["items"] = [];
    const unlisten = await onMediaProgress((event) => {
      setCurrentMediaPercent(event.percent);
    }).catch(() => undefined);
    let terminal: "done" | "cancelled" | "error" = "done";
    try {
      if (operation !== "partial") {
        const job = operation === "resume"
          ? await resumeProgressiveZip()
          : await beginProgressiveZip({ files: outputFiles, mediaConfig, requireCleanMetadata }, packConfig, systemThreads);
        const { workflow, remaining } = job;
        const byPath = new Map(workflow.files.map((file) => [file.path, file]));
        setMediaTotalCount(remaining.length);
        for (const [index, path] of remaining.entries()) {
          if (cancelRequested.current) break;
          const file = byPath.get(path);
          if (!file) throw new Error(tr("Arquivo ausente no registro do lote.", "File missing from the batch record."));
          setCurrentMediaPath(path);
          setCurrentMediaPercent(0);
          setActiveMediaCount(1);
          const action = mediaAction(file, workflow.mediaConfig);
          const needsMedia = action === "convert" || action === "metadata";
          let result: OptimizedItemResult;
          if (needsMedia) {
            const outcome = await optimizeMediaBatch([file], workflow.mediaConfig, gpuEncoders, lang, job.temporary_dir);
            if (outcome.cancelled) {
              cancelRequested.current = true;
              break;
            }
            if (!outcome.results[0]) throw new Error(tr("Arquivo sem resultado de processamento.", "File has no processing result."));
            result = outcome.results[0];
            results.push(result);
            if (result.status === "failed" ||
                await verifyRequestedMetadata(file, result, workflow.mediaConfig, workflow.requireCleanMetadata)) {
              throw new Error(result.errorDetail || result.warning || tr("O original foi preservado após uma falha.", "The original was preserved after a failure."));
            }
          } else {
            result = {
              originalPath: path, relativePath: file.relativePath, outputPath: path, category: file.probe.category,
              originalBytes: file.probe.size_bytes, outputBytes: file.probe.size_bytes, savedBytes: 0, savedPercent: 0,
              status: "passthrough", badge: tr("Incluído no pacote", "Included in archive"),
            };
            results.push(result);
          }
          if (cancelRequested.current) break;
          const saved = await appendProgressiveZip(path, result.status === "optimized" ? result.outputPath : null);
          published.push(saved);
          setExecResults([...results]);
          setMediaCompletedCount(index + 1);
          setOverallMediaPercent((index + 1) / remaining.length * 100);
          if (saved.status !== "original_deleted" && !cancelRequested.current) {
            throw new Error(saved.recovery_path
              ? tr(`Original preservado em ${saved.recovery_path}`, `Original preserved at ${saved.recovery_path}`)
              : tr("Arquivo incluído no pacote, mas o original não pôde ser excluído.", "File was added to the archive, but its original could not be deleted."));
          }
        }
      }
      if (cancelRequested.current) terminal = "cancelled";
      else {
        setExecStage("finalizing");
        const final = await finishProgressiveZip();
        const byPath = new Map(published.map((item) => [item.original_path, item]));
        setFinalizeResult({ ...final, items: final.items.map((item) => byPath.get(item.original_path) ?? item) });
        setArchivePercent(100);
      }
    } catch (error) {
      const parsed = parseCommandError(error);
      terminal = cancelRequested.current || parsed.code === "Cancelled" ? "cancelled" : "error";
      if (terminal === "error") setExecError(parsed.message);
    } finally {
      unlisten?.();
      setExecResults([...results]);
      setActiveMediaCount(0);
      setFinishedDurationSeconds(Math.max(1, Math.floor((Date.now() - now) / 1000)));
      await cleanupMediaTemps().catch(() => {});
      await getProgressiveZip().then(setPendingZip).catch((error) => setGlobalError(parseCommandError(error).message));
      setProgressiveZipRunning(false);
      setExecStage(terminal);
    }
  }, [gpuEncoders, lang, mediaConfig, outputFiles, packConfig, requireCleanMetadata, systemThreads, tr, verifyRequestedMetadata]);

  const executeUnifiedPipeline = useCallback(async () => {
    if (outputFiles.length === 0 || isRunningRef.current || probingRef.current) return;
    if (useProgressivePack) {
      await runProgressiveZip("start");
      return;
    }
    isRunningRef.current = true;
    cancelRequested.current = false;
    setCompletionNoticeDismissed(false);
    setBatchPacked(outputPlan.hasAnyPack);
    setActiveTab("status");
    setExecResults([]);
    setFinalizeResult(null);
    setTrashFallbackPrompt(null);
    setExecError(null);
    setGlobalError(null);
    setOutputError(null);
    setCurrentMediaPath(null);
    setActiveMediaCount(0);
    setCurrentMediaPercent(0);
    setOverallMediaPercent(0);
    setMediaCompletedCount(0);
    setMediaTotalCount(checkedMediaItems.length);
    setArchivePercent(0);
    setEtaSeconds(null);
    etaTrackerRef.current = createEtaTracker();
    etaTrackedStageRef.current = null;
    const now = Date.now();
    batchStartedAtRef.current = now;
    setFinishedDurationSeconds(null);

    let mediaOutcomeResults: OptimizedItemResult[] = [];
    let wasCancelled = false;
    let sourceStamps: Record<string, unknown> | undefined;
    if (destinationKind === "replace_originals") {
      setExecStage("media");
      try {
        sourceStamps = await snapshotBatchSources(outputFiles.map((file) => file.path));
        if (cancelRequested.current) {
          setExecStage("cancelled");
          return;
        }
      } catch (err) {
        setExecStage("error");
        setExecError(parseCommandError(err).message);
        return;
      }
    }

    if (deleteImmediately && checkedMediaItems.length === 0) {
      setExecStage("done");
      return;
    }

    if (checkedMediaItems.length > 0) {
      etaTrackedStageRef.current = "media";
      setExecStage("media");
      setStageStartedAt(now);

      const weightByPath = new Map<string, number>();
      const progressByPath = new Map<string, number>();
      let totalWeight = 0;
      let cpuAv1Weight = 0;
      let hasCpuAv1TwoPass = false;
      for (const item of checkedMediaItems) {
        if (mediaAction(item, mediaConfig) === "metadata") {
          const weight = Math.max(1, item.probe.size_bytes / (50 * 1024 * 1024));
          weightByPath.set(item.path, weight);
          progressByPath.set(item.path, 0);
          totalWeight += weight;
          continue;
        }
        const itemOv = mediaConfig.fileOverrides?.[item.path]?.video;
        const itemRateMode = itemOv?.rateMode ?? mediaConfig.video.rateMode;
        const itemFamily = itemOv?.codecFamily ?? mediaConfig.video.codecFamily;
        const itemPreferGpu = itemOv?.preferGpu ?? mediaConfig.video.preferGpu;
        const itemUsesGpu =
          itemFamily !== "vp9" &&
          itemPreferGpu &&
          matchingGpuEncoders(gpuEncoders, itemFamily).length > 0;
        const twoPassVideo =
          mediaConfig.mode === "advanced" && itemRateMode === "vbr" && (itemOv?.multipass ?? mediaConfig.video.multipass) && !itemUsesGpu;
        let videoCtx: VideoWeightContext | undefined;
        let imageCtx: ImageWeightContext | undefined;
        if (item.probe.category === "Video") {
          const dims = probeMediaDimensions(item.probe);
          const itemScaleMode = itemOv?.scaleMode ?? mediaConfig.video.scaleMode;
          const outLong = effectiveVideoLongSide(
            dims?.longSide,
            itemScaleMode,
            Boolean(mediaConfig.allowUpscale),
          );
          const scaleRatio = dims && dims.longSide > 0 ? outLong / dims.longSide : 1;
          const effWidth = dims ? Math.round(dims.width * scaleRatio) : outLong;
          const effHeight = dims ? Math.round(dims.height * scaleRatio) : Math.round((outLong * 9) / 16);
          const srcFps = probeVideoFps(item.probe) ?? 30;
          const itemMaxFps = itemOv?.maxFps !== undefined ? itemOv.maxFps : mediaConfig.video.maxFps;
          const effFps = itemMaxFps != null ? Math.min(srcFps, itemMaxFps) : srcFps;
          const itemTier = itemOv?.tier ?? mediaConfig.video.tier;
          const effPreset =
            mediaConfig.mode === "advanced"
              ? (itemOv?.preset ?? mediaConfig.video.preset)
              : itemFamily === "av1" && !itemUsesGpu
                ? (outLong > 0 && outLong < 1760 ? 5 : 6)
                : itemFamily === "vp9"
                  ? (itemTier === "high" ? 4 : 3)
                  : 7;
          videoCtx = {
            durationS: item.probe.duration_s,
            width: effWidth,
            height: effHeight,
            fps: effFps,
            codecFamily: itemFamily,
            preset: effPreset,
          };
        } else if (item.probe.category === "Image") {
          const imgOv = mediaConfig.fileOverrides?.[item.path]?.image;
          const effImg = { ...mediaConfig.image, ...imgOv };
          const dims = probeMediaDimensions(item.probe);
          const vStream = primaryVideoStream(item.probe);
          const imgCodec = effImg.codec ?? (effImg.useLegacyWebp ? "webp" : "avif");
          imageCtx = {
            width: dims?.width ?? null,
            height: dims?.height ?? null,
            isAnimated: isAnimatedImageItem(item),
            frameCount: vStream?.nb_frames ?? null,
            codec: imgCodec,
            speed: mediaConfig.mode === "advanced" ? (effImg.speed ?? 6) : 6,
            lossless:
              mediaConfig.mode === "advanced" &&
              (Boolean(effImg.avifLossless) || (effImg.quality ?? 0) >= 100),
          };
        }
        const w = estimateMediaItemWeight(
          item.probe.category,
          item.probe.size_bytes,
          itemUsesGpu,
          twoPassVideo,
          videoCtx,
          imageCtx,
        );
        weightByPath.set(item.path, w);
        progressByPath.set(item.path, 0);
        totalWeight += w;
        if (item.probe.category === "Video" && itemFamily === "av1" && !itemUsesGpu &&
            (itemOv?.enabled ?? mediaConfig.video.enabled)) {
          cpuAv1Weight += w;
          hasCpuAv1TwoPass ||= twoPassVideo;
        }
      }
      const cpuAv1Share = totalWeight > 0 ? cpuAv1Weight / totalWeight : 0;
      // In a batch the first file may be faster. For a single two-pass AV1,
      // move part of the startup reserve to the middle of the encode.
      const twoPassReserve = checkedMediaItems.length === 1 && hasCpuAv1TwoPass ? 0.04 : 0;
      const batchReserve = checkedMediaItems.length > 1 ? 0.07 * cpuAv1Share : 0;
      etaTrackerRef.current = createEtaTracker(
        0.08 * cpuAv1Share - twoPassReserve,
        batchReserve + twoPassReserve,
      );
      etaTrackedStageRef.current = "media";

      // An item is active once it reports progress and leaves the set at 100%.
      const active = new Map<string, number>();
      const unlistenMedia = await onMediaProgress((payload) => {
        if (!weightByPath.has(payload.path)) return;
        const pct = Math.min(100, Math.max(0, payload.percent));
        progressByPath.set(payload.path, pct);
        if (pct >= 100) active.delete(payload.path);
        else active.set(payload.path, pct);

        const firstActive = active.entries().next().value;
        setActiveMediaCount(active.size);
        setCurrentMediaPath(firstActive?.[0] ?? payload.path);
        setCurrentMediaPercent(firstActive?.[1] ?? pct);
        setMediaCompletedCount([...progressByPath.values()].filter((progress) => progress >= 100).length);
        setOverallMediaPercent(computeWeightedProgress(progressByPath, weightByPath, totalWeight));
      }).catch(() => undefined);

      try {
        if (cancelRequested.current) {
          setExecStage("cancelled");
          return;
        }
        if (deleteImmediately) {
          const completed: FinalizeResult = {
            archive_path: null,
            archive_size_bytes: null,
            archives: [],
            items: [],
            replacement_error: null,
          };
          for (const file of checkedMediaItems) {
            if (cancelRequested.current) break;
            const outcome = await optimizeMediaBatch([file], mediaConfig, gpuEncoders, lang);
            if (outcome.cancelled || cancelRequested.current) {
              wasCancelled = true;
              break;
            }
            const [result] = outcome.results;
            if (!result) throw new Error(tr("O processamento não devolveu um resultado.", "Processing did not return a result."));
            mediaOutcomeResults.push(result);
            const blocked = await verifyRequestedMetadata(file, result);
            setExecResults([...mediaOutcomeResults]);
            if (cancelRequested.current) break;
            if (blocked) throw new Error(tr("Verifique os metadados do arquivo sinalizado.", "Check the metadata of the flagged file."));
            if (result.status !== "optimized") continue;

            const published = await finalizeBatchOutput(
              [result], null, { mode: "replace_originals", allow_permanent_delete: false },
              systemThreads, sourceStamps, undefined, true,
            );
            completed.items.push(...published.items);
            completed.replacement_error = published.replacement_error;
            setFinalizeResult({ ...completed, items: [...completed.items] });
            if (published.replacement_error) throw new Error(published.replacement_error);
          }
          setFinishedDurationSeconds(Math.max(1, Math.floor((Date.now() - now) / 1000)));
          setExecStage(wasCancelled || cancelRequested.current ? "cancelled" : "done");
          return;
        }

        const outcome = await optimizeMediaBatch(
          checkedMediaItems,
          mediaConfig,
          gpuEncoders,
          lang,
        );
        mediaOutcomeResults = outcome.results;
        wasCancelled = outcome.cancelled;
        if (!outcome.cancelled) {
          setMediaCompletedCount(checkedMediaItems.length);
          setOverallMediaPercent(100);
        }
      } catch (err) {
        const parsed = parseCommandError(err);
        const cancelled = cancelRequested.current || parsed.code === "Cancelled";
        setExecStage(cancelled ? "cancelled" : "error");
        if (!cancelled) {
          setExecError(parsed.message);
          appendFrontendErrorLog("pipeline::media", parsed.message).catch(() => {});
        }
        return;
      } finally {
        unlistenMedia?.();
        if (deleteImmediately) cleanupMediaTemps().catch(() => {});
      }
    }

    const mediaByPath = new Map(mediaOutcomeResults.map((r) => [r.originalPath, r]));
    const mergedResults: OptimizedItemResult[] = outputFiles.map((file) => {
      const found = mediaByPath.get(file.path);
      if (found) return found;

      if (file.probe.category === "Other") {
        return {
          originalPath: file.path,
          relativePath: file.relativePath,
          outputPath: file.path,
          category: "Other",
          originalBytes: file.probe.size_bytes,
          outputBytes: file.probe.size_bytes,
          savedBytes: 0,
          savedPercent: 0,
          status: "document_included",
          badge: outputPlan.effectivePackByPath.has(file.path)
            ? tr("Incluído no pacote", "Included in archive")
            : tr("Copiado sem alteração", "Copied without changes"),
        };
      }

      return {
        originalPath: file.path,
        relativePath: file.relativePath,
        outputPath: file.path,
        category: file.probe.category,
        originalBytes: file.probe.size_bytes,
        outputBytes: file.probe.size_bytes,
        savedBytes: 0,
        savedPercent: 0,
        status: "passthrough",
        badge: tr("Original mantido", "Original kept"),
      };
    });

    if (wasCancelled || cancelRequested.current) {
      setExecResults(mergedResults);
      setExecStage("cancelled");
      cleanupMediaTemps().catch(() => {});
      return;
    }

    let metadataBlocked = false;
    for (const [index, file] of outputFiles.entries()) {
      if (cancelRequested.current) break;
      metadataBlocked = await verifyRequestedMetadata(file, mergedResults[index]) || metadataBlocked;
    }
    setExecResults([...mergedResults]);
    if (cancelRequested.current) {
      setExecStage("cancelled");
      cleanupMediaTemps().catch(() => {});
      return;
    }
    if (metadataBlocked) {
      setExecStage("error");
      setExecError(tr("Lote retido pela verificação de metadados. Consulte os arquivos marcados.", "Metadata verification blocked the batch. Review the flagged files."));
      cleanupMediaTemps().catch(() => {});
      return;
    }
    await runFinalizeStep(mergedResults, sourceStamps);
  }, [outputFiles, checkedMediaItems, mediaConfig, gpuEncoders, outputPlan.hasAnyPack, outputPlan.effectivePackByPath, destinationKind, deleteImmediately, useProgressivePack, systemThreads, verifyRequestedMetadata, runFinalizeStep, runProgressiveZip, lang, tr]);

  const handleRequestStart = useCallback(() => {
    if (outputFiles.length === 0 || probing || isRunning || confirmationPendingRef.current ||
        (usesMainArchive && !currentPreview?.name)) return;

    if (outputPlan.validationError) {
      setActiveTab("output");
      setOutputError(tr(outputPlan.validationError.pt, outputPlan.validationError.en));
      return;
    }

    setOutputError(null);

    if (mp3TrackReductionCount > 0 || (!hideLossyWarning &&
        checkedMediaItems.some((file) => mediaAction(file, mediaConfig) === "convert"))) {
      confirmationPendingRef.current = true;
      setLossyModalOpen(true);
      return;
    }

    if (destinationKind === "replace_originals") {
      confirmationPendingRef.current = true;
      setConfirmReplaceModalOpen(true);
      return;
    }

    executeUnifiedPipeline();
  }, [
    outputFiles.length,
    probing,
    isRunning,
    usesMainArchive,
    currentPreview?.name,
    outputPlan.validationError,
    checkedMediaItems,
    mediaConfig,
    hideLossyWarning,
    mp3TrackReductionCount,
    destinationKind,
    executeUnifiedPipeline,
    tr,
  ]);

  const handleOpenFolder = useCallback(async (dirPath: string) => {
    setGlobalError(null);
    try {
      await openFolderInExplorer(dirPath);
    } catch (err) {
      const msg = parseCommandError(err).message;
      setExecError(msg);
      setGlobalError(msg);
    }
  }, []);

  const footerActionLabels = {
    media: tr("Configurar Mídia", "Configure Media"),
    configureOutput: tr("Configurar Saída", "Configure Output"),
    chooseOutput: tr("Escolher Saída", "Choose Output"),
    start: tr("Iniciar Processamento", "Start Processing"),
  };
  const entryActionGoesToMedia = files.length === 0 || checkedMediaItems.length > 0;
  const footerActionLabel = activeTab === "entry"
    ? (entryActionGoesToMedia ? footerActionLabels.media : footerActionLabels.configureOutput)
    : activeTab === "media" ? footerActionLabels.chooseOutput : footerActionLabels.start;
  const footerActionSizing = "inline-flex items-center gap-2 whitespace-nowrap px-4 py-2.5 text-sm font-bold xl:px-6 xl:py-3 xl:text-base";
  const showBottomBar =
    activeTab === "entry" || activeTab === "media" || activeTab === "output";

  const startBlockReason = files.length === 0 ? tr("Adicione arquivos à fila.", "Add files to the queue.")
    : outputFiles.length === 0 ? tr("Selecione pelo menos um arquivo para converter ou copiar.", "Select at least one file to convert or copy.")
    : probing ? tr("Aguarde a análise dos arquivos.", "Wait for the file scan.")
    : isRunning ? tr("Já existe um lote em andamento.", "A batch is already running.")
    : outputPlan.validationError ? tr(outputPlan.validationError.pt, outputPlan.validationError.en)
    : usesMainArchive && !currentPreview?.name ? tr("Informe um nome válido para o pacote.", "Enter a valid archive name.")
    : null;
  const canStart = startBlockReason === null;

  const totalEntryBytes = useMemo(
    () => outputFiles.reduce((acc, f) => acc + f.probe.size_bytes, 0),
    [outputFiles],
  );
  const totalQueuedBytes = useMemo(
    () => files.reduce((acc, file) => acc + file.probe.size_bytes, 0),
    [files],
  );
  const ignoredFileCount = files.length - outputFiles.length;
  const ignoredBytes = totalQueuedBytes - totalEntryBytes;

  const completionOutputDir = useMemo(() => {
    const firstArchive = finalizeResult?.archives?.[0]?.path ?? finalizeResult?.archive_path;
    if (firstArchive) {
      return getParentDir(firstArchive);
    }
    const firstFinal = finalizeResult?.items.find((i) => i.final_path)?.final_path;
    if (firstFinal) return getParentDir(firstFinal);
    return null;
  }, [finalizeResult]);

  const failedCount = execResults.filter((item) => item.status === "failed").length;
  const completedWithFailures = failedCount > 0 || Boolean(finalizeResult?.replacement_error);
  const completionLabel = completedWithFailures
    ? tr("Concluído com falhas", "Completed with issues")
    : tr("Concluído", "Done");
  const batchAnnouncement = {
    idle: "",
    media: tr("Otimizando mídias", "Optimizing media"),
    finalizing: tr("Gravando a saída do lote", "Saving batch output"),
    done: completionLabel,
    cancelled: tr("Processamento cancelado", "Processing cancelled"),
    error: tr("Processamento interrompido", "Processing interrupted"),
  }[execStage];

  const completionSavedPct = useMemo(() => {
    const orig = execResults.reduce((acc, r) => acc + r.originalBytes, 0);
    if (orig <= 0) return 0;
    const archives = finalizeResult?.archives ?? [];
    if (archives.length > 0 && finalizeResult) {
      const archivePathSet = new Set(archives.map((a) => a.path));
      const archiveBytes = archives.reduce((acc, a) => acc + a.size_bytes, 0);
      const finalByOrig = new Map(finalizeResult.items.map((it) => [it.original_path, it]));
      const looseBytes = execResults.reduce((acc, r) => {
        const fin = finalByOrig.get(r.originalPath);
        if (fin && archivePathSet.has(fin.final_path)) return acc;
        return acc + (r.outputBytes > 0 ? r.outputBytes : r.originalBytes);
      }, 0);
      return ((orig - (archiveBytes + looseBytes)) / orig) * 100;
    }
    const finalBytes =
      finalizeResult?.archive_size_bytes != null
        ? finalizeResult.archive_size_bytes
        : execResults.reduce((acc, r) => acc + r.outputBytes, 0);
    return ((orig - finalBytes) / orig) * 100;
  }, [finalizeResult, execResults]);

  const finalOutputEstimate = useMemo(
    () =>
      estimateFinalOutputRange(
        outputFiles,
        mediaConfig,
        estimate,
        outputPlan.hasAnyPack,
        packConfig,
        outputPlan.effectivePackByPath,
        sampledArchiveRatios,
      ),
    [outputFiles, mediaConfig, estimate, outputPlan.hasAnyPack, packConfig, outputPlan.effectivePackByPath, sampledArchiveRatios],
  );
  const estMin = finalOutputEstimate.minBytes;
  const estMax = finalOutputEstimate.maxBytes;
  const estOrig = finalOutputEstimate.origBytes;
  const estimatedNoSavings = hasNoEstimatedSavings(estOrig, estMin);
  const estimatedSavingsLabel = estimatedNoSavings && estMin <= estOrig
    ? tr("sem ganho previsto", "no estimated savings")
    : estMin === estMax ? formatPercentSaved(estOrig, estMin)
    : `${formatPercentSaved(estOrig, estMin)}${tr(" a ", " to ")}${formatPercentSaved(estOrig, estMax)}`;

  const sampleCapabilities = useMemo(() => {
    const estByPath = new Map(estimate?.items.map((it) => [it.path, it]) ?? []);
    let mediaNeedSampleCount = 0;
    let archiveNeedSampleCount = 0;
    let allArchivesSampled = true;
    for (const f of outputFiles) {
      const act = mediaAction(f, mediaConfig);
      const it = estByPath.get(f.path);
      if (act === "convert" && (!it || (!it.passthrough && !it.is_exact_vbr))) {
        mediaNeedSampleCount += 1;
      }
      const packSpec = outputPlan.effectivePackByPath.get(f.path);
      if (packSpec && (act !== "convert" || Boolean(it?.passthrough))) {
        archiveNeedSampleCount += 1;
        const specKey = `${packSpec.format}:${packSpec.level}`;
        if (sampledArchiveRatios[f.path]?.specKey !== specKey) {
          allArchivesSampled = false;
        }
      }
    }
    const canSampleAnything = mediaNeedSampleCount > 0 || archiveNeedSampleCount > 0;
    const mediaSampleDone = mediaNeedSampleCount === 0 || Boolean(estimate?.is_sampled);
    const archiveSampleDone = archiveNeedSampleCount === 0 || allArchivesSampled;
    return {
      canSampleAnything,
      allSampled: canSampleAnything && mediaSampleDone && archiveSampleDone,
    };
  }, [outputFiles, mediaConfig, estimate, outputPlan.effectivePackByPath, sampledArchiveRatios]);


  const activeStagePercent =
    execStage === "media" ? overallMediaPercent : archivePercent;

  useEffect(() => {
    if (execStage !== "media" && execStage !== "finalizing") {
      etaTrackerRef.current = createEtaTracker();
      etaTrackedStageRef.current = null;
      setEtaSeconds(null);
      return;
    }

    if (etaTrackedStageRef.current !== execStage) {
      etaTrackerRef.current = createEtaTracker();
      etaTrackedStageRef.current = execStage;
      setEtaSeconds(null);
    }

    const nowMs = Date.now();
    recordProgressSample(etaTrackerRef.current, activeStagePercent, nowMs);
    setEtaSeconds(computeEtaSeconds(etaTrackerRef.current, nowMs));
  }, [execStage, activeStagePercent]);

  useEffect(() => {
    if (execStage !== "media" && execStage !== "finalizing") return;
    const id = window.setInterval(() => {
      setEtaSeconds(computeEtaSeconds(etaTrackerRef.current, Date.now()));
    }, 1000);
    return () => window.clearInterval(id);
  }, [execStage]);

  const tabs: { id: AppTab; label: string }[] = [
    { id: "entry", label: tr(`Entrada (${files.length})`, `Input (${files.length})`) },
    { id: "media", label: tr("Mídia", "Media") },
    { id: "output", label: tr("Saída e Compactação", "Output & Packaging") },
    {
      id: "status",
      label:
        execStage === "done"
          ? completedWithFailures
            ? tr("Status / Resultado ⚠", "Status / Results ⚠")
            : tr("Status / Resultado ✓", "Status / Results ✓")
          : tr("Status / Resultado", "Status / Results"),
    },
    { id: "settings", label: tr("Configurações", "Settings") },
    { id: "about", label: tr("Sobre", "About") },
  ];

  return (
    <div className="app-workspace h-dvh flex flex-col overflow-clip bg-slate-50 text-slate-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Global Drag Overlay when dragging over a non-entry tab */}
      {isDragging && activeTab !== "entry" && (
        <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center bg-emerald-950/55 backdrop-blur-xs p-6">
          <div className="rounded-3xl border-2 border-dashed border-emerald-400 bg-zinc-900/95 px-8 py-6 text-center shadow-2xl space-y-2 max-w-md">
            <Upload className="w-10 h-10 text-emerald-400 mx-auto" />
            <div className="text-lg font-bold text-white">
              {tr("Solte aqui para adicionar arquivos à fila", "Drop here to add files to the queue")}
            </div>
            <p className="text-xs text-zinc-300">
              {tr(
                "Você será levado automaticamente para a aba Entrada após soltar os arquivos.",
                "You will be automatically taken to the Input tab after dropping files.",
              )}
            </p>
          </div>
        </div>
      )}

      {/* Top Bar + Always-Visible Navigation Tabs */}
      <header className="relative shrink-0 z-30 border-b border-slate-200 dark:border-zinc-800/90 bg-paper/90 dark:bg-zinc-950/90 backdrop-blur-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-3 pb-2 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="p-1 rounded-xl bg-zinc-900 border border-zinc-800 shadow-xs">
                <img
                  src="/logo-icon.png"
                  alt="OmegaCompress"
                  className="w-8 h-8 object-contain"
                />
              </div>
              <span className="font-bold tracking-tight text-base">OmegaCompress</span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 ml-auto">
              {probing && (
                <button
                  type="button"
                  onClick={() => setActiveTab("entry")}
                  aria-label={tr(`Analisando arquivos, ${probePercent}%`, `Analyzing files, ${probePercent}%`)}
                  className="inline-flex w-[5rem] shrink-0 items-center justify-center gap-1.5 px-2 py-1 rounded-full text-xs font-bold tabular-nums bg-sky-500/15 text-sky-700 dark:text-sky-300 cursor-pointer"
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  <span>{probePercent}%</span>
                </button>
              )}

              {isRunning && activeTab !== "status" && (
                <button
                  type="button"
                  onClick={() => setActiveTab("status")}
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 cursor-pointer animate-pulse"
                >
                  {tr("Processando em andamento · Ver Status", "Processing in progress · View Status")}
                </button>
              )}

              {execStage === "done" && !completionNoticeDismissed && activeTab !== "status" && (
                <div className={`flex flex-wrap items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-xl border text-xs ${
                  completedWithFailures
                    ? "bg-amber-500/15 border-amber-500/35 text-amber-800 dark:text-amber-300"
                    : "bg-emerald-500/15 border-emerald-500/35 text-emerald-800 dark:text-emerald-300"
                }`}>
                  {completedWithFailures
                    ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    : <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                  <span className="font-bold">
                    {completionLabel}{failedCount > 0 && ` (${failedCount})`}
                  </span>
                  {!completedWithFailures && completionSavedPct > 0.1 && (
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      (-{completionSavedPct.toFixed(1)}%)
                    </span>
                  )}
                  {completionOutputDir && (
                    <HoverTooltip content={tr("Abrir pasta de saída", "Open output folder")}>
                      <button
                        type="button"
                        onClick={() => handleOpenFolder(completionOutputDir)}
                        aria-label={tr("Abrir pasta de saída", "Open output folder")}
                        className="inline-flex items-center justify-center p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                      </button>
                    </HoverTooltip>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTab("status")}
                    className="px-2 py-1 rounded-lg bg-paper/80 dark:bg-zinc-900/90 hover:bg-paper dark:hover:bg-zinc-800 text-emerald-700 dark:text-emerald-300 font-semibold border border-emerald-500/30 transition cursor-pointer"
                  >
                    {tr("Ver Resultado", "Results")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompletionNoticeDismissed(true)}
                    aria-label={tr("Fechar aviso", "Dismiss notice")}
                    title={tr("Fechar aviso", "Dismiss notice")}
                    className="p-1 rounded-lg text-emerald-700/80 dark:text-emerald-300/80 hover:text-emerald-900 dark:hover:text-emerald-100 hover:bg-emerald-500/15 transition cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <button
                type="button"
                data-action-btn="viewer"
                onClick={() => openArchiveViewer(null, null)}
                onPointerEnter={(e) => {
                  if (e.pointerType === "touch") return;
                  clearViewerHoverTimer();
                  viewerHoverTimerRef.current = window.setTimeout(() => {
                    viewerHoverTimerRef.current = null;
                    setViewerBtnHovered(true);
                  }, HEADER_ACTION_HOVER_DELAY_MS);
                }}
                onPointerLeave={() => {
                  clearViewerHoverTimer();
                  setViewerBtnHovered(false);
                }}
                onPointerCancel={() => {
                  clearViewerHoverTimer();
                  setViewerBtnHovered(false);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 transition cursor-pointer"
                title={tr(
                  "Abrir o Visualizador de Pacotes e Mídias em uma janela separada",
                  "Open Archive & File Viewer in a separate window",
                )}
              >
                <HeaderActionIcon
                  variant="viewer"
                  animate={viewerBtnHovered}
                  className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400"
                />
                {tr("Visualizador de Pacotes", "Archive Viewer")}
              </button>

              <ModeSwitch
                mode={modeExitTab ? "basic" : appMode}
                onChange={handleChangeAppMode}
                size="sm"
                disabled={isRunning}
              />
              {settingsChanged ? (
                <HoverTooltip content={resetSettingsLabel} className="shrink-0">
                  <button
                    type="button"
                    aria-label={resetSettingsLabel}
                    disabled={resetBlocked}
                    onClick={requestResetSettings}
                    className="inline-flex size-[34px] items-center justify-center rounded-xl border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <RotateCcw
                      key={globalResetSpinTick}
                      className={globalResetSpinning ? "size-4 reset-icon-spin text-emerald-500" : "size-4"}
                      aria-hidden="true"
                    />
                  </button>
                </HoverTooltip>
              ) : globalResetSpinning ? (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  className="pointer-events-none reset-btn-exit inline-flex size-[34px] shrink-0 items-center justify-center rounded-xl border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 text-emerald-500"
                >
                  <RotateCcw
                    key={globalResetSpinTick}
                    className="size-4 reset-icon-spin text-emerald-500"
                    aria-hidden="true"
                  />
                </button>
              ) : (
                <span aria-hidden="true" className="size-[34px] shrink-0" />
              )}
            </div>
          </div>

          <nav
            ref={tabNavRef}
            data-transition={tabView.motion}
            data-rapid={tabView.rapid ? "true" : undefined}
            aria-label={tr("Navegação Principal", "Main Navigation")}
            className="tab-navigation relative isolate flex items-center gap-3 overflow-x-auto py-1 px-1"
          >
            {tabView.outgoingIndicator && (
              <span key={"outgoing-" + activeTab} aria-hidden="true"
                className="tab-selection-outgoing pointer-events-none absolute left-0 top-0"
                style={tabView.outgoingIndicator}
              >
                <span className="block size-full rounded-[11px] bg-emerald-600 shadow-xs" />
              </span>
            )}
            {tabIndicator && (
              <span aria-hidden="true"
                className="tab-selection-indicator pointer-events-none absolute left-0 top-0"
                style={tabIndicator}
              >
                <span
                  key={tabView.motion === "group" ? activeTab : "within-group"}
                  className="tab-selection-surface block size-full rounded-[11px] bg-emerald-600 shadow-xs"
                />
              </span>
            )}
            {[
              { key: "workflow", label: tr("Fluxo de trabalho", "Workflow"), tabs: tabs.slice(0, 4) },
              { key: "app", label: tr("Aplicativo", "Application"), tabs: tabs.slice(4) },
            ].map((group) => (
              <div key={group.key} role="group" aria-label={group.label}
                className="flex shrink-0 items-center gap-1 rounded-2xl border border-slate-200 dark:border-zinc-700/80 p-1"
              >
                {group.tabs.map((t) => {
                  const active = activeTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      data-tab-id={t.id}
                      onClick={() => setActiveTab(t.id)}
                      onPointerEnter={(e) => {
                        if (e.pointerType === "touch") return;
                        handleTabPointerEnter(t.id);
                      }}
                      onPointerLeave={() => handleTabPointerLeave(t.id)}
                      onPointerCancel={() => handleTabPointerLeave(t.id)}
                      aria-current={active ? "page" : undefined}
                      className={`group relative z-10 shrink-0 ${uiScale === "xlarge" ? "px-2.5 py-2" : "px-3.5 py-2"} rounded-[11px] text-xs sm:text-sm font-semibold transition-colors duration-120 ease-out motion-reduce:transition-none cursor-pointer ${
                        active
                          ? "text-white"
                          : "text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800/80"
                      }`}
                    >
                      <span className="inline-flex items-center tabular-nums origin-center transition-transform duration-120 ease-out group-hover:scale-[1.04] group-active:scale-[0.98] motion-reduce:transition-none motion-reduce:group-hover:scale-100 motion-reduce:group-active:scale-100">
                        <TabNavIcon
                          tabId={t.id}
                          animate={hoveredTabIcon === t.id}
                          className="mr-1.5 inline-block h-4 w-4 align-text-bottom"
                        />
                        {t.label}
                      </span>
                      {t.id === "entry" && probing && (
                        <span
                          aria-hidden="true"
                          data-tab-dot="entry"
                          className="pointer-events-none absolute top-1 right-1 flex size-2"
                        >
                          <span className="absolute inline-flex size-full rounded-full bg-sky-400 opacity-75 animate-ping motion-reduce:animate-none" />
                          <span className="relative inline-flex size-2 rounded-full bg-sky-400" />
                        </span>
                      )}
                      {t.id === "status" && isRunning && (
                        <span
                          aria-hidden="true"
                          data-tab-dot="status"
                          className="pointer-events-none absolute top-1 right-1 flex size-2"
                        >
                          <span className="absolute inline-flex size-full rounded-full bg-amber-400 opacity-75 animate-ping motion-reduce:animate-none" />
                          <span className="relative inline-flex size-2 rounded-full bg-amber-400" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main key={activeTab} ref={mainContentRef} inert={leavingAdvanced}
        data-mode-exit={leavingAdvanced ? "true" : undefined}
        className="tab-scroll min-h-0 flex-1 overflow-x-hidden">
        <div className="tab-content w-full max-w-7xl mx-auto px-4 sm:px-6 py-6"
          data-transition={tabView.motion} data-direction={tabView.direction}
          data-rapid={tabView.rapid ? "true" : undefined}>
          <div role="status" aria-atomic="true" className="sr-only">{batchAnnouncement}</div>
          {pendingZip && !isRunning && (
            <section className="panel-reveal mb-5 space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
              <p className="font-semibold">{tr(`${pendingPackName} pendente`, `Pending ${pendingPackName}`)}</p>
              <p className="break-all">{pendingZip.archive_path}</p>
              <p>{tr(
                `${pendingZip.completed} arquivo(s) gravado(s) · ${pendingZip.remaining.length} restante(s)`,
                `${pendingZip.completed} file(s) written · ${pendingZip.remaining.length} remaining`,
              )}</p>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="rounded-lg bg-emerald-700 px-3 py-2 font-semibold text-white" disabled={probing}
                  onClick={() => setPendingConfirmation({
                    title: tr(`Retomar ${pendingPackName} pendente?`, `Resume pending ${pendingPackName}?`),
                    description: tr("A exclusão permanente será retomada para os arquivos restantes após a validação de cada entrada.", "Permanent deletion will resume for the remaining files after each entry is verified."),
                    action: () => { void runProgressiveZip("resume"); },
                  })}>
                  {tr("Retomar", "Resume")}
                </button>
                <button type="button" className="rounded-lg border border-slate-400 px-3 py-2 font-semibold" disabled={probing}
                  onClick={() => { void runProgressiveZip("partial"); }}>
                  {pendingZip.completed > 0 ? tr(`Finalizar ${pendingPackName} parcial`, `Finish partial ${pendingPackName}`) : tr(`Encerrar ${pendingPackName} vazio`, `Close empty ${pendingPackName}`)}
                </button>
              </div>
            </section>
          )}
          {rejectedInputs !== null && (
            <div className="panel-reveal mb-5 flex items-start justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
              <p role="status">{tr(
                `${rejectedInputs} caminho(s) ficaram fora da fila. Envie novamente quando a operação ou confirmação terminar.`,
                `${rejectedInputs} path(s) were not queued. Send them again when the operation or confirmation finishes.`,
              )}</p>
              <button type="button" className="font-semibold underline" onClick={() => setRejectedInputs(null)}>
                {tr("Fechar", "Dismiss")}
              </button>
            </div>
          )}
          {globalError && activeTab !== "status" && (
            <div className="panel-reveal mb-5 flex items-start justify-between gap-3 rounded-2xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{globalError}</span>
              </div>
              <button
                type="button"
                onClick={() => setGlobalError(null)}
                className="text-xs font-semibold underline hover:opacity-80 cursor-pointer shrink-0"
              >
                {tr("Fechar", "Dismiss")}
              </button>
            </div>
          )}

          {activeTab === "entry" && skippedInputs.length > 0 && (
            <details className="mx-auto mb-5 max-w-5xl rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
              <summary className="cursor-pointer font-semibold">{tr(`${skippedInputs.length} item(ns) ignorado(s) na importação`, `${skippedInputs.length} item(s) skipped during import`)}</summary>
              <ul className="mt-2 max-h-48 list-disc space-y-1 overflow-auto pl-5">
                {skippedInputs.map(({ path, reason }, index) => (
                  <li key={index} className="break-all">{path} · {reason === "symbolic_link"
                    ? tr("Link simbólico", "Symbolic link")
                    : reason === "unsupported_type" ? tr("Tipo de entrada não suportado", "Unsupported input type") : reason}</li>
                ))}
              </ul>
            </details>
          )}
          {activeTab === "entry" && !wantPack && !outputPlan.hasAnyPack && !isRunning && documentItems.length > 0 && (
            <div className="panel-reveal mx-auto mb-5 flex max-w-5xl flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-zinc-700">
              <span>{tr("Empacote o lote para compactar também os documentos.", "Package the batch to compress the documents too.")}</span>
              <button type="button" className="font-semibold underline" onClick={() => {
                handleChangeWantPack(true);
                setActiveTab("output");
              }}>{tr("Empacotar tudo", "Package everything")}</button>
            </div>
          )}
          {activeTab === "entry" && (
            <EntryTab
              files={files}
              loading={probing}
              disabled={isRunning}
              isDragging={isDragging}
              progressText={probeProgressText}
              onCancelImport={() => { cancelImport.current = true; skipProbe.current?.(true); }}
              onSkipProbe={canSkipProbe ? () => skipProbe.current?.() : undefined}
              error={entryError}
              viewState={entryViewState}
              onChangeViewState={setEntryViewState}
              onRequestConfirm={setPendingConfirmation}
              onPathsAdded={handlePathsAdded}
              onSetAllMediaIncluded={(included) => {
                if (!isRunningRef.current && !probingRef.current) {
                  setFiles((current) => current.map((file) => file.probe.category === "Other" || file.included === included
                    ? file : { ...file, included }));
                }
              }}
              mediaConfig={mediaConfig}
              onChangeMediaConfig={handleChangeMediaConfig}
              estimate={estimate}
              wantPack={wantPack}
              packConfig={packConfig}
              finalOutputEstimate={finalOutputEstimate}
              onOriginalAction={handleOriginalAction}
              onToggleMediaIncluded={handleToggleMediaIncluded}
              onSetPathsIncluded={handleSetPathsIncluded}
              programFolderDetection={programFolderDetection}
              onRemovePaths={handleRemovePaths}
              onClearAll={() => setPendingConfirmation({
                title: tr("Limpar a fila?", "Clear the queue?"),
                description: tr("Os itens da fila e os ajustes por arquivo serão removidos.", "Queued items and per-file settings will be cleared."),
                action: handleClearAll,
              })}
              onGoToOutput={() => setActiveTab("output")}
              onGoToStatus={() => setActiveTab("status")}
            />
          )}

          {activeTab === "media" && (
            <MediaTab
              files={files}
              systemThreads={systemThreads}
              gpuEncoders={gpuEncoders}
              config={mediaConfig}
              onChange={handleChangeMediaConfig}
              onOriginalAction={handleOriginalAction}
              dirtySections={dirtyMediaSections}
              onResetSection={resetMediaSection}
              hideGpuTip={hideGpuTip}
              onDismissGpuTip={() => setHideGpuTip(true)}
              hideGifTip={hideGifTip}
              onDismissGifTip={dismissGifTip}
              hideImageDenoiseTip={hideImageDenoiseTip}
              onDismissImageDenoiseTip={dismissImageDenoiseTip}
              onToggleFileIncluded={handleToggleMediaIncluded}
              onSetPathsIncluded={handleSetPathsIncluded}
              onRemovePaths={handleRemovePaths}
              onMultiSelectStateChange={handleMediaMultiSelectChange}
              onRequestConfirm={setPendingConfirmation}
              requireCleanMetadata={requireCleanMetadata}
              onChangeRequireCleanMetadata={setRequireCleanMetadata}
              estimate={estimate}
              estimating={estimating}
              estimatingScope={estimatingScope}
              samplingEstimate={samplingEstimate}
              sampleProgress={sampleProgress}
              onRunSampleEstimate={handleRunSampleEstimate}
              onCancelSampleEstimate={handleCancelSampleEstimate}
              onSampleSingleItem={handleSampleSingleItem}
              samplingItemPaths={samplingItemPaths}
              disabled={isRunning}
              onGoToStatus={() => setActiveTab("status")}
              viewState={mediaViewState}
              onChangeViewState={setMediaViewState}
            />
          )}

          {activeTab === "output" && (
            <OutputTab
              files={files}
              mediaConfig={mediaConfig}
              wantPack={wantPack}
              onChangeWantPack={handleChangeWantPack}
              packConfig={packConfig}
              outputAdvancedConfig={outputAdvancedConfig}
              onChangeOutputAdvancedConfig={(next) => {
                setOutputError(null);
                setOutputAdvancedConfig(next);
              }}
              outputPlan={outputPlan}
              archivePreview={usesMainArchive ? currentPreview?.name : undefined}
              archiveNameInvalid={usesMainArchive && (currentPreview?.invalid ?? false)}
              archiveSuffixMayChange={
                usesMainArchive &&
                previewFormat === "zst" &&
                previewSingle && !mediaConfig.allowLarger && mediaAction(outputPlan.mainPackFiles[0], mediaConfig) === "convert"
              }
              onChangePackConfig={handleChangePackConfig}
              onResetPack={packChanged ? () => handleChangePackConfig({ ...packConfig, level: packLevelDefault, threads: null }) : undefined}
              systemThreads={systemThreads}
              destinationKind={destinationKind}
              canDeleteAfterEach={canDeleteAfterEach}
              canUseProgressivePack={canUseProgressivePack}
              deleteAfterEach={deleteImmediately}
              onChangeDeleteAfterEach={setDeleteAfterEach}
              onChangeDestinationKind={handleChangeDestinationKind}
              customTargetDir={customTargetDir}
              resolvedDefaultDir={resolvedDefaultDir}
              onChangeCustomTargetDir={handleChangeCustomTargetDir}
              itemCount={usesMainArchive ? outputPlan.mainPackFiles.length : outputFiles.length}
              documentCount={documentItems.length}
              disabled={isRunning}
              error={outputError}
              onGoToStatus={() => setActiveTab("status")}
              onSetPathsIncluded={handleSetPathsIncluded}
              onRemovePaths={handleRemovePaths}
              onMultiSelectStateChange={handleOutputMultiSelectChange}
              onRequestConfirm={setPendingConfirmation}
            />
          )}

          {activeTab === "status" && (
            <StatusTab
              stage={execStage}
              results={execResults}
              finalizeResult={finalizeResult}
              wantPack={batchPacked}
              currentMediaPath={currentMediaPath}
              currentMediaPercent={currentMediaPercent}
              activeMediaCount={activeMediaCount}
              overallMediaPercent={overallMediaPercent}
              mediaCompletedCount={mediaCompletedCount}
              mediaTotalCount={mediaTotalCount}
              archivePercent={archivePercent}
              stageStartedAt={stageStartedAt}
              etaSeconds={etaSeconds}
              finishedDurationSeconds={finishedDurationSeconds}
              errorMessage={execError}
              onCancel={() => {
                cancelRequested.current = true;
                cancelMediaBatch().catch(() => {});
              }}
              onOpenArchive={(archivePath) => openArchiveViewer(archivePath, null)}
              onOpenFolder={handleOpenFolder}
              onGoToEntry={() => setActiveTab("entry")}
              viewState={statusViewState}
              onChangeViewState={setStatusViewState}
              onResetForNewBatch={() => setPendingConfirmation({
                title: tr("Começar um novo lote?", "Start a new batch?"),
                description: tr("A fila e o resultado atual serão limpos. Seus arquivos no disco serão mantidos.", "The current queue and results will be cleared. Your files on disk will be kept."),
                action: resetForNewBatch,
              })}
            />
          )}

          {activeTab === "settings" && (
            <SettingsTab
              theme={theme}
              onChangeTheme={setTheme}
              uiScale={uiScale}
              onChangeUiScale={handleChangeUiScale}
              defaultOutputDir={defaultOutputDir}
              onChangeDefaultOutputDir={setDefaultOutputDir}
              hideLossyWarning={hideLossyWarning}
              onChangeHideLossyWarning={setHideLossyWarning}
              rememberSettings={rememberSettings}
              onChangeRememberSettings={setRememberSettings}
              startAdvanced={startAdvanced}
              onChangeStartAdvanced={setStartAdvanced}
              allowUpscale={Boolean(rawMediaConfig.allowUpscale)}
              onChangeAllowUpscale={(enabled) =>
                setRawMediaConfig((current) => ({ ...current, allowUpscale: enabled }))
              }
              onRestoreNotices={hideLossyWarning || hideGpuTip || hideGifTip || hideImageDenoiseTip ? restoreNotices : undefined}
              onResetSettings={settingsChanged && !resetBlocked ? requestResetSettings : undefined}
              resetSpinTick={globalResetSpinTick}
            />
          )}

          {activeTab === "about" && (
            <AboutTab
              gpuEncoders={gpuEncoders}
              gpuLoading={gpuLoading}
              onRefreshGpu={refreshGpu}
            />
          )}
        </div>
      </main>

      {/* Persistent Bottom Action Bar */}
      {showBottomBar && (
        <footer inert={leavingAdvanced} data-rapid={tabView.rapid ? "true" : undefined} className="tab-footer relative shrink-0 z-30 border-t border-slate-200 dark:border-zinc-800 bg-paper/95 dark:bg-zinc-950/95 backdrop-blur-md shadow-lg">
          <div className="max-w-7xl mx-auto px-4 sm:px-5 lg:px-6 py-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="min-w-0 flex-[1_1_9rem] space-y-0.5">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm font-bold text-slate-900 dark:text-zinc-100">
                {files.length === 0
                  ? tr("Nenhum arquivo na fila", "No files in queue")
                  : tr(
                      `${outputFiles.length} arquivo(s) · ${activeMediaItems.length} mídia(s) · ${documentItems.length} documento(s)`,
                      `${outputFiles.length} file(s) · ${activeMediaItems.length} media · ${documentItems.length} document(s)`,
                    )}
                {ignoredFileCount > 0 && (
                  <span className="whitespace-nowrap text-[11px] font-medium text-red-700 dark:text-red-400">
                    {ignoredFileCount === 1
                      ? tr(`1 arquivo ignorado · ${formatBytes(ignoredBytes)}`, `1 skipped file · ${formatBytes(ignoredBytes)}`)
                      : tr(`${ignoredFileCount} arquivos ignorados · ${formatBytes(ignoredBytes)}`,
                          `${ignoredFileCount} skipped files · ${formatBytes(ignoredBytes)}`)}
                  </span>
                )}
              </div>
              {activeTab === "output" && startBlockReason ? (
                <div id="start-block-reason" title={startBlockReason}
                  className="truncate text-xs text-amber-800 dark:text-amber-300">
                  {startBlockReason}
                </div>
              ) : (
                <div className="truncate text-xs text-slate-500 dark:text-zinc-400">
                  {outputPlan.hasMixedOutputs || outputPlan.customPacks.length > 0
                    ? tr(
                        `${outputPlan.customPacks.length + (outputPlan.mainPackFiles.length > 0 ? 1 : 0)} pacote(s)${
                          outputPlan.separateFiles.length > 0
                            ? ` · ${outputPlan.separateFiles.length} separado(s)`
                            : ""
                        }${
                          outputPlan.excludedByOutputFiles.length > 0
                            ? ` · ${outputPlan.excludedByOutputFiles.length} excluído(s)`
                            : ""
                        }`,
                        `${outputPlan.customPacks.length + (outputPlan.mainPackFiles.length > 0 ? 1 : 0)} archive(s)${
                          outputPlan.separateFiles.length > 0
                            ? ` · ${outputPlan.separateFiles.length} separate`
                            : ""
                        }${
                          outputPlan.excludedByOutputFiles.length > 0
                            ? ` · ${outputPlan.excludedByOutputFiles.length} excluded`
                            : ""
                        }`,
                      )
                    : outputPlan.hasAnyPack
                      ? tr(
                          `Empacotar (${resolveEffectivePackFormat(packConfig).toUpperCase()})`,
                          `Bundle (${resolveEffectivePackFormat(packConfig).toUpperCase()})`,
                        )
                      : tr("Manter arquivos separados", "Keep separate files")}{" "}
                  ·{" "}
                  {destinationKind === "another_folder"
                    ? tr("Pasta escolhida", "Chosen folder")
                    : destinationKind === "rename_omega"
                      ? tr("Renomear com _omega", "Rename with _omega")
                      : tr("Substituir originais", "Replace originals")}
                </div>
              )}
            </div>

            <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-x-3 xl:gap-x-5 gap-y-2">
              {files.length > 0 && (
                <div className="min-w-0 text-right">
                  <div className="flex min-h-5 items-center justify-end gap-2 text-xs font-medium text-slate-500 dark:text-zinc-400">
                    <span className="text-sky-600 dark:text-sky-400 font-semibold">
                      {tr("Entrada:", "Input:")} {formatBytes(totalEntryBytes)}
                    </span>
                    <span>·</span>
                    <span className="truncate">
                      {samplingEstimate
                        ? tr(
                            `Testando amostra (${sampleProgress?.completed ?? 0}/${sampleProgress?.total ?? 1})...`,
                            `Sampling (${sampleProgress?.completed ?? 0}/${sampleProgress?.total ?? 1})...`,
                          )
                        : estimating
                          ? tr("Calculando estimativa...", "Calculating estimate...")
                          : !estimate && !outputPlan.hasAnyPack
                            ? tr("Estimativa indisponível", "Estimate unavailable")
                            : sampleCapabilities.allSampled
                              ? outputPlan.customPacks.length > 0 || outputPlan.hasMixedOutputs
                                ? tr("Estimativa final (pacotes · amostra real)", "Final estimate (archives · real sample)")
                                : outputPlan.hasAnyPack
                                  ? tr(
                                      `Estimativa final (${resolveEffectivePackFormat(packConfig).toUpperCase()} · amostra real)`,
                                      `Final estimate (${resolveEffectivePackFormat(packConfig).toUpperCase()} · real sample)`,
                                    )
                                  : tr("Estimativa final (amostra real)", "Final estimate (real sample)")
                              : outputPlan.customPacks.length > 0 || outputPlan.hasMixedOutputs
                                ? tr("Estimativa final (saída personalizada)", "Final estimate (custom output)")
                                : outputPlan.hasAnyPack
                                  ? tr(
                                      `Estimativa final (${resolveEffectivePackFormat(packConfig).toUpperCase()})`,
                                      `Final estimate (${resolveEffectivePackFormat(packConfig).toUpperCase()})`,
                                    )
                                  : tr("Estimativa final", "Final estimate")}
                    </span>
                    {(samplingEstimate || sampleCapabilities.canSampleAnything) && !isRunning && !probing && (
                      samplingEstimate ? (
                        <button
                          type="button"
                          onClick={handleCancelSampleEstimate}
                          className="inline-flex items-center gap-1 rounded-md border border-violet-500/40 bg-violet-500/15 hover:bg-violet-500/25 px-1.5 py-0.5 text-[11px] font-bold text-violet-700 dark:text-violet-300 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                          {tr("Cancelar", "Cancel")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={estimating}
                          onClick={handleRunSampleEstimate}
                          title={tr(
                            "Decodifica e codifica trechos reais das mídias e arquivos empacotados para medir o tamanho com precisão",
                            "Decodes and encodes real samples of selected media and archived files to measure output size accurately",
                          )}
                          className="inline-flex items-center gap-1 rounded-md border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 disabled:opacity-45 px-1.5 py-0.5 text-[11px] font-bold text-violet-700 dark:text-violet-300 cursor-pointer"
                        >
                          <FlaskConical className="w-3 h-3 shrink-0" />
                          {sampleCapabilities.allSampled
                            ? tr("Recalcular amostra", "Re-run sample")
                            : tr("Testar amostra", "Sample test")}
                        </button>
                      )
                    )}
                  </div>
                  <div className={`text-base sm:text-lg font-extrabold leading-tight ${estMax > estOrig ? "text-amber-700 dark:text-amber-300" : estimatedNoSavings ? "text-red-700 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                    {estimate || outputPlan.hasAnyPack ? (
                      estMin === estMax ? (
                        <>
                          ~{formatBytes(estMin)}{" "}
                          <span className="text-xs sm:text-sm font-bold">
                            ({estimatedSavingsLabel})
                          </span>
                        </>
                      ) : (
                        <>
                          {formatBytes(estMin)} – {formatBytes(estMax)}{" "}
                          <span className="text-xs sm:text-sm font-bold">
                            ({estimatedSavingsLabel})
                          </span>
                        </>
                      )
                    ) : (
                      null
                    )}
                  </div>
                </div>
              )}

              {files.length === 0 && activeTab !== "entry" && (
                <button
                  type="button"
                  data-empty-entry-shortcut
                  onClick={() => setActiveTab("entry")}
                  className="panel-reveal inline-flex items-center gap-2 whitespace-nowrap rounded-xl border border-emerald-500/45 bg-emerald-500/10 hover:bg-emerald-500/20 px-4 py-2.5 text-sm font-bold text-emerald-700 dark:text-emerald-300 transition cursor-pointer"
                >
                  <FolderInput className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  {tr("Ir para Entrada", "Go to Input")}
                </button>
              )}

              <div className="footer-action-slot grid shrink-0 justify-items-end">
                {Object.values(footerActionLabels).map((label) => (
                  <span key={label} aria-hidden="true"
                    className={`invisible pointer-events-none col-start-1 row-start-1 ${footerActionSizing}`}>
                    {label}
                    <span className="size-4" />
                  </span>
                ))}
                <div key={activeTab} className="tab-footer-action col-start-1 row-start-1">
                  <button
                    type="button"
                    disabled={activeTab === "output" ? !canStart : files.length === 0 || probing || isRunning}
                    aria-describedby={activeTab === "output" && startBlockReason ? "start-block-reason" : undefined}
                    onClick={activeTab === "output" ? handleRequestStart : () =>
                      setActiveTab(activeTab === "entry" && entryActionGoesToMedia ? "media" : "output")
                    }
                    className={`${footerActionSizing} rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white shadow-md transition cursor-pointer`}
                  >
                    {activeTab === "output" && <Play className="size-4 fill-current" />}
                    {footerActionLabel}
                    {activeTab !== "output" && <ArrowRight className="size-4" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </footer>
      )}

      {pendingConfirmation && (
        <Modal title={pendingConfirmation.title} onClose={() => setPendingConfirmation(null)}>
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-300 bg-paper p-6 shadow-2xl dark:border-zinc-700 dark:bg-zinc-900">
            <h2 className="text-lg font-bold">{pendingConfirmation.title}</h2>
            <p className="text-sm text-slate-600 dark:text-zinc-300">{pendingConfirmation.description}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirmation(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-100 dark:border-zinc-700 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {tr("Cancelar", "Cancel")}
              </button>
              <button
                type="button"
                onClick={() => {
                  pendingConfirmation.action();
                  setPendingConfirmation(null);
                }}
                className={`rounded-xl px-4 py-2 text-sm font-semibold text-white cursor-pointer ${
                  pendingConfirmation.destructive
                    ? "bg-red-600 hover:bg-red-500"
                    : "bg-emerald-600 hover:bg-emerald-500"
                }`}
              >
                {pendingConfirmation.confirmLabel ?? tr("Confirmar", "Confirm")}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Lossy Media Optimization Warning Modal */}
      <LossyWarningModal
        allowLarger={mediaConfig.allowLarger}
        mp3TrackReductionCount={mp3TrackReductionCount}
        open={lossyModalOpen}
        onCancel={() => setLossyModalOpen(false)}
        onConfirm={(dontShowAgain) => {
          if (dontShowAgain) {
            setHideLossyWarning(true);
          }
          setLossyModalOpen(false);
          if (destinationKind === "replace_originals") {
            setConfirmReplaceModalOpen(true);
          } else {
            executeUnifiedPipeline();
          }
        }}
      />

      {/* Close Confirmation Modal while Processing */}
      {confirmCloseModalOpen && (
        <Modal
          title={tr("Fechar durante a compressão?", "Close during compression?")}
          onClose={closingApp ? undefined : () => setConfirmCloseModalOpen(false)}
        >
          <div className="w-full max-w-md rounded-2xl border border-amber-500/35 bg-paper dark:bg-zinc-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
                  {tr("Fechar durante a compressão?", "Close during compression?")}
                </h2>
                <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
                  {progressiveZipRunning
                    ? tr("Ao reabrir, você poderá retomar ou finalizar o pacote com as entradas já gravadas.", "When you reopen the app, you can resume or finish the archive with the entries already written.")
                    : deleteImmediately
                    ? tr("Fechar interromperá o restante do lote. As substituições já concluídas são permanentes.",
                         "Closing stops the rest of the batch. Completed replacements are permanent.")
                    : execStage === "finalizing"
                    ? tr(
                        "Há um empacotamento e finalização em andamento. Fechar agora interromperá o processo atual e limpará os arquivos temporários, mantendo seus arquivos originais intactos.",
                        "Packaging and finalization are currently in progress. Closing now will abort the current batch and clean up temporary files while keeping your original files intact.",
                      )
                    : tr(
                        "Há uma compressão em andamento. Fechar o aplicativo agora cancelará o lote atual e limpará os arquivos temporários, mantendo seus arquivos originais intactos.",
                        "Compression is currently in progress. Closing the app now will cancel the active batch and clean up temporary files while keeping your original files intact.",
                      )}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-initial-focus
                disabled={closingApp}
                onClick={() => setConfirmCloseModalOpen(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                {tr("Continuar processando", "Keep processing")}
              </button>
              <button
                type="button"
                disabled={closingApp}
                onClick={async () => {
                  setClosingApp(true);
                  cancelRequested.current = true;
                  try {
                    await forceCloseMainWindow();
                  } catch {
                    await getCurrentWindow().destroy().catch(() => {});
                  }
                }}
                className="px-4 py-2 rounded-xl text-sm font-bold bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white cursor-pointer"
              >
                {closingApp
                  ? tr("Fechando...", "Closing...")
                  : tr("Interromper e fechar", "Stop and close")}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Replace Originals Confirmation Modal */}
      {confirmReplaceModalOpen && (
        <Modal title={tr("Substituir Arquivos Originais?", "Replace Original Files?")} onClose={() => setConfirmReplaceModalOpen(false)}>
          <div className="w-full max-w-md rounded-2xl border border-red-500/35 bg-paper dark:bg-zinc-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
                  {tr("Substituir Arquivos Originais?", "Replace Original Files?")}
                </h2>
                <p className="text-sm text-slate-600 dark:text-zinc-300">
                  {useProgressivePack
                    ? tr(`O ${progressivePackName} será gravado por arquivo. Após a validação, o original será excluído permanentemente. Se o lote parar, você poderá retomar ou finalizar o ${progressivePackName} parcial.`,
                         `The ${progressivePackName} is written one file at a time. After verification, the original is permanently deleted. If the batch stops, you can resume or finish the partial ${progressivePackName}.`)
                    : deleteImmediately
                    ? tr("Cada original será excluído permanentemente assim que sua saída for gravada e validada. Cancelar não recupera os arquivos já excluídos.",
                         "Each original will be permanently deleted as soon as its output is written and verified. Canceling cannot restore deleted files.")
                    : tr(
                    `${outputFiles.length} arquivo(s) no lote. A saída será salva ${
                      outputPlan.hasMixedOutputs || outputPlan.customPacks.length > 0
                        ? "conforme as regras de saída"
                        : outputPlan.hasAnyPack
                          ? "em um pacote único"
                          : "em arquivos separados"
                    } antes de enviar à Lixeira os originais que forem substituídos.`,
                    `${outputFiles.length} file(s) in the batch. Output will be saved ${
                      outputPlan.hasMixedOutputs || outputPlan.customPacks.length > 0
                        ? "per your output rules"
                        : outputPlan.hasAnyPack
                          ? "as one archive"
                          : "as separate files"
                    } before replaced originals are sent to the Recycle Bin.`,
                  )}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmReplaceModalOpen(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {tr("Cancelar", "Cancel")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmReplaceModalOpen(false);
                  executeUnifiedPipeline();
                }}
                className="px-4 py-2 rounded-xl text-sm font-bold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
              >
                {tr("Confirmar e Iniciar", "Confirm and Start")}
              </button>
            </div>
          </div>
        </Modal>
      )}


      {/* Fallback Modal when Recycle Bin is unavailable on target drive */}
      {trashFallbackPrompt && (
        <Modal title={tr("Lixeira Indisponível", "Recycle Bin Unavailable")} onClose={deletingPermanently ? undefined : () => setTrashFallbackPrompt(null)}>
          <div className="w-full max-w-md rounded-2xl border border-amber-500/35 bg-paper dark:bg-zinc-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
                  {tr("Lixeira Indisponível", "Recycle Bin Unavailable")}
                </h2>
                <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
                  {tr(
                    `Os arquivos finais já foram gravados com segurança, mas não foi possível mover ${trashFallbackPrompt.items.length} original(is) para a Lixeira (comum em pendrives e pastas de rede).`,
                    `Final outputs were already saved safely, but ${trashFallbackPrompt.items.length} original(s) could not be moved to the Recycle Bin (common on USB drives and network shares).`,
                  )}
                </p>
                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                  {tr(
                    "Deseja manter os originais onde estão ou excluí-los permanentemente do disco?",
                    "Do you want to keep the originals in place or permanently delete them from disk?",
                  )}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingPermanently}
                onClick={() => setTrashFallbackPrompt(null)}
                className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                {tr("Manter Originais", "Keep Originals")}
              </button>
              <button
                type="button"
                disabled={deletingPermanently}
                onClick={async () => {
                  const current = trashFallbackPrompt;
                  if (!current) return;
                  setDeletingPermanently(true);
                  try {
                    const updated = await permanentlyDeleteRecoverableOriginals(
                      current.items,
                      current.sourceStamps,
                    );
                    const byOrig = new Map(updated.map((it) => [it.original_path, it]));
                    setFinalizeResult((prev) => {
                      if (!prev) return prev;
                      const nextItems = prev.items.map(
                        (it) => byOrig.get(it.original_path) ?? it,
                      );
                      const stillBlocked = nextItems.some(
                        (it) =>
                          it.status === "original_left" ||
                          it.status === "original_recoverable",
                      );
                      return {
                        ...prev,
                        items: nextItems,
                        replacement_error: stillBlocked ? prev.replacement_error : null,
                      };
                    });
                    setTrashFallbackPrompt(null);
                  } catch (err) {
                    const msg = parseCommandError(err).message;
                    setExecError(msg);
                    appendFrontendErrorLog("pipeline::permanent_delete", msg).catch(() => {});
                    setTrashFallbackPrompt(null);
                  } finally {
                    setDeletingPermanently(false);
                  }
                }}
                className="px-4 py-2 rounded-xl text-sm font-bold bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white cursor-pointer"
              >
                {deletingPermanently
                  ? tr("Excluindo...", "Deleting...")
                  : tr("Excluir Permanentemente", "Delete Permanently")}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {contextMenu && (() => {
        const targets = contextMenu.targetPaths.length > 0 ? contextMenu.targetPaths : [contextMenu.path];
        const uniqueDirs: string[] = [];
        const seenDirs = new Set<string>();
        for (const p of targets) {
          const dir = getParentDir(p) || p;
          const key = dir.toLowerCase();
          if (!seenDirs.has(key)) {
            seenDirs.add(key);
            uniqueDirs.push(dir);
          }
        }
        const multiCount = targets.length;
        const folderLabel =
          multiCount <= 1
            ? tr("Abrir pasta do arquivo", "Open file folder")
            : uniqueDirs.length === 1
              ? tr("Abrir pasta dos arquivos", "Open files folder")
              : tr(`Abrir pastas (${uniqueDirs.length})`, `Open folders (${uniqueDirs.length})`);

        return createPortal(
          <div
            data-omega-context-menu=""
            role="menu"
            style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
            className="context-menu-in fixed z-[100] min-w-[210px] rounded-xl border border-slate-200 dark:border-zinc-700 bg-paper dark:bg-zinc-900 p-1 shadow-xl"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                if (multiCount <= 1) {
                  void revealItemInDir(targets[0]).catch(() =>
                    openFolderInExplorer(uniqueDirs[0] || targets[0]),
                  );
                } else {
                  for (const dir of uniqueDirs) {
                    void openFolderInExplorer(dir);
                  }
                }
              }}
              className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-800 dark:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <FolderOpen className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
              <span>{folderLabel}</span>
            </button>
            {(contextMenu.scope === "media-modal" ||
              contextMenu.scope === "output-modal" ||
              contextMenu.scope === "entry") && (
              contextMenu.multiSelectActive ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const detail = { scope: contextMenu.scope };
                    setContextMenu(null);
                    window.dispatchEvent(new CustomEvent("omega:cancel-selection", { detail }));
                  }}
                  className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-800 dark:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <X className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                  <span>{tr("Cancelar seleção", "Cancel selection")}</span>
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const detail = { path: contextMenu.path, scope: contextMenu.scope };
                    setContextMenu(null);
                    window.dispatchEvent(new CustomEvent("omega:select-file", { detail }));
                  }}
                  className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-slate-800 dark:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Square className="w-4 h-4 text-sky-500 shrink-0" aria-hidden="true" />
                  <span>{tr("Seleção múltipla", "Multi-select")}</span>
                </button>
              )
            )}
            {contextMenu.scope !== "status" && !isRunning && !probing && (
              <>
                <div className="my-1 border-t border-slate-200 dark:border-zinc-800" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setContextMenu(null);
                    if (multiCount > 1) {
                      setPendingConfirmation({
                        title: tr(
                          `Remover ${multiCount} itens do lote?`,
                          `Remove ${multiCount} items from the batch?`,
                        ),
                        description: tr(
                          "Os arquivos selecionados sairão apenas da fila do programa. Os arquivos originais no disco não serão alterados.",
                          "Selected files will be removed from the app queue only. Original files on disk will not be modified.",
                        ),
                        confirmLabel: tr("Remover do lote", "Remove from batch"),
                        destructive: true,
                        action: () => {
                          handleRemovePaths(targets);
                          setEntryViewState((prev) => ({
                            ...prev,
                            selectedForRemoval: new Set(),
                          }));
                        },
                      });
                    } else {
                      handleRemovePaths([targets[0]]);
                    }
                  }}
                  className="w-full flex items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {multiCount > 1
                      ? tr(`Remover do lote (${multiCount})`, `Remove from batch (${multiCount})`)
                      : tr("Remover do lote", "Remove from batch")}
                  </span>
                </button>
              </>
            )}
          </div>,
          contextMenu.container,
        );
      })()}

    </div>
  );
}

export default App;
