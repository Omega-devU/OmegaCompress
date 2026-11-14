import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Film,
  FolderInput,
  FolderOpen,
  Info,
  PackageOpen,
  Play,
  Save,
  Settings,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cancelMediaBatch,
  cleanupMediaTemps,
  cleanupPreviewTemp,
  collectInputFiles,
  detectGpu,
  estimateBatch,
  extractArchive,
  finalizeBatchOutput,
  inspectArchive,
  matchingGpuEncoders,
  onArchiveProgress,
  onMediaProgress,
  openFolderInExplorer,
  optimizeMediaBatch,
  previewArchiveEntry,
  probeFile,
  resolveEffectivePackFormat,
} from "./api";
import { AboutTab } from "./components/AboutTab";
import { ArchiveBrowser } from "./components/ArchiveBrowser";
import { EntryTab } from "./components/EntryTab";
import { LossyWarningModal } from "./components/LossyWarningModal";
import { MediaTab } from "./components/MediaTab";
import { ModeSwitch } from "./components/ModeSwitch";
import { OutputTab } from "./components/OutputTab";
import { SettingsTab } from "./components/SettingsTab";
import { StatusTab } from "./components/StatusTab";
import {
  AppTab,
  ArchiveListing,
  ArchivePackConfig,
  BatchEstimate,
  ConfigMode,
  DestinationKind,
  DestinationMode,
  FinalizeResult,
  InputFileItem,
  MediaConfig,
  OptimizedItemResult,
  ThemeMode,
} from "./types";
import {
  formatBytes,
  getBasename,
  getParentDir,
  isArchivePath,
  joinPath,
} from "./utils/format";

const LOSSY_WARNING_STORAGE_KEY = "omegacompress_hide_lossy_warning";
const THEME_STORAGE_KEY = "omegacompress_theme";
const DEFAULT_DIR_STORAGE_KEY = "omegacompress_default_output_dir";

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

function defaultMediaConfig(gpuEncoders: string[]): MediaConfig {
  const av1Gpus = matchingGpuEncoders(gpuEncoders, "av1");
  const hevcGpus = matchingGpuEncoders(gpuEncoders, "hevc");
  const useAv1Gpu = av1Gpus.length > 0;
  const useHevcGpu = !useAv1Gpu && hevcGpus.length > 0;

  return {
    mode: "basic",
    video: {
      enabled: true,
      codecFamily: useHevcGpu ? "hevc" : "av1",
      tier: "medium",
      scaleMode: "Original",
      preferGpu: useAv1Gpu || useHevcGpu,
      selectedGpuEncoder: useAv1Gpu ? av1Gpus[0] : useHevcGpu ? hevcGpus[0] : null,
      rateMode: "crf",
      crfValue: useHevcGpu ? 28 : 36,
      vbrKbps: 2000,
      preset: 7,
      denoise: false,
      stripMetadata: false,
    },
    audio: {
      enabled: true,
      tier: "medium",
      useLegacyMp3: false,
      stripMetadata: false,
    },
    image: {
      enabled: true,
      tier: "medium",
      useLegacyWebp: false,
      stripMetadata: false,
    },
  };
}

function defaultArchiveConfig(): ArchivePackConfig {
  return {
    mode: "basic",
    format: "zst",
    level: 7,
    encrypt: false,
    password: "",
    passwordConfirm: "",
    archiveName: "OmegaPack",
  };
}

