import { CheckCircle2, RotateCcw, Shield } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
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
  onArchiveProgress,
  onMediaProgress,
  optimizeMediaBatch,
  previewArchiveEntry,
  probeFile,
} from "./api";
import { ArchiveBrowser } from "./components/ArchiveBrowser";
import { ArchivePanel } from "./components/ArchivePanel";
import { DestinationPanel } from "./components/DestinationPanel";
import { DropZone } from "./components/DropZone";
import { ExecutionView } from "./components/ExecutionView";
import { LossyWarningModal } from "./components/LossyWarningModal";
import { MediaPanel } from "./components/MediaPanel";
import { TriageScreen } from "./components/TriageScreen";
import {
  AppScreen,
  ArchiveListing,
  ArchivePackConfig,
  ArchiveProgressEvent,
  BatchEstimate,
  DestinationMode,
  FinalizeResult,
  InputFileItem,
  MediaConfig,
  MediaProgressEvent,
  OptimizedItemResult,
} from "./types";
import { getBasename, isArchivePath } from "./utils/format";

const LOSSY_WARNING_STORAGE_KEY = "omegacompress_hide_lossy_warning";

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
  return {
    mode: "basic",
    video: {
      enabled: true,
      tier: "medium",
      scaleMode: "Original",
      useLegacyVp9: false,
      preferGpu: gpuEncoders.length > 0,
      selectedGpuEncoder: gpuEncoders[0] ?? null,
      rateMode: "crf",
      crfValue: 40,
      vbrKbps: 2000,
      preset: 7,
      denoise: true,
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
    format: "7z",
    level: 7,
    encrypt: false,
    password: "",
    passwordConfirm: "",
    archiveName: "OmegaPack",
  };
}

