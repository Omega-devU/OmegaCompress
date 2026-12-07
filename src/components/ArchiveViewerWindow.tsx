import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Layers, Monitor, Moon, PackageOpen, Sun, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import {
  cancelArchiveExtraction,
  cleanupPreviewTemp,
  extractArchive,
  getDefaultBrowseDir,
  inspectArchive,
  listFsDirectory,
  onArchiveProgress,
  onViewerOpenArchive,
  openFileWithOs,
  openFolderInExplorer,
  openMainWindow,
  previewArchiveEntry,
  revealWindow,
  sendPathsToCompressor,
  takePendingViewerTarget,
} from "../api";
import { ArchiveListing, ExtractConflictPolicy, FsListing, ThemeMode } from "../types";
import { installScrollbarDoubleClickJump } from "../utils/scrollbarJump";
import { type UiScaleMode } from "./SettingsTab";
import {
  ARCHIVE_DIALOG_EXTENSIONS,
  getBasename,
  getParentDir,
  isArchivePath,
} from "../utils/format";
import { ArchiveBrowser } from "./ArchiveBrowser";

const THEME_STORAGE_KEY = "omegacompress_theme";
const UI_SCALE_STORAGE_KEY = "omega_ui_scale";

function applyStoredUiScale() {
  const saved = localStorage.getItem(UI_SCALE_STORAGE_KEY) as UiScaleMode | null;
  const pxMap: Record<UiScaleMode, string> = {
    compact: "14.4px",
    default: "16px",
    large: "17.6px",
    xlarge: "19.2px",
  };
  document.documentElement.style.fontSize = (saved && pxMap[saved]) || "16px";
}