export function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("entry");

  // Preferences
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
    return "system";
  });
  const [defaultOutputDir, setDefaultOutputDir] = useState<string>(
    () => localStorage.getItem(DEFAULT_DIR_STORAGE_KEY) ?? "",
  );
  const [hideLossyWarning, setHideLossyWarning] = useState<boolean>(
    () => localStorage.getItem(LOSSY_WARNING_STORAGE_KEY) === "1",
  );

  // Hardware detection
  const [gpuEncoders, setGpuEncoders] = useState<string[]>([]);
  const [gpuLoading, setGpuLoading] = useState(false);

  // Input queue
  const [files, setFiles] = useState<InputFileItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [probing, setProbing] = useState(false);
  const [probeProgressText, setProbeProgressText] = useState<string | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);

  // Media & Output configuration (unified mode synchronized across all tabs)
  const [appMode, setAppMode] = useState<ConfigMode>("basic");
  const [rawMediaConfig, setRawMediaConfig] = useState<MediaConfig>(() =>
    defaultMediaConfig([]),
  );
  const [estimate, setEstimate] = useState<BatchEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);

  const [wantPack, setWantPack] = useState(false);
  const [rawPackConfig, setRawPackConfig] = useState<ArchivePackConfig>(defaultArchiveConfig);

  const mediaConfig = useMemo<MediaConfig>(
    () => (rawMediaConfig.mode === appMode ? rawMediaConfig : { ...rawMediaConfig, mode: appMode }),
    [rawMediaConfig, appMode],
  );
  const packConfig = useMemo<ArchivePackConfig>(
    () => (rawPackConfig.mode === appMode ? rawPackConfig : { ...rawPackConfig, mode: appMode }),
    [rawPackConfig, appMode],
  );

  const handleChangeMediaConfig = useCallback((next: MediaConfig) => {
    setRawMediaConfig(next);
    setAppMode(next.mode);
  }, []);

  const handleChangePackConfig = useCallback((next: ArchivePackConfig) => {
    setRawPackConfig(next);
    setAppMode(next.mode);
  }, []);
  const [destinationKind, setDestinationKind] = useState<DestinationKind>("another_folder");
  const [customTargetDir, setCustomTargetDir] = useState("");

  // Execution state
  const [execStage, setExecStage] = useState<
    "idle" | "media" | "finalizing" | "done" | "cancelled" | "error"
  >("idle");
  const [execResults, setExecResults] = useState<OptimizedItemResult[]>([]);
  const [finalizeResult, setFinalizeResult] = useState<FinalizeResult | null>(null);
  const [currentMediaPath, setCurrentMediaPath] = useState<string | null>(null);
  const [currentMediaPercent, setCurrentMediaPercent] = useState(0);
  const [mediaCompletedCount, setMediaCompletedCount] = useState(0);
  const [mediaTotalCount, setMediaTotalCount] = useState(0);
  const [archivePercent, setArchivePercent] = useState(0);
  const [stageStartedAt, setStageStartedAt] = useState<number | null>(null);
  const [finishedDurationSeconds, setFinishedDurationSeconds] = useState<number | null>(null);
  const [execError, setExecError] = useState<string | null>(null);

  // Tab navigation guard states
  const [visitedMediaTab, setVisitedMediaTab] = useState(false);
  const [, setVisitedOutputTab] = useState(false);
  const batchStartedAtRef = useRef<number | null>(null);
  const hasAutoSelectedGpuRef = useRef(false);

  // Modals
  const [lossyModalOpen, setLossyModalOpen] = useState(false);
  const [confirmReplaceModalOpen, setConfirmReplaceModalOpen] = useState(false);
  const [trashUnavailablePrompt, setTrashUnavailablePrompt] = useState(false);
  const lastMergedResultsRef = useRef<OptimizedItemResult[]>([]);

  // Archive Browser state
  const [browserArchivePath, setBrowserArchivePath] = useState<string | null>(null);
  const [browserListing, setBrowserListing] = useState<ArchiveListing | null>(null);
  const [browserPassword, setBrowserPassword] = useState<string | null>(null);
  const [browserPasswordRequired, setBrowserPasswordRequired] = useState(false);
  const [browserPasswordError, setBrowserPasswordError] = useState<string | null>(null);
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserStatus, setBrowserStatus] = useState<string | null>(null);
  const [browserError, setBrowserError] = useState<string | null>(null);

  // Theme application (.dark class on <html>)
  useEffect(() => {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    const root = document.documentElement;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");

    const apply = () => {
      const shouldDark = theme === "dark" || (theme === "system" && mq.matches);
      root.classList.toggle("dark", shouldDark);
    };

    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  // Persist default output dir & lossy warning flag
  useEffect(() => {
    localStorage.setItem(DEFAULT_DIR_STORAGE_KEY, defaultOutputDir);
  }, [defaultOutputDir]);

  useEffect(() => {
    if (hideLossyWarning) {
      localStorage.setItem(LOSSY_WARNING_STORAGE_KEY, "1");
    } else {
      localStorage.removeItem(LOSSY_WARNING_STORAGE_KEY);
    }
  }, [hideLossyWarning]);

  // Track visited configuration tabs; reset if queue becomes empty
  useEffect(() => {
    if (activeTab === "media") setVisitedMediaTab(true);
    if (activeTab === "output") setVisitedOutputTab(true);
  }, [activeTab]);

  useEffect(() => {
    if (files.length === 0) {
      setVisitedMediaTab(false);
      setVisitedOutputTab(false);
    }
  }, [files.length]);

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
              return {
                ...prev,
                video: {
                  ...prev.video,
                  codecFamily: "av1",
                  preferGpu: true,
                  selectedGpuEncoder: av1Gpus[0],
                },
              };
            }
            if (hevcGpus.length > 0) {
              return {
                ...prev,
                video: {
                  ...prev.video,
                  codecFamily: "hevc",
                  preferGpu: true,
                  selectedGpuEncoder: hevcGpus[0],
                  crfValue: 28,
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
  }, [refreshGpu]);

  // Debounced real-time estimation
  useEffect(() => {
    if (files.length === 0) {
      setEstimate(null);
      return;
    }

    let cancelled = false;
    setEstimating(true);
    const timer = window.setTimeout(() => {
      estimateBatch(files, mediaConfig, gpuEncoders)
        .then((res) => {
          if (!cancelled) setEstimate(res);
        })
        .catch(() => {
          if (!cancelled) setEstimate(null);
        })
        .finally(() => {
          if (!cancelled) setEstimating(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [files, mediaConfig, gpuEncoders]);

  // Keep destination valid when toggling wantPack (hide rename_omega when packing)
  const handleChangeWantPack = useCallback((nextWantPack: boolean) => {
    setWantPack(nextWantPack);
    if (nextWantPack) {
      setDestinationKind((prev) => (prev === "rename_omega" ? "another_folder" : prev));
    }
  }, []);

  const openInBrowser = useCallback(async (archivePath: string, password: string | null) => {
    setActiveTab("browser");
    setBrowserArchivePath(archivePath);
    setBrowserLoading(true);
    setBrowserError(null);
    setBrowserStatus(null);
    setBrowserPasswordError(null);
    try {
      const listing = await inspectArchive(archivePath, password);
      if (listing.requires_password) {
        setBrowserListing(listing);
        setBrowserPasswordRequired(true);
        if (password !== null) {
          setBrowserPasswordError("Senha incorreta. Tente novamente.");
        }
      } else {
        setBrowserListing(listing);
        setBrowserPassword(password);
        setBrowserPasswordRequired(false);
      }
    } catch (err) {
      const parsed = parseCommandError(err);
      if (
        parsed.code === "PasswordRequired" ||
        parsed.code === "WrongPassword" ||
        parsed.message.toLowerCase().includes("password") ||
        parsed.message.toLowerCase().includes("encrypted")
      ) {
        setBrowserPasswordRequired(true);
        if (password !== null || parsed.code === "WrongPassword") {
          setBrowserPasswordError("Senha incorreta. Tente novamente.");
        }
      } else {
        setBrowserError(parsed.message);
      }
    } finally {
      setBrowserLoading(false);
    }
  }, []);

  const handlePickArchiveInBrowser = useCallback(async () => {
    const selected = await open({
      multiple: false,
      title: "Abrir Pacote Compactado",
      filters: [
        {
          name: "Pacotes Suportados",
          extensions: ["7z", "zip", "zst", "tzst"],
        },
      ],
    });
    if (typeof selected === "string" && selected.length > 0) {
      await openInBrowser(selected, null);
    }
  }, [openInBrowser]);

  const handlePathsAdded = useCallback(
    async (rawPaths: string[]) => {
      if (rawPaths.length === 0) return;
      setEntryError(null);

      // Single archive dropped when queue is empty (or while on Browser tab) -> open in Browser
      if (
        rawPaths.length === 1 &&
        isArchivePath(rawPaths[0]) &&
        (files.length === 0 || activeTab === "browser")
      ) {
        await openInBrowser(rawPaths[0], null);
        return;
      }

      setProbing(true);
      setProbeProgressText("Listando novos arquivos...");
      try {
        const collected = await collectInputFiles(rawPaths);
        if (collected.length === 0) {
          setEntryError("Nenhum arquivo encontrado nos caminhos selecionados.");
          return;
        }

        const existingPaths = new Set(files.map((f) => f.path));
        const newCollected = collected.filter((c) => !existingPaths.has(c.path));
        if (newCollected.length === 0) {
          return;
        }

        const probedNew: InputFileItem[] = [];
        for (let i = 0; i < newCollected.length; i++) {
          const item = newCollected[i];
          setProbeProgressText(
            `Analisando (${i + 1}/${newCollected.length}): ${getBasename(item.path)}`,
          );
          try {
            const res = await probeFile(item.path);
            probedNew.push({
              path: item.path,
              relativePath: item.relative_path,
              probe: res,
              included: true,
            });
          } catch {
            probedNew.push({
              path: item.path,
              relativePath: item.relative_path,
              probe: {
                path: item.path,
                size_bytes: item.size_bytes,
                format_name: "unknown",
                duration_s: null,
                bit_rate: null,
                streams: [],
                chapters: 0,
                category: "Other",
              },
              included: true,
            });
          }
        }

        setFiles((prev) => [...prev, ...probedNew]);

        if (probedNew.some((item) => item.probe.category === "Other")) {
          handleChangeWantPack(true);
        }
      } catch (err) {
        setEntryError(parseCommandError(err).message);
      } finally {
        setProbing(false);
        setProbeProgressText(null);
      }
    },
    [files, activeTab, openInBrowser, handleChangeWantPack],
  );

  // Global Tauri native drag-and-drop listener so drops work from any tab
  const onPathsAddedRef = useRef(handlePathsAdded);
  const openInBrowserRef = useRef(openInBrowser);
  const probingRef = useRef(probing);
  const activeTabRef = useRef(activeTab);
  const filesLengthRef = useRef(files.length);

  useEffect(() => {
    onPathsAddedRef.current = handlePathsAdded;
  }, [handlePathsAdded]);

  useEffect(() => {
    openInBrowserRef.current = openInBrowser;
  }, [openInBrowser]);

  useEffect(() => {
    probingRef.current = probing;
  }, [probing]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    filesLengthRef.current = files.length;
  }, [files.length]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;

    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) return;
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setIsDragging(true);
        } else if (payload.type === "leave") {
          setIsDragging(false);
        } else if (payload.type === "drop") {
          setIsDragging(false);
          if (probingRef.current || payload.paths.length === 0) return;

          const paths = payload.paths;
          const isSingleArchive = paths.length === 1 && isArchivePath(paths[0]);

          if (activeTabRef.current === "browser" && isSingleArchive) {
            void openInBrowserRef.current(paths[0], null);
            return;
          }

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

  const handleToggleMediaIncluded = useCallback((path: string, included: boolean) => {
    setFiles((prev) =>
      prev.map((item) => (item.path === path ? { ...item, included } : item)),
    );
  }, []);

  const handleRemovePaths = useCallback((pathsToRemove: string[]) => {
    const removeSet = new Set(pathsToRemove);
    setFiles((prev) => prev.filter((item) => !removeSet.has(item.path)));
  }, []);

  const handleClearAll = useCallback(() => {
    setFiles([]);
    setEstimate(null);
    setEntryError(null);
    setVisitedMediaTab(false);
    setVisitedOutputTab(false);
  }, []);

  const resetForNewBatch = useCallback(() => {
    cleanupMediaTemps().catch(() => {});
    setFiles([]);
    setEstimate(null);
    setExecStage("idle");
    setExecResults([]);
    setFinalizeResult(null);
    setExecError(null);
    setCurrentMediaPath(null);
    setCurrentMediaPercent(0);
    setMediaCompletedCount(0);
    setMediaTotalCount(0);
    setArchivePercent(0);
    setStageStartedAt(null);
    setFinishedDurationSeconds(null);
    batchStartedAtRef.current = null;
    setVisitedMediaTab(false);
    setVisitedOutputTab(false);
    setTrashUnavailablePrompt(false);
    setActiveTab("entry");
  }, []);

  // Derived summaries
  const checkedMediaItems = useMemo(
    () => files.filter((f) => f.probe.category !== "Other" && f.included),
    [files],
  );
  const documentItems = useMemo(
    () => files.filter((f) => f.probe.category === "Other"),
    [files],
  );
  const resolvedDefaultDir = useMemo(() => {
    if (defaultOutputDir.trim()) return defaultOutputDir.trim();
    if (files.length > 0) {
      const parent = getParentDir(files[0].path);
      return parent ? joinPath(parent, "OmegaCompress_Saida") : "OmegaCompress_Saida";
    }
    return "";
  }, [defaultOutputDir, files]);

  const effectiveTargetDir = customTargetDir.trim() || resolvedDefaultDir;

  const buildDestinationMode = useCallback(
    (allowPermanentDelete: boolean): DestinationMode => {
      if (destinationKind === "rename_omega" && !wantPack) {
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
    [destinationKind, wantPack, effectiveTargetDir],
  );

  const runFinalizeStep = useCallback(
    async (mergedResults: OptimizedItemResult[], allowPermanentDelete: boolean) => {
      setExecStage("finalizing");
      setStageStartedAt(Date.now());
      setArchivePercent(0);
      setExecError(null);
      const mode = buildDestinationMode(allowPermanentDelete);

      const unlistenArchive = await onArchiveProgress((payload) => {
        setArchivePercent(payload.percent);
      });

      try {
        const res = await finalizeBatchOutput(
          mergedResults,
          wantPack ? packConfig : null,
          mode,
        );
        setFinalizeResult(res);
        setTrashUnavailablePrompt(false);
        if (batchStartedAtRef.current != null) {
          setFinishedDurationSeconds(
            Math.max(1, Math.floor((Date.now() - batchStartedAtRef.current) / 1000)),
          );
        }
        setExecStage("done");
        cleanupMediaTemps().catch(() => {});
      } catch (err) {
        const parsed = parseCommandError(err);
        if (
          mode.mode === "replace_originals" &&
          !allowPermanentDelete &&
          (parsed.code === "TrashUnavailable" ||
            parsed.message.toLowerCase().includes("trash") ||
            parsed.message.toLowerCase().includes("lixeira"))
        ) {
          setTrashUnavailablePrompt(true);
          setExecStage("error");
          setExecError(
            "A Lixeira do sistema está indisponível para estes arquivos. Confirme se deseja excluir os originais permanentemente.",
          );
        } else {
          setExecStage("error");
          setExecError(parsed.message);
        }
      } finally {
        unlistenArchive();
      }
    },
    [buildDestinationMode, wantPack, packConfig],
  );

  const executeUnifiedPipeline = useCallback(async () => {
    if (files.length === 0) return;
    setActiveTab("status");
    setExecResults([]);
    setFinalizeResult(null);
    setExecError(null);
    setTrashUnavailablePrompt(false);
    setCurrentMediaPath(null);
    setCurrentMediaPercent(0);
    setMediaCompletedCount(0);
    setMediaTotalCount(checkedMediaItems.length);
    setArchivePercent(0);
    const now = Date.now();
    batchStartedAtRef.current = now;
    setFinishedDurationSeconds(null);

    let mediaOutcomeResults: OptimizedItemResult[] = [];
    let wasCancelled = false;

    if (checkedMediaItems.length > 0) {
      setExecStage("media");
      setStageStartedAt(now);
      const seenCompleted = new Set<string>();
      let lastPath: string | null = null;

      const unlistenMedia = await onMediaProgress((payload) => {
        if (lastPath && lastPath !== payload.path && !seenCompleted.has(lastPath)) {
          seenCompleted.add(lastPath);
          setMediaCompletedCount(seenCompleted.size);
        }
        lastPath = payload.path;
        setCurrentMediaPath(payload.path);
        setCurrentMediaPercent(payload.percent);
      });

      try {
        const outcome = await optimizeMediaBatch(
          checkedMediaItems,
          mediaConfig,
          gpuEncoders,
        );
        mediaOutcomeResults = outcome.results;
        wasCancelled = outcome.cancelled;
        setMediaCompletedCount(checkedMediaItems.length);
      } catch (err) {
        unlistenMedia();
        setExecStage("error");
        setExecError(parseCommandError(err).message);
        return;
      } finally {
        unlistenMedia();
      }
    }

    const mediaByPath = new Map(mediaOutcomeResults.map((r) => [r.originalPath, r]));
    const mergedResults: OptimizedItemResult[] = files.map((file) => {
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
          badge: wantPack ? "Incluído no pacote" : "Copiado sem alteração",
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
        badge: "Original mantido",
      };
    });

    setExecResults(mergedResults);
    lastMergedResultsRef.current = mergedResults;

    if (wasCancelled) {
      setExecStage("cancelled");
      cleanupMediaTemps().catch(() => {});
      return;
    }

    await runFinalizeStep(mergedResults, false);
  }, [files, checkedMediaItems, mediaConfig, gpuEncoders, wantPack, runFinalizeStep]);

  const handleRequestStart = useCallback(() => {
    if (files.length === 0 || probing) return;

    if (wantPack && packConfig.encrypt) {
      const effectiveFmt = resolveEffectivePackFormat(packConfig);
      if (effectiveFmt !== "zst") {
        if (!packConfig.password) {
          setActiveTab("output");
          setEntryError("Digite uma senha para proteger o pacote antes de iniciar.");
          return;
        }
        if (packConfig.password !== packConfig.passwordConfirm) {
          setActiveTab("output");
          setEntryError("As senhas do pacote não coincidem.");
          return;
        }
      }
    }

    if (checkedMediaItems.length > 0 && !hideLossyWarning) {
      setLossyModalOpen(true);
      return;
    }

    if (destinationKind === "replace_originals") {
      setConfirmReplaceModalOpen(true);
      return;
    }

    executeUnifiedPipeline();
  }, [
    files.length,
    probing,
    wantPack,
    packConfig,
    checkedMediaItems.length,
    hideLossyWarning,
    destinationKind,
    executeUnifiedPipeline,
  ]);

  const handleOpenFolder = useCallback(async (dirPath: string) => {
    try {
      await openFolderInExplorer(dirPath);
    } catch (err) {
      setExecError(parseCommandError(err).message);
    }
  }, []);

  const isRunning = execStage === "media" || execStage === "finalizing";
  const showBottomBar =
    activeTab === "entry" || activeTab === "media" || activeTab === "output";

  const hasPasswordError =
    wantPack &&
    packConfig.encrypt &&
    resolveEffectivePackFormat(packConfig) !== "zst" &&
    (!packConfig.password || packConfig.password !== packConfig.passwordConfirm);

  const totalEntryBytes = useMemo(
    () => files.reduce((acc, f) => acc + f.probe.size_bytes, 0),
    [files],
  );

  const completionOutputDir = useMemo(() => {
    if (finalizeResult?.archive_path) {
      return getParentDir(finalizeResult.archive_path);
    }
    const firstFinal = finalizeResult?.items.find((i) => i.final_path)?.final_path;
    if (firstFinal) return getParentDir(firstFinal);
    return effectiveTargetDir;
  }, [finalizeResult, effectiveTargetDir]);

  const completionSavedPct = useMemo(() => {
    const orig = execResults.reduce((acc, r) => acc + r.originalBytes, 0);
    if (orig <= 0) return 0;
    const finalBytes =
      finalizeResult?.archive_size_bytes != null
        ? finalizeResult.archive_size_bytes
        : execResults.reduce((acc, r) => acc + r.outputBytes, 0);
    return ((orig - finalBytes) / orig) * 100;
  }, [finalizeResult, execResults]);

  const estMin = estimate?.total_min_bytes ?? 0;
  const estMax = estimate?.total_max_bytes ?? 0;
  const estOrig = estimate?.total_original_bytes ?? 0;
  const estMid = (estMin + estMax) / 2;
  const estSavedPct = estOrig > 0 ? Math.max(0, ((estOrig - estMid) / estOrig) * 100) : 0;

  const overallMediaPercent = useMemo(() => {
    if (mediaTotalCount <= 0) return 0;
    const raw =
      ((mediaCompletedCount + Math.min(100, Math.max(0, currentMediaPercent)) / 100) /
        mediaTotalCount) *
      100;
    return Math.min(100, Math.max(0, raw));
  }, [mediaCompletedCount, currentMediaPercent, mediaTotalCount]);

  const tabs: { id: AppTab; label: string; Icon: typeof FolderInput }[] = [
    { id: "entry", label: `📥 Entrada (${files.length})`, Icon: FolderInput },
    { id: "media", label: "🎛️ Mídia", Icon: Film },
    { id: "output", label: "💾 Saída e Compactação", Icon: Save },
    {
      id: "status",
      label: execStage === "done" ? "📊 Status / Resultado ✓" : "📊 Status / Resultado",
      Icon: BarChart3,
    },
    { id: "browser", label: "🗂️ Abrir Pacote", Icon: PackageOpen },
    { id: "settings", label: "⚙️ Configurações", Icon: Settings },
    { id: "about", label: "ℹ️ Sobre", Icon: Info },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Global Drag Overlay when dragging over a non-entry tab */}
      {isDragging && activeTab !== "entry" && (
        <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center bg-emerald-950/55 backdrop-blur-xs p-6">
          <div className="rounded-3xl border-2 border-dashed border-emerald-400 bg-zinc-900/95 px-8 py-6 text-center shadow-2xl space-y-2 max-w-md">
            <Upload className="w-10 h-10 text-emerald-400 mx-auto" />
            <div className="text-lg font-bold text-white">
              {activeTab === "browser"
                ? "Solte um pacote para abrir ou arquivos para adicionar à fila"
                : "Solte aqui para adicionar arquivos à fila"}
            </div>
            <p className="text-xs text-zinc-300">
              Você será levado automaticamente para a aba Entrada após soltar os arquivos.
            </p>
          </div>
        </div>
      )}

      {/* Top Bar + Always-Visible Navigation Tabs */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-zinc-800/90 bg-white/90 dark:bg-zinc-950/90 backdrop-blur-xs">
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
              {isRunning && activeTab !== "status" && (
                <button
                  type="button"
                  onClick={() => setActiveTab("status")}
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 cursor-pointer animate-pulse"
                >
                  Processando em andamento · Ver Status
                </button>
              )}

              {execStage === "done" && (
                <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="font-bold text-emerald-800 dark:text-emerald-300">
                    ✅ Processamento Concluído!
                  </span>
                  {completionSavedPct > 0.1 && (
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      (-{completionSavedPct.toFixed(1)}%)
                    </span>
                  )}
                  {completionOutputDir && (
                    <button
                      type="button"
                      onClick={() => handleOpenFolder(completionOutputDir)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Abrir Pasta de Saída
                    </button>
                  )}
                  {activeTab !== "status" && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("status")}
                      className="px-2.5 py-1 rounded-lg bg-white/80 dark:bg-zinc-900/90 hover:bg-white dark:hover:bg-zinc-800 text-emerald-700 dark:text-emerald-300 font-semibold border border-emerald-500/30 transition cursor-pointer"
                    >
                      Ver Resultado
                    </button>
                  )}
                </div>
              )}

              <ModeSwitch
                mode={appMode}
                onChange={setAppMode}
                size="sm"
                disabled={isRunning}
              />
            </div>
          </div>

          <nav
            aria-label="Navegação Principal"
            className="flex items-center gap-1.5 overflow-x-auto pb-1"
          >
            {tabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`relative shrink-0 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition cursor-pointer ${
                    active
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-slate-600 dark:text-zinc-300 hover:bg-slate-200/70 dark:hover:bg-zinc-800/80"
                  }`}
                >
                  {t.label}
                  {t.id === "status" && isRunning && (
                    <span className="ml-1.5 inline-block w-2 h-2 rounded-full bg-amber-300 animate-ping" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 ${
          showBottomBar ? "pb-28" : ""
        }`}
      >
        {activeTab === "entry" && (
          <EntryTab
            files={files}
            loading={probing}
            isDragging={isDragging}
            progressText={probeProgressText}
            error={entryError}
            onPathsAdded={handlePathsAdded}
            onToggleMediaIncluded={handleToggleMediaIncluded}
            onRemovePaths={handleRemovePaths}
            onClearAll={handleClearAll}
          />
        )}

        {activeTab === "media" && (
          <MediaTab
            files={files}
            gpuEncoders={gpuEncoders}
            config={mediaConfig}
            onChange={handleChangeMediaConfig}
            onToggleFileIncluded={handleToggleMediaIncluded}
            estimate={estimate}
            estimating={estimating}
          />
        )}

        {activeTab === "output" && (
          <OutputTab
            wantPack={wantPack}
            onChangeWantPack={handleChangeWantPack}
            packConfig={packConfig}
            onChangePackConfig={handleChangePackConfig}
            destinationKind={destinationKind}
            onChangeDestinationKind={setDestinationKind}
            customTargetDir={customTargetDir}
            resolvedDefaultDir={resolvedDefaultDir}
            onChangeCustomTargetDir={setCustomTargetDir}
            itemCount={files.length}
            documentCount={documentItems.length}
          />
        )}

        {activeTab === "status" && (
          <StatusTab
            stage={execStage}
            results={execResults}
            finalizeResult={finalizeResult}
            wantPack={wantPack}
            currentMediaPath={currentMediaPath}
            currentMediaPercent={currentMediaPercent}
            overallMediaPercent={overallMediaPercent}
            mediaCompletedCount={mediaCompletedCount}
            mediaTotalCount={mediaTotalCount}
            archivePercent={archivePercent}
            stageStartedAt={stageStartedAt}
            finishedDurationSeconds={finishedDurationSeconds}
            fallbackOutputDir={effectiveTargetDir}
            errorMessage={execError}
            onCancel={() => cancelMediaBatch().catch(() => {})}
            onOpenArchive={(archivePath) =>
              openInBrowser(
                archivePath,
                wantPack && packConfig.encrypt ? packConfig.password : null,
              )
            }
            onOpenFolder={handleOpenFolder}
            onGoToEntry={() => setActiveTab("entry")}
            onResetForNewBatch={resetForNewBatch}
          />
        )}

        {activeTab === "browser" && (
          <ArchiveBrowser
            listing={browserListing}
            loading={browserLoading}
            passwordRequired={browserPasswordRequired}
            passwordError={browserPasswordError}
            statusMessage={browserStatus}
            error={browserError}
            onPickArchive={handlePickArchiveInBrowser}
            onSubmitPassword={(pw) => {
              if (browserArchivePath) openInBrowser(browserArchivePath, pw);
            }}
            onCancelPassword={() => {
              setBrowserPasswordRequired(false);
              setBrowserPasswordError(null);
            }}
            onExtractAllHere={async () => {
              if (!browserArchivePath) return;
              setBrowserLoading(true);
              setBrowserError(null);
              try {
                const outDir = await extractArchive(
                  browserArchivePath,
                  null,
                  null,
                  browserPassword,
                );
                setBrowserStatus(`Extraído para: ${outDir}`);
              } catch (err) {
                const parsed = parseCommandError(err);
                if (parsed.code === "PasswordRequired" || parsed.code === "WrongPassword") {
                  setBrowserPasswordRequired(true);
                  if (parsed.code === "WrongPassword") {
                    setBrowserPasswordError("Senha incorreta. Tente novamente.");
                  }
                } else {
                  setBrowserError(parsed.message);
                }
              } finally {
                setBrowserLoading(false);
              }
            }}
            onExtractSelected={async (selectedPaths, targetDir) => {
              if (!browserArchivePath) return;
              setBrowserLoading(true);
              setBrowserError(null);
              try {
                const outDir = await extractArchive(
                  browserArchivePath,
                  targetDir,
                  selectedPaths,
                  browserPassword,
                );
                setBrowserStatus(`Itens selecionados extraídos para: ${outDir}`);
              } catch (err) {
                const parsed = parseCommandError(err);
                if (parsed.code === "PasswordRequired" || parsed.code === "WrongPassword") {
                  setBrowserPasswordRequired(true);
                  if (parsed.code === "WrongPassword") {
                    setBrowserPasswordError("Senha incorreta. Tente novamente.");
                  }
                } else {
                  setBrowserError(parsed.message);
                }
              } finally {
                setBrowserLoading(false);
              }
            }}
            onPreviewEntry={async (entryPath) => {
              if (!browserArchivePath) return;
              setBrowserLoading(true);
              setBrowserError(null);
              try {
                await previewArchiveEntry(browserArchivePath, entryPath, browserPassword);
              } catch (err) {
                const parsed = parseCommandError(err);
                if (parsed.code === "PasswordRequired" || parsed.code === "WrongPassword") {
                  setBrowserPasswordRequired(true);
                  if (parsed.code === "WrongPassword") {
                    setBrowserPasswordError("Senha incorreta. Tente novamente.");
                  }
                } else {
                  setBrowserError(parsed.message);
                }
              } finally {
                setBrowserLoading(false);
              }
            }}
            onClose={() => {
              cleanupPreviewTemp().catch(() => {});
              setBrowserArchivePath(null);
              setBrowserListing(null);
              setBrowserPassword(null);
              setBrowserPasswordRequired(false);
              setBrowserPasswordError(null);
              setBrowserStatus(null);
              setBrowserError(null);
            }}
          />
        )}

        {activeTab === "settings" && (
          <SettingsTab
            theme={theme}
            onChangeTheme={setTheme}
            defaultOutputDir={defaultOutputDir}
            onChangeDefaultOutputDir={setDefaultOutputDir}
            hideLossyWarning={hideLossyWarning}
            onChangeHideLossyWarning={setHideLossyWarning}
          />
        )}

        {activeTab === "about" && (
          <AboutTab
            gpuEncoders={gpuEncoders}
            gpuLoading={gpuLoading}
            onRefreshGpu={refreshGpu}
          />
        )}
      </main>

      {/* Persistent Bottom Action Bar */}
      {showBottomBar && (
        <footer className="fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md shadow-lg">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 space-y-0.5">
              <div className="text-sm font-bold text-slate-900 dark:text-zinc-100 truncate">
                {files.length === 0
                  ? "Nenhum arquivo na fila"
                  : `${files.length} arquivo(s) · ${checkedMediaItems.length} mídia(s) · ${documentItems.length} documento(s)`}
              </div>
              <div className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                {wantPack
                  ? `Empacotar (${resolveEffectivePackFormat(packConfig).toUpperCase()})`
                  : "Manter arquivos separados"}{" "}
                ·{" "}
                {destinationKind === "another_folder"
                  ? "Pasta escolhida"
                  : destinationKind === "rename_omega"
                    ? "Renomear com _omega"
                    : "Substituir originais"}
              </div>
            </div>

            <div className="flex items-center gap-5 ml-auto">
              {files.length > 0 && (
                <div className="text-right">
                  <div className="flex items-center justify-end gap-2 text-xs font-medium text-slate-500 dark:text-zinc-400">
                    <span className="text-sky-600 dark:text-sky-400 font-semibold">
                      Entrada: {formatBytes(totalEntryBytes)}
                    </span>
                    <span>·</span>
                    <span>{estimating ? "Calculando estimativa..." : "Estimativa Final"}</span>
                  </div>
                  <div className="text-base sm:text-lg font-extrabold text-emerald-600 dark:text-emerald-400 leading-tight">
                    {estimate ? (
                      estMin === estMax ? (
                        <>
                          ~{formatBytes(estMin)}{" "}
                          <span className="text-xs sm:text-sm font-bold">
                            (-{estSavedPct.toFixed(0)}%)
                          </span>
                        </>
                      ) : (
                        <>
                          {formatBytes(estMin)} – {formatBytes(estMax)}{" "}
                          <span className="text-xs sm:text-sm font-bold">
                            (-{estSavedPct.toFixed(0)}%)
                          </span>
                        </>
                      )
                    ) : (
                      formatBytes(totalEntryBytes)
                    )}
                  </div>
                </div>
              )}

              {activeTab === "entry" && (
                <button
                  type="button"
                  disabled={files.length === 0 || probing || isRunning}
                  onClick={() =>
                    setActiveTab(checkedMediaItems.length > 0 ? "media" : "output")
                  }
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm sm:text-base font-bold shadow-md transition cursor-pointer shrink-0"
                >
                  {checkedMediaItems.length > 0 ? "Configurar Mídia" : "Configurar Saída"}
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}

              {activeTab === "media" && (
                <button
                  type="button"
                  disabled={files.length === 0 || probing || isRunning}
                  onClick={() => setActiveTab("output")}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm sm:text-base font-bold shadow-md transition cursor-pointer shrink-0"
                >
                  Escolher Saída e Destino
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}

              {activeTab === "output" &&
                (checkedMediaItems.length > 0 && !visitedMediaTab ? (
                  <button
                    type="button"
                    disabled={files.length === 0 || probing || isRunning}
                    onClick={() => setActiveTab("media")}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm sm:text-base font-bold shadow-md transition cursor-pointer shrink-0"
                  >
                    Revisar Mídia antes de Iniciar
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={files.length === 0 || probing || isRunning || hasPasswordError}
                    onClick={handleRequestStart}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm sm:text-base font-bold shadow-md transition cursor-pointer shrink-0"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    Iniciar Processamento
                  </button>
                ))}
            </div>
          </div>
        </footer>
      )}

      {/* Lossy Media Optimization Warning Modal */}
      <LossyWarningModal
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

      {/* Replace Originals Confirmation Modal */}
      {confirmReplaceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-red-500/35 bg-white dark:bg-zinc-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
                  Substituir Arquivos Originais?
                </h2>
                <p className="text-sm text-slate-600 dark:text-zinc-300">
                  Após o processamento ser concluído com sucesso, os arquivos originais selecionados serão enviados para a Lixeira do sistema.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmReplaceModalOpen(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmReplaceModalOpen(false);
                  executeUnifiedPipeline();
                }}
                className="px-4 py-2 rounded-xl text-sm font-bold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
              >
                Confirmar e Iniciar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Trash Unavailable Permanent Delete Modal */}
      {trashUnavailablePrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-red-500/40 bg-white dark:bg-zinc-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-slate-900 dark:text-zinc-100">
                  Lixeira Indisponível
                </h2>
                <p className="text-sm text-slate-600 dark:text-zinc-300">
                  Não foi possível mover os originais para a Lixeira (por exemplo, drive de rede ou unidade removível). Deseja excluir os originais permanentemente?
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTrashUnavailablePrompt(false)}
                className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Manter Originais
              </button>
              <button
                type="button"
                onClick={() => {
                  setTrashUnavailablePrompt(false);
                  runFinalizeStep(lastMergedResultsRef.current, true);
                }}
                className="px-4 py-2 rounded-xl text-sm font-bold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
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

export default App;