export function App() {
  const [screen, setScreen] = useState<AppScreen>("entry");
  const [gpuEncoders, setGpuEncoders] = useState<string[]>([]);
  const [files, setFiles] = useState<InputFileItem[]>([]);
  const [mediaConfig, setMediaConfig] = useState<MediaConfig>(() => defaultMediaConfig([]));
  const [archiveConfig, setArchiveConfig] = useState<ArchivePackConfig>(defaultArchiveConfig);
  const [wantPack, setWantPack] = useState<boolean>(false);
  const [cameFromExecution, setCameFromExecution] = useState<boolean>(false);

  // Entry / triage loading state
  const [probing, setProbing] = useState(false);
  const [probeProgressText, setProbeProgressText] = useState<string | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);

  // Lossy warning modal
  const [lossyModalOpen, setLossyModalOpen] = useState(false);

  // Live estimation
  const [estimate, setEstimate] = useState<BatchEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);

  // Media execution
  const [optimizing, setOptimizing] = useState(false);
  const [mediaProgress, setMediaProgress] = useState<MediaProgressEvent | null>(null);
  const [completedMediaCount, setCompletedMediaCount] = useState(0);
  const [optimizedResults, setOptimizedResults] = useState<OptimizedItemResult[]>([]);
  const [execError, setExecError] = useState<string | null>(null);

  // Destination & packing
  const [finalizing, setFinalizing] = useState(false);
  const [archiveProgress, setArchiveProgress] = useState<ArchiveProgressEvent | null>(null);
  const [destError, setDestError] = useState<string | null>(null);
  const [trashUnavailablePrompt, setTrashUnavailablePrompt] = useState(false);
  const [finalizeResult, setFinalizeResult] = useState<FinalizeResult | null>(null);

  // Archive Browser
  const [browserArchivePath, setBrowserArchivePath] = useState<string | null>(null);
  const [browserPassword, setBrowserPassword] = useState<string | null>(null);
  const [browserListing, setBrowserListing] = useState<ArchiveListing | null>(null);
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserPasswordRequired, setBrowserPasswordRequired] = useState(false);
  const [browserPasswordError, setBrowserPasswordError] = useState<string | null>(null);
  const [browserStatus, setBrowserStatus] = useState<string | null>(null);
  const [browserError, setBrowserError] = useState<string | null>(null);

  // Background GPU detection on startup (cached in Rust)
  useEffect(() => {
    detectGpu()
      .then((encoders) => {
        setGpuEncoders(encoders);
        setMediaConfig((prev) => ({
          ...prev,
          video: {
            ...prev.video,
            preferGpu: encoders.length > 0,
            selectedGpuEncoder: encoders[0] ?? null,
          },
        }));
      })
      .catch(() => {
        setGpuEncoders([]);
      });
  }, []);

  // Cleanup preview temp on unmount
  useEffect(() => {
    return () => {
      cleanupPreviewTemp().catch(() => {});
    };
  }, []);

  // Debounced live size estimation when on MediaPanel
  useEffect(() => {
    if (screen !== "media" || files.length === 0) return;
    let active = true;
    const timer = setTimeout(() => {
      setEstimating(true);
      estimateBatch(files, mediaConfig)
        .then((res) => {
          if (active) setEstimate(res);
        })
        .catch(() => {
          if (active) setEstimate(null);
        })
        .finally(() => {
          if (active) setEstimating(false);
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [screen, files, mediaConfig]);

  const resetAll = useCallback(() => {
    if (browserArchivePath) {
      cleanupPreviewTemp().catch(() => {});
    }
    cleanupMediaTemps().catch(() => {});
    setScreen("entry");
    setFiles([]);
    setMediaConfig(defaultMediaConfig(gpuEncoders));
    setArchiveConfig(defaultArchiveConfig());
    setWantPack(false);
    setCameFromExecution(false);
    setEntryError(null);
    setProbeProgressText(null);
    setEstimate(null);
    setOptimizedResults([]);
    setExecError(null);
    setDestError(null);
    setTrashUnavailablePrompt(false);
    setFinalizeResult(null);
    setBrowserArchivePath(null);
    setBrowserPassword(null);
    setBrowserListing(null);
    setBrowserPasswordRequired(false);
    setBrowserPasswordError(null);
    setBrowserStatus(null);
    setBrowserError(null);
  }, [browserArchivePath, gpuEncoders]);

  const openInBrowser = useCallback(async (archivePath: string, password: string | null) => {
    setScreen("browser");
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

  const handlePathsSelected = useCallback(
    async (rawPaths: string[]) => {
      if (rawPaths.length === 0) return;
      setEntryError(null);

      // Single .7z or .zip file -> open directly in Simple Package Browser (Sec 9)
      if (rawPaths.length === 1 && isArchivePath(rawPaths[0])) {
        await openInBrowser(rawPaths[0], null);
        return;
      }

      setProbing(true);
      setProbeProgressText("Listando arquivos...");
      try {
        const collected = await collectInputFiles(rawPaths);
        if (collected.length === 0) {
          setEntryError("Nenhum arquivo encontrado nos caminhos selecionados.");
          setProbing(false);
          setProbeProgressText(null);
          return;
        }

        const probed: InputFileItem[] = [];
        for (let i = 0; i < collected.length; i++) {
          const item = collected[i];
          setProbeProgressText(
            `Inspecionando (${i + 1}/${collected.length}): ${getBasename(item.path)}`,
          );
          try {
            const res = await probeFile(item.path);
            probed.push({
              path: item.path,
              relativePath: item.relative_path,
              probe: res,
            });
          } catch {
            probed.push({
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
            });
          }
        }

        setFiles(probed);
        const hasMedia = probed.some((f) => f.probe.category !== "Other");
        if (!hasMedia) {
          // Docs-only -> skip straight to General Compression Engine (Sec 3)
          setOptimizedResults(
            probed.map((f) => ({
              originalPath: f.path,
              relativePath: f.relativePath,
              outputPath: f.path,
              originalBytes: f.probe.size_bytes,
              outputBytes: f.probe.size_bytes,
              savedBytes: 0,
              savedPercent: 0,
              status: "passthrough",
              badge: "Documento / Arquivo geral",
            })),
          );
          setWantPack(true);
          setCameFromExecution(false);
          setScreen("archive_config");
        } else {
          setScreen("triage");
        }
      } catch (err) {
        setEntryError(String(err));
      } finally {
        setProbing(false);
        setProbeProgressText(null);
      }
    },
    [openInBrowser],
  );

  function handleTriageOptimize() {
    if (localStorage.getItem(LOSSY_WARNING_STORAGE_KEY) === "1") {
      setScreen("media");
    } else {
      setLossyModalOpen(true);
    }
  }

  function handleTriagePackOnly() {
    setOptimizedResults(
      files.map((f) => ({
        originalPath: f.path,
        relativePath: f.relativePath,
        outputPath: f.path,
        originalBytes: f.probe.size_bytes,
        outputBytes: f.probe.size_bytes,
        savedBytes: 0,
        savedPercent: 0,
        status: "passthrough",
        badge: "Original mantido (sem otimização de mídia)",
      })),
    );
    setWantPack(true);
    setCameFromExecution(false);
    setScreen("archive_config");
  }

  async function startMediaOptimization() {
    setScreen("executing");
    setOptimizing(true);
    setMediaProgress(null);
    setCompletedMediaCount(0);
    setOptimizedResults([]);
    setExecError(null);

    let lastPath: string | null = null;
    const unlisten = await onMediaProgress((payload) => {
      if (lastPath && lastPath !== payload.path) {
        setCompletedMediaCount((c) => c + 1);
      }
      lastPath = payload.path;
      setMediaProgress(payload);
    });

    try {
      const { results, cancelled } = await optimizeMediaBatch(files, mediaConfig);
      setOptimizedResults(results);
      setCompletedMediaCount(files.length);
      if (cancelled) {
        setExecError("Otimização cancelada pelo usuário. Arquivos temporários removidos.");
      }
    } catch (err) {
      setExecError(parseCommandError(err).message);
    } finally {
      unlisten();
      setOptimizing(false);
    }
  }

  async function executeFinalize(mode: DestinationMode) {
    setFinalizing(true);
    setArchiveProgress(null);
    setDestError(null);

    const unlisten = await onArchiveProgress((payload) => {
      setArchiveProgress(payload);
    });

    try {
      const res = await finalizeBatchOutput(
        optimizedResults,
        wantPack ? archiveConfig : null,
        mode,
      );
      setFinalizeResult(res);
      setTrashUnavailablePrompt(false);
      setScreen("done");
    } catch (err) {
      const parsed = parseCommandError(err);
      if (
        mode.mode === "replace_originals" &&
        !mode.allow_permanent_delete &&
        (parsed.code === "TrashUnavailable" ||
          parsed.message.toLowerCase().includes("trash") ||
          parsed.message.toLowerCase().includes("lixeira"))
      ) {
        setTrashUnavailablePrompt(true);
      } else {
        setDestError(parsed.message);
      }
    } finally {
      unlisten();
      setFinalizing(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Top Bar */}
      <header className="border-b border-slate-200 dark:border-zinc-800/80 bg-white/80 dark:bg-zinc-950/80 backdrop-blur-xs sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-5 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-xl bg-emerald-600 text-white">
              <Shield className="w-4 h-4" />
            </div>
            <span className="font-semibold tracking-tight text-base">OmegaCompress</span>
          </div>

          {screen !== "entry" && (
            <button
              type="button"
              onClick={resetAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Novo Lote
            </button>
          )}
        </div>
      </header>

      {/* Main Stage */}
      <main className="flex-1 flex items-center justify-center p-5 sm:p-8">
        {screen === "entry" && (
          <DropZone
            loading={probing}
            progressText={probeProgressText}
            error={entryError}
            onPathsSelected={handlePathsSelected}
          />
        )}

        {screen === "triage" && (
          <TriageScreen
            files={files}
            onOptimizeMedia={handleTriageOptimize}
            onPackOnly={handleTriagePackOnly}
            onReset={resetAll}
          />
        )}

        {screen === "media" && (
          <MediaPanel
            files={files}
            gpuEncoders={gpuEncoders}
            config={mediaConfig}
            onChange={setMediaConfig}
            estimate={estimate}
            estimating={estimating}
            onBack={() => setScreen("triage")}
            onStart={startMediaOptimization}
          />
        )}

        {screen === "executing" && (
          <ExecutionView
            totalFiles={files.length}
            running={optimizing}
            progress={mediaProgress}
            completedCount={completedMediaCount}
            results={optimizedResults}
            error={execError}
            onCancel={() => cancelMediaBatch().catch(() => {})}
            onChoosePack={() => {
              setWantPack(true);
              setCameFromExecution(true);
              setScreen("archive_config");
            }}
            onChooseLoose={() => {
              setWantPack(false);
              setCameFromExecution(true);
              setScreen("destination");
            }}
            onReset={resetAll}
          />
        )}

        {screen === "archive_config" && (
          <ArchivePanel
            itemCount={optimizedResults.length}
            config={archiveConfig}
            onChange={setArchiveConfig}
            onBack={() => {
              if (cameFromExecution) {
                setScreen("executing");
              } else {
                const hasMedia = files.some((f) => f.probe.category !== "Other");
                setScreen(hasMedia ? "triage" : "entry");
              }
            }}
            onContinue={() => setScreen("destination")}
          />
        )}

        {screen === "destination" && (
          <DestinationPanel
            packing={wantPack}
            running={finalizing}
            progress={archiveProgress}
            error={destError}
            trashUnavailablePrompt={trashUnavailablePrompt}
            onDismissTrashPrompt={() => setTrashUnavailablePrompt(false)}
            onConfirmPermanentDelete={() =>
              executeFinalize({ mode: "replace_originals", allow_permanent_delete: true })
            }
            onBack={() => setScreen(wantPack ? "archive_config" : "executing")}
            onFinalize={executeFinalize}
          />
        )}

        {screen === "done" && finalizeResult && (
          <div className="w-full max-w-xl mx-auto rounded-2xl border border-emerald-500/30 bg-white dark:bg-zinc-900 p-6 shadow-sm space-y-5">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">
                  Operação Concluída
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  {finalizeResult.archive_path
                    ? `Pacote gerado: ${getBasename(finalizeResult.archive_path)}`
                    : `${finalizeResult.items.length} arquivo(s) gravado(s) no destino.`}
                </p>
              </div>
            </div>

            <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-100 dark:border-zinc-800 p-3 space-y-1 text-xs font-mono text-slate-600 dark:text-zinc-300">
              {finalizeResult.archive_path ? (
                <div>{finalizeResult.archive_path}</div>
              ) : (
                finalizeResult.items.map((item) => (
                  <div key={item.original_path}>{item.final_path}</div>
                ))
              )}
            </div>

            <div className="flex justify-end gap-2">
              {finalizeResult.archive_path && (
                <button
                  type="button"
                  onClick={() =>
                    openInBrowser(
                      finalizeResult.archive_path!,
                      archiveConfig.encrypt ? archiveConfig.password : null,
                    )
                  }
                  className="px-4 py-2 rounded-xl text-sm font-medium border border-slate-300 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  Abrir no Navegador de Pacotes
                </button>
              )}
              <button
                type="button"
                onClick={resetAll}
                className="px-5 py-2 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                Concluir / Novo Lote
              </button>
            </div>
          </div>
        )}

        {screen === "browser" && (
          <ArchiveBrowser
            listing={browserListing}
            loading={browserLoading}
            passwordRequired={browserPasswordRequired}
            passwordError={browserPasswordError}
            statusMessage={browserStatus}
            error={browserError}
            onSubmitPassword={(pw) => {
              if (browserArchivePath) openInBrowser(browserArchivePath, pw);
            }}
            onCancelPassword={resetAll}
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
            onClose={resetAll}
          />
        )}
      </main>

      <LossyWarningModal
        open={lossyModalOpen}
        onCancel={() => setLossyModalOpen(false)}
        onConfirm={(dontShowAgain) => {
          if (dontShowAgain) {
            localStorage.setItem(LOSSY_WARNING_STORAGE_KEY, "1");
          }
          setLossyModalOpen(false);
          setScreen("media");
        }}
      />
    </div>
  );
}

export default App;