function readStoredTheme(): ThemeMode {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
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

export function ArchiveViewerWindow() {
  const { tr } = useI18n();
  const [theme, setTheme] = useState<ThemeMode>(readStoredTheme);
  const [archivePath, setArchivePath] = useState<string | null>(null);
  const [pendingArchivePath, setPendingArchivePath] = useState<string | null>(null);
  const [listing, setListing] = useState<ArchiveListing | null>(null);
  const [fsListing, setFsListing] = useState<FsListing | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [extractPercent, setExtractPercent] = useState<number | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [cancellingExtraction, setCancellingExtraction] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [lastExtractedDir, setLastExtractedDir] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const isExtractingRef = useRef(false);
  const extractionId = useRef<number | null>(null);
  const pendingPasswordAction = useRef<((password: string | null) => Promise<void>) | null>(null);
  const actionBusy = useRef(false);
  const themeMountedRef = useRef(false);

  // Sync Dark/Light theme with main window via localStorage
  useEffect(() => {
    const blockContextMenu = (e: MouseEvent) => e.preventDefault();
    window.addEventListener("contextmenu", blockContextMenu);
    const uninstallScrollbarJump = installScrollbarDoubleClickJump();
    applyStoredUiScale();
    const onScaleStorage = (e: StorageEvent) => {
      if (e.key === UI_SCALE_STORAGE_KEY) {
        applyStoredUiScale();
      }
    };
    window.addEventListener("storage", onScaleStorage);
    return () => {
      window.removeEventListener("contextmenu", blockContextMenu);
      window.removeEventListener("storage", onScaleStorage);
      uninstallScrollbarJump();
    };
  }, []);

  useEffect(() => {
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

    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        setTheme(readStoredTheme());
      }
    };

    apply();
    mq.addEventListener("change", apply);
    window.addEventListener("storage", onStorage);
    return () => {
      mq.removeEventListener("change", apply);
      window.removeEventListener("storage", onStorage);
    };
  }, [theme]);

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

  const handlePasswordOrGenericError = useCallback(
    (err: unknown, attemptedPassword: string | null): boolean => {
      const parsed = parseCommandError(err);
      if (
        parsed.code === "PasswordRequired" ||
        parsed.code === "WrongPassword"
      ) {
        setPasswordRequired(true);
        if (attemptedPassword !== null || parsed.code === "WrongPassword") {
          setPasswordError(tr("Senha incorreta. Tente novamente.", "Incorrect password. Please try again."));
        }
        return true;
      }
      setPasswordRequired(false);
      const incomplete = /unexpected end of (?:archive|data)/i.test(parsed.message);
      setError(incomplete
        ? tr("Pacote incompleto. Verifique se todas as partes estão na mesma pasta.", "Incomplete archive. Check that all volumes are in the same folder.")
        : parsed.message);
      return false;
    },
    [tr],
  );

  const browsePcFolder = useCallback(async (dirPath: string | null) => {
    if (actionBusy.current) return false;
    setLoading(true);
    setError(null);
    try {
      const fsRes = await listFsDirectory(dirPath);
      cleanupPreviewTemp().catch(() => {});
      setArchivePath(null);
      setPendingArchivePath(null);
      setListing(null);
      setPassword(null);
      pendingPasswordAction.current = null;
      setPasswordRequired(false);
      setPasswordError(null);
      setStatus(null);
      setLastExtractedDir(null);
      setFsListing(fsRes);
      return true;
    } catch (err) {
      setError(parseCommandError(err).message);
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const openArchive = useCallback(
    async (targetPath: string, pw: string | null) => {
      if (actionBusy.current) return false;
      pendingPasswordAction.current = null;
      setPendingArchivePath(targetPath);
      setLoading(true);
      setError(null);
      setStatus(null);
      setLastExtractedDir(null);
      setPasswordError(null);
      try {
        const res = await inspectArchive(targetPath, pw);
        if (res.requires_password) {
          setPasswordRequired(true);
          if (pw !== null) {
            setPasswordError(tr("Senha incorreta. Tente novamente.", "Incorrect password. Please try again."));
          }
        } else {
          setArchivePath(res.archive_path || targetPath);
          setPendingArchivePath(null);
          setListing(res);
          setPassword(pw);
          setPasswordRequired(false);
        }
        return true;
      } catch (err) {
        const isPasswordErr = handlePasswordOrGenericError(err, pw);
        if (!isPasswordErr) {
          setPendingArchivePath(null);
        }
        return isPasswordErr;
      } finally {
        setLoading(false);
      }
    },
    [handlePasswordOrGenericError],
  );

  const navigateAddress = useCallback(
    async (rawInput: string) => {
      const trimmed = rawInput.trim();
      if (isArchivePath(trimmed)) {
        return openArchive(trimmed, null);
      }
      return browsePcFolder(trimmed || null);
    },
    [browsePcFolder, openArchive],
  );

  const openArchiveRef = useRef(openArchive);
  const browsePcFolderRef = useRef(browsePcFolder);

  useEffect(() => {
    openArchiveRef.current = openArchive;
  }, [openArchive]);

  useEffect(() => {
    browsePcFolderRef.current = browsePcFolder;
  }, [browsePcFolder]);

  // Load initial pending archive (from CLI / Status) or browse default PC folder
  useEffect(() => {
    let unlistenOpen: (() => void) | undefined;
    let disposed = false;

    takePendingViewerTarget()
      .then(async (target) => {
        if (disposed) return;
        if (target?.archive_path) {
          await openArchiveRef.current(target.archive_path, target.password);
        } else {
          const defaultDir = await getDefaultBrowseDir().catch(() => "");
          if (!disposed) {
            await browsePcFolderRef.current(defaultDir || null);
          }
        }
      })
      .catch(async () => {
        if (!disposed) {
          await browsePcFolderRef.current(null);
        }
      });

    onViewerOpenArchive((target) => {
      if (!disposed && target?.archive_path) {
        void openArchiveRef.current(target.archive_path, target.password);
      }
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenOpen = fn;
      })
      .catch(() => {});

    let unlistenProgress: (() => void) | undefined;
    onArchiveProgress((ev) => {
      if (!disposed && isExtractingRef.current) {
        setExtractPercent(Math.max(0, Math.min(100, ev.percent)));
      }
    })
      .then((fn) => {
        if (disposed) fn();
        else unlistenProgress = fn;
      })
      .catch(() => {});

    const onBeforeUnload = () => {
      cleanupPreviewTemp().catch(() => {});
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      disposed = true;
      unlistenOpen?.();
      unlistenProgress?.();
      window.removeEventListener("beforeunload", onBeforeUnload);
      cleanupPreviewTemp().catch(() => {});
    };
  }, []);

  // Drag-and-drop support directly on the standalone Viewer window (archives or folders)
  useEffect(() => {
    let unlistenDrop: (() => void) | undefined;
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
          if (payload.paths.length === 0) return;
          if (actionBusy.current) return;
          if (payload.paths.length > 1) {
            setError(tr("Solte um pacote ou uma pasta por vez.", "Drop one archive or folder at a time."));
            return;
          }
          const dropped = payload.paths[0];
          if (isArchivePath(dropped)) {
            void openArchiveRef.current(dropped, null);
          } else {
            browsePcFolderRef.current(dropped).then((ok) => {
              if (!ok && !disposed) {
                setError(
                  tr(
                    "Solte um pacote compactado (.zip, .7z, .zst, .zstd, .tar.zst, .rar...) ou uma pasta para explorar.",
                    "Drop a compressed archive (.zip, .7z, .zst, .zstd, .tar.zst, .rar...) or a folder to browse.",
                  ),
                );
              }
            });
          }
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlistenDrop = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlistenDrop?.();
    };
  }, [tr]);

  const handlePickArchive = useCallback(async () => {
    const selected = await open({
      multiple: false,
      title: tr("Abrir Pacote Compactado", "Open Compressed Archive"),
      filters: [
        {
          name: tr("Pacotes Suportados", "Supported Archives"),
          extensions: ARCHIVE_DIALOG_EXTENSIONS,
        },
      ],
    });
    if (typeof selected === "string" && selected.length > 0) {
      await openArchive(selected, null);
    }
  }, [openArchive, tr]);

  const cycleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode =
        prev === "system" ? "light" : prev === "light" ? "dark" : "system";
      localStorage.setItem(THEME_STORAGE_KEY, next);
      return next;
    });
  }, []);

  const runArchiveAction = async (
    action: (password: string | null) => Promise<void>, attemptedPassword: string | null,
  ) => {
    if (actionBusy.current) return;
    actionBusy.current = true;
    setLoading(true);
    setError(null);
    setPasswordError(null);
    setStatus(null);
    setLastExtractedDir(null);
    try {
      await action(attemptedPassword);
      setPassword(attemptedPassword);
      setPasswordRequired(false);
      pendingPasswordAction.current = null;
    } catch (err) {
      const code = parseCommandError(err).code;
      if (code === "Cancelled") {
        pendingPasswordAction.current = null;
        setPasswordRequired(false);
        setStatus(tr("Extração cancelada", "Extraction cancelled"));
      } else if (code === "PasswordRequired" || code === "WrongPassword") {
        pendingPasswordAction.current = action;
        setPasswordRequired(true);
        if (attemptedPassword !== null) setPasswordError(tr("Senha incorreta. Tente novamente.", "Incorrect password. Please try again."));
      } else {
        pendingPasswordAction.current = null;
        setPasswordRequired(false);
        setError(parseCommandError(err).message);
      }
    } finally {
      actionBusy.current = false;
      setLoading(false);
    }
  };

  const requestExtraction = (
    paths: string[] | null, destination: string | null, policy?: ExtractConflictPolicy,
  ) => {
    if (!archivePath) return;
    const target = archivePath;
    void runArchiveAction(async (secret) => {
      const requestId = Date.now();
      extractionId.current = requestId;
      isExtractingRef.current = true;
      setExtracting(true);
      setExtractPercent(null);
      try {
        const { directory, extracted, skipped, renamed } = await extractArchive(requestId, target, destination, paths, secret, policy);
        setLastExtractedDir(directory);
        setStatus(tr(
          `${extracted} extraído(s) · ${skipped} pulado(s) · ${renamed} renomeado(s) — ${directory}`,
          `${extracted} extracted · ${skipped} skipped · ${renamed} renamed — ${directory}`,
        ));
      } finally {
        extractionId.current = null;
        isExtractingRef.current = false;
        setExtracting(false);
        setCancellingExtraction(false);
        setExtractPercent(null);
      }
    }, password);
  };

  async function cancelExtraction() {
    const requestId = extractionId.current;
    if (requestId === null || cancellingExtraction) return;
    setCancellingExtraction(true);
    try {
      const accepted = await cancelArchiveExtraction(requestId);
      if (!accepted && extractionId.current === requestId) setCancellingExtraction(false);
    } catch (err) {
      if (extractionId.current === requestId) {
        setError(parseCommandError(err).message);
        setCancellingExtraction(false);
      }
    }
  }

  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  const themeLabel =
    theme === "light"
      ? tr("Claro", "Light")
      : theme === "dark"
        ? tr("Escuro", "Dark")
        : tr("Sistema", "System");

  return (
    <div className="h-dvh flex flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-zinc-950 dark:text-zinc-100">
      {isDragging && (
        <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center bg-emerald-950/55 backdrop-blur-xs p-6">
          <div className="rounded-3xl border-2 border-dashed border-emerald-400 bg-zinc-900/95 px-8 py-6 text-center shadow-2xl space-y-2 max-w-md">
            <Upload className="w-10 h-10 text-emerald-400 mx-auto" />
            <div className="text-lg font-bold text-white">
              {tr("Solte o pacote ou pasta aqui", "Drop archive or folder here")}
            </div>
            <p className="text-xs text-zinc-300">
              {tr(
                "Explore pastas do PC ou abra pacotes .zip, .7z, .zst, .zstd, .tar.zst, .rar e outros.",
                "Browse PC folders or open .zip, .7z, .zst, .zstd, .tar.zst, .rar archives, and more.",
              )}
            </p>
          </div>
        </div>
      )}

      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-zinc-800/90 bg-paper/90 dark:bg-zinc-950/90 backdrop-blur-xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1 rounded-xl bg-zinc-900 border border-zinc-800 shadow-xs shrink-0">
              <img
                src="/logo-icon.png"
                alt="OmegaCompress"
                className="w-7 h-7 object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold tracking-tight text-sm sm:text-base">
                  {tr("Visualizador de Pacotes e Arquivos", "Archive & File Viewer")}
                </span>
                {archivePath && (
                  <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 truncate max-w-[320px]">
                    <PackageOpen className="w-3 h-3 shrink-0" />
                    {getBasename(archivePath)}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                {tr(
                  "Navegue pelo PC, abra pacotes compactados, pré-visualize ou envie para compactação",
                  "Browse your PC, open archives, preview files, or send items to compression",
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={cycleTheme}
              title={tr(
                `Tema: ${themeLabel} (clique para alternar)`,
                `Theme: ${themeLabel} (click to switch)`,
              )}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer"
            >
              <ThemeIcon className="w-3.5 h-3.5 text-slate-600 dark:text-zinc-300" />
              <span className="hidden sm:inline">{themeLabel}</span>
            </button>
            <button
              type="button"
              onClick={handlePickArchive}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {listing
                ? tr("Abrir Outro", "Open Another")
                : tr("Selecionar Pacote", "Select Archive")}
            </button>
            <button
              type="button"
              onClick={() => {
                openMainWindow().catch((err) => setError(parseCommandError(err).message));
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              {tr("Abrir Compressor", "Open Compressor")}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 min-h-0 flex flex-col w-full max-w-6xl mx-auto px-4 sm:px-6 py-4">
        <ArchiveBrowser
          listing={listing}
          fsListing={fsListing}
          loading={loading}
          extractPercent={extractPercent}
          extracting={extracting}
          cancellingExtraction={cancellingExtraction}
          onCancelExtraction={cancelExtraction}
          passwordTarget={pendingArchivePath ?? archivePath}
          onRefresh={() => {
            if (archivePath) void openArchive(archivePath, password);
            else void browsePcFolder(fsListing?.current_path ?? null);
          }}
          passwordRequired={passwordRequired}
          passwordError={passwordError}
          statusMessage={status}
          lastExtractedDir={lastExtractedDir}
          error={error}
          onDismissStatus={() => {
            setStatus(null);
            setLastExtractedDir(null);
          }}
          onOpenExtractedDir={(dirPath) => {
            openFolderInExplorer(dirPath).catch((err) => setError(parseCommandError(err).message));
          }}
          onSubmitPassword={(pw) => {
            if (actionBusy.current || loading) return;
            const action = pendingPasswordAction.current;
            if (action) {
              void runArchiveAction(action, pw);
              return;
            }
            const target = pendingArchivePath ?? archivePath;
            if (target) void openArchive(target, pw);
          }}
          onCancelPassword={() => {
            if (actionBusy.current) return;
            pendingPasswordAction.current = null;
            setPasswordRequired(false);
            setPasswordError(null);
            const target = pendingArchivePath ?? archivePath;
            setPendingArchivePath(null);
            if (!listing) {
              const parent = target ? getParentDir(target) : null;
              void browsePcFolder(parent);
            }
          }}
          onExtractAllHere={() => requestExtraction(null, null)}
          onExtractSelected={requestExtraction}
          onPreviewEntry={(entryPath) => {
            const target = archivePath;
            if (target) void runArchiveAction(async (secret) => {
              await previewArchiveEntry(target, entryPath, secret);
            }, password);
          }}
          onClose={() => {
            const target = archivePath ?? pendingArchivePath;
            const parent = target ? getParentDir(target) : null;
            void browsePcFolder(parent);
          }}
          onStepOutToPcFolder={(dirPath) => {
            void browsePcFolder(dirPath);
          }}
          onNavigatePcFolder={(dirPath) => {
            void browsePcFolder(dirPath);
          }}
          onOpenArchiveFromPc={(nextArchivePath) => {
            void openArchive(nextArchivePath, null);
          }}
          onOpenPcFile={(filePath) => {
            openFileWithOs(filePath).catch((err) => setError(parseCommandError(err).message));
          }}
          onOpenFolderInExplorer={(dirPath) => {
            openFolderInExplorer(dirPath).catch((err) => setError(parseCommandError(err).message));
          }}
          onSendToCompressor={(paths) => {
            sendPathsToCompressor(paths)
              .then(() => setStatus(tr(`${paths.length} item(ns) enviado(s) para o Compressor.`, `${paths.length} item(s) sent to the Compressor.`)))
              .catch((err) => setError(parseCommandError(err).message));
          }}
          onNavigateAddress={navigateAddress}
        />
      </main>
    </div>
  );
}
