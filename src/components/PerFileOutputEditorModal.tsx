import { useId, useMemo, useState } from "react";
import {
  ArrowDownZA,
  ArrowUpAZ,
  ChevronDown,
  FileText,
  Film,
  ImageIcon,
  Layers,
  List,
  Music,
  RotateCcw,
  SlidersHorizontal,
  Tag,
  X,
} from "lucide-react";
import { openFileWithOs } from "../api";
import { useI18n } from "../i18n";
import {
  ArchiveFormat,
  ArchivePackConfig,
  Category,
  CustomPackSpec,
  FileOutputAction,
  InputFileItem,
  MediaConfig,
  OutputAdvancedConfig,
  OutputBlockAction,
  OutputBlockRule,
} from "../types";
import { formatBytes, getBasename } from "../utils/format";
import { defaultPackLevel, getLowerExtension, mediaAction } from "../utils/media";
import {
  clampPackLevelForFormat,
  containerExtensionForPlan,
  defaultOutputAdvancedConfig,
  formatArchiveMethodLabel,
  getOutputBlock,
  globalPackSpec,
  stripKnownArchiveExtension,
  type OutputPlanSummary,
} from "../utils/output";
import { MediaThumbnail } from "./MediaThumbnail";
import { Modal } from "./Modal";
import { PasswordInput } from "./PasswordInput";

interface Props {
  onClose: () => void;
  files: InputFileItem[];
  mediaConfig: MediaConfig;
  packConfig: ArchivePackConfig;
  config: OutputAdvancedConfig;
  onChange: (config: OutputAdvancedConfig) => void;
  plan: OutputPlanSummary;
  disabled: boolean;
}

const CATEGORY_COLORS: Record<Category, string> = {
  Image: "border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-300",
  Video: "border-violet-500/25 bg-violet-500/10 text-violet-600 dark:text-violet-300",
  Audio: "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-300",
  Other: "border-teal-500/25 bg-teal-500/10 text-teal-600 dark:text-teal-300",
};
const CATEGORY_ICONS = { Image: ImageIcon, Video: Film, Audio: Music, Other: FileText };
const FIELD_CLASS =
  "w-full min-w-0 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-zinc-100 focus:outline-none focus:border-emerald-500 disabled:opacity-50";
const FIELD_LABEL_CLASS = "block text-[11px] font-semibold text-slate-600 dark:text-zinc-300 mb-1";
const SECONDARY_BTN_CLASS =
  "px-2.5 py-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

function categoryLabel(category: Category, tr: ReturnType<typeof useI18n>["tr"]) {
  switch (category) {
    case "Image": return tr("Imagem", "Image");
    case "Video": return tr("Vídeo", "Video");
    case "Audio": return tr("Áudio", "Audio");
    case "Other": return tr("Documento", "Document");
  }
}

function fileArchiveName(file: InputFileItem) {
  const name = getBasename(file.path);
  const ext = getLowerExtension(file.path);
  return ext && name.length > ext.length + 1 ? name.slice(0, -ext.length - 1) : name;
}

function archiveDescription(spec: CustomPackSpec, count: number, isEn: boolean) {
  const stem = stripKnownArchiveExtension(spec.archiveName);
  const name = spec.format === "zst" && count === 1 ? stem : `${stem}.${containerExtensionForPlan(spec.format, count)}`;
  return `${name} · ${formatArchiveMethodLabel(spec.format, spec.level, isEn)}`;
}

function PackFields({
  spec,
  onChange,
  disabled,
}: {
  spec: CustomPackSpec;
  onChange: (spec: CustomPackSpec) => void;
  disabled: boolean;
}) {
  const { tr } = useI18n();
  const passwordId = useId();
  const fixedLevel = spec.format === "zip";
  const maxLevel = spec.format === "7z_lzma2" ? 9 : 19;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 text-xs">
      <label className="block sm:col-span-5">
        <span className={FIELD_LABEL_CLASS}>{tr("Nome do pacote", "Archive name")}</span>
        <input
          className={FIELD_CLASS}
          value={spec.archiveName}
          disabled={disabled}
          onChange={(e) => onChange({ ...spec, archiveName: e.target.value })}
        />
      </label>

      <label className="block sm:col-span-4">
        <span className={FIELD_LABEL_CLASS}>{tr("Formato", "Format")}</span>
        <select
          className={`${FIELD_CLASS} cursor-pointer`}
          value={spec.format}
          disabled={disabled}
          onChange={(e) => {
            const format = e.target.value as ArchiveFormat;
            onChange({
              ...spec,
              format,
              level: defaultPackLevel(format),
              encrypt: format !== "zst" && spec.encrypt,
            });
          }}
        >
          <option value="zst">.zst / .tar.zst</option>
          <option value="7z">.7z (Zstd)</option>
          <option value="7z_lzma2">.7z (LZMA2)</option>
          <option value="zip">.zip (Deflate)</option>
        </select>
      </label>

      <label className="block sm:col-span-3">
        <span className={FIELD_LABEL_CLASS}>
          {fixedLevel
            ? tr("Nível (fixo)", "Level (fixed)")
            : tr(`Nível (1–${maxLevel})`, `Level (1–${maxLevel})`)}
        </span>
        <input
          type="number"
          className={FIELD_CLASS}
          value={clampPackLevelForFormat(spec.format, spec.level)}
          min={fixedLevel ? 5 : 1}
          max={fixedLevel ? 5 : maxLevel}
          disabled={disabled || fixedLevel}
          onChange={(e) => {
            if (Number.isFinite(e.target.valueAsNumber)) {
              onChange({ ...spec, level: clampPackLevelForFormat(spec.format, e.target.valueAsNumber) });
            }
          }}
        />
      </label>

      {spec.format !== "zst" && (
        <div className="sm:col-span-12 space-y-2 pt-0.5">
          <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer select-none">
            <input
              type="checkbox"
              className="accent-emerald-600"
              disabled={disabled}
              checked={Boolean(spec.encrypt)}
              onChange={(e) => onChange({ ...spec, encrypt: e.target.checked })}
            />
            <span>{tr("Criptografar", "Encrypt")}</span>
          </label>
          {spec.encrypt && (
            <div className="sm:max-w-sm">
              <label htmlFor={passwordId} className={FIELD_LABEL_CLASS}>
                {tr("Senha do pacote", "Archive password")}
              </label>
              <PasswordInput
                id={passwordId}
                className={FIELD_CLASS}
                disabled={disabled}
                value={spec.password ?? ""}
                onChange={(e) => onChange({ ...spec, password: e.target.value })}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function PerFileOutputEditorModal({
  onClose,
  files,
  mediaConfig,
  packConfig,
  config,
  onChange,
  plan,
  disabled,
}: Props) {
  const { lang, tr } = useI18n();
  const { splitMode, detachedPaths, fileOverrides, blockRules } = config;
  const detached = new Set(detachedPaths);
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"added" | "name" | "size" | "date">("added");
  const [descending, setDescending] = useState(false);
  const [expandedBlocks, setExpandedBlocks] = useState<Set<string>>(() => new Set());
  const [confirmReset, setConfirmReset] = useState(false);

  const locale = lang === "pt" ? "pt-BR" : "en";
  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }),
    [locale],
  );

  const activeFiles = useMemo(() => {
    const items = files.filter((file) => mediaAction(file, mediaConfig) !== "skip");
    if (sortBy === "added") return descending ? [...items].reverse() : items;
    const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    const direction = descending ? -1 : 1;
    return [...items].sort((a, b) => {
      const nameOrder = names.compare(getBasename(a.path), getBasename(b.path));
      if (sortBy === "size") return direction * (a.probe.size_bytes - b.probe.size_bytes) || nameOrder;
      if (sortBy === "date") {
        if (a.modifiedAtMs == null) return b.modifiedAtMs == null ? nameOrder : 1;
        if (b.modifiedAtMs == null) return -1;
        return direction * (a.modifiedAtMs - b.modifiedAtMs) || nameOrder;
      }
      return direction * nameOrder;
    });
  }, [files, mediaConfig, sortBy, descending, locale]);

  const search = query.trim().toLocaleLowerCase();
  const filteredFiles = useMemo(() => {
    if (!search) return activeFiles;
    return activeFiles.filter((file) => getBasename(file.path).toLocaleLowerCase().includes(search));
  }, [activeFiles, search]);

  const totalBlockCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (splitMode === "none") return counts;
    for (const file of activeFiles) {
      if (detached.has(file.path)) continue;
      const block = getOutputBlock(file, splitMode, lang);
      counts.set(block.key, (counts.get(block.key) ?? 0) + 1);
    }
    return counts;
  }, [activeFiles, splitMode, detachedPaths, lang]);

  const dirty =
    splitMode !== "none" ||
    detachedPaths.length > 0 ||
    Object.keys(blockRules).length > 0 ||
    Object.keys(fileOverrides).length > 0;

  const directionLabel =
    sortBy === "name"
      ? (descending ? "Z → A" : "A → Z")
      : sortBy === "size"
        ? (descending ? tr("Maior primeiro", "Largest first") : tr("Menor primeiro", "Smallest first"))
        : descending
          ? tr("Mais recentes", "Newest first")
          : tr("Mais antigos", "Oldest first");

  const manualFiles: InputFileItem[] = [];
  const blocks = new Map<string, ReturnType<typeof getOutputBlock> & { files: InputFileItem[]; totalCount: number }>();

  for (const file of filteredFiles) {
    if (splitMode === "none" || detached.has(file.path)) {
      manualFiles.push(file);
      continue;
    }
    const block = getOutputBlock(file, splitMode, lang);
    const existing = blocks.get(block.key);
    if (existing) {
      existing.files.push(file);
    } else {
      blocks.set(block.key, {
        ...block,
        files: [file],
        totalCount: totalBlockCounts.get(block.key) ?? 1,
      });
    }
  }

  function setRule(key: string, rule: OutputBlockRule) {
    onChange({ ...config, blockRules: { ...blockRules, [key]: rule } });
  }

  function setFileAction(file: InputFileItem, action: FileOutputAction, spec?: CustomPackSpec) {
    const next = { ...fileOverrides };
    if (action === "global") delete next[file.path];
    else if (action === "custom_pack") {
      next[file.path] = {
        action,
        customPack: spec ?? next[file.path]?.customPack ?? globalPackSpec(fileArchiveName(file), packConfig),
      };
    } else {
      next[file.path] = { action };
    }
    onChange({ ...config, fileOverrides: next });
  }

  function toggleBlockExpanded(key: string) {
    setExpandedBlocks((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const title = tr("Saída personalizada", "Custom output");
  const groups = [...blocks.values()].sort((a, b) => a.label.localeCompare(b.label, locale));
  const packCount = plan.customPacks.length + Number(plan.mainPackFiles.length > 0);

  return (
    <Modal title={title} onClose={onClose} alignTop>
      <div className="w-full max-w-4xl h-[86dvh] flex flex-col rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 shadow-2xl overflow-hidden">
        {/* Faixa 1 — Title Bar */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="w-5 h-5 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100 truncate">
                {title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                {tr(
                  "Por padrão os arquivos seguem o pacote global fora do menu até serem personalizados ou agrupados.",
                  "By default files follow the global archive settings until customized or grouped.",
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={tr("Fechar", "Close")}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Faixa 2 — Mode Pills & Reset */}
        <div className="px-5 py-2.5 border-b border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-950/40 flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label={tr("Organização dos arquivos", "File organization")}
            className="flex flex-wrap items-center gap-1.5 text-xs"
          >
            {(["none", "by_type", "by_extension"] as const).map((mode) => {
              const Icon = mode === "none" ? List : mode === "by_type" ? Layers : Tag;
              const active = splitMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  data-initial-focus={active ? "" : undefined}
                  onClick={() => onChange({ ...config, splitMode: mode === splitMode ? "none" : mode })}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                    active
                      ? "bg-emerald-600 text-white"
                      : "bg-paper dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {mode === "none"
                      ? tr("Arquivo por arquivo", "File by file")
                      : mode === "by_type"
                        ? tr("Por tipo de arquivo", "By file type")
                        : tr("Por extensão de arquivo", "By file extension")}
                  </span>
                </button>
              );
            })}
          </div>

          {dirty && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{tr("Restaurar todos", "Reset all")}</span>
            </button>
          )}
        </div>

        {/* Faixa 3 — Search & Sort Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-5 py-2.5 border-b border-slate-200/70 dark:border-zinc-800/70 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={tr("Buscar arquivo", "Search file")}
              placeholder={tr("Buscar arquivo", "Search file")}
              className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
            />
            <div className="inline-flex items-center gap-1.5">
              <span className="text-slate-500 dark:text-zinc-400 font-medium">
                {tr("Ordenar:", "Sort:")}
              </span>
              <select
                aria-label={tr("Ordenar por", "Sort by")}
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 px-2.5 py-1.5 text-xs cursor-pointer"
              >
                <option value="added">{tr("Ordem de importação", "Import order")}</option>
                <option value="name">{tr("Nome", "Name")}</option>
                <option value="size">{tr("Tamanho", "Size")}</option>
                <option value="date">{tr("Data de modificação", "Date modified")}</option>
              </select>
              <button
                type="button"
                onClick={() => setDescending(!descending)}
                title={tr("Inverter direção da ordenação", "Invert sort direction")}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 px-2.5 py-1.5 font-semibold text-slate-700 dark:text-zinc-200 transition cursor-pointer"
              >
                {descending
                  ? <ArrowDownZA className="w-3.5 h-3.5 text-emerald-500" />
                  : <ArrowUpAZ className="w-3.5 h-3.5 text-emerald-500" />}
                <span>{directionLabel}</span>
              </button>
            </div>
          </div>

          <span className="text-[11px] text-slate-500 dark:text-zinc-400">
            {search
              ? tr(
                  `${filteredFiles.length} de ${activeFiles.length} arquivo(s)`,
                  `${filteredFiles.length} of ${activeFiles.length} file(s)`,
                )
              : tr(`${activeFiles.length} arquivo(s)`, `${activeFiles.length} file(s)`)}
          </span>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-3">
          {activeFiles.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-zinc-400">
              {tr("Nenhum arquivo disponível para a saída.", "No files available for output.")}
            </div>
          ) : filteredFiles.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-zinc-400">
              {tr("Nenhum arquivo corresponde à busca.", "No files match your search.")}
            </div>
          ) : (
            <>
              {groups.length > 0 && (
                <div className="space-y-3">
                  {groups.map((block) => {
                    const rule = blockRules[block.key];
                    const global = rule?.mode !== "custom";
                    const initial = globalPackSpec(block.archiveName, packConfig);
                    const spec = rule?.mode === "custom" && rule.action === "pack" ? rule.customPack : initial;
                    const isExpanded = expandedBlocks.has(block.key) || Boolean(search);
                    const cat = block.files[0].probe.category;
                    const Icon = CATEGORY_ICONS[cat];
                    const cardTone =
                      global
                        ? "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/40"
                        : rule?.action === "exclude"
                          ? "border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-950/30 opacity-80"
                          : "border-emerald-500/45 bg-emerald-500/5";
                    const description =
                      rule?.mode === "custom" && rule.action === "loose"
                        ? tr("Sem empacotar (soltos)", "Unpacked (loose files)")
                        : rule?.mode === "custom" && rule.action === "exclude"
                          ? tr("Removido da saída", "Excluded from output")
                          : `${archiveDescription(spec, block.totalCount, lang === "en")} · ${
                              spec.encrypt ? tr("Com senha", "Password protected") : tr("Sem senha", "No password")
                            }`;

                    return (
                      <article key={block.key} className={`rounded-xl border p-3.5 space-y-3 transition-colors ${cardTone}`}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <span className={`w-9 h-9 rounded-lg border shrink-0 flex items-center justify-center ${CATEGORY_COLORS[cat]}`}>
                              <Icon className="w-4 h-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate">
                                  {block.label}
                                </span>
                                <span className="px-1.5 py-0.5 rounded-md bg-slate-200/70 dark:bg-zinc-800 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 shrink-0">
                                  {block.totalCount}
                                </span>
                              </div>
                              <p className="truncate text-[11px] text-slate-500 dark:text-zinc-400" title={description}>
                                {description}
                                {global && ` · ${tr("segue opções globais", "follows global settings")}`}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => toggleBlockExpanded(block.key)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                                isExpanded
                                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                  : "border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                              }`}
                            >
                              <span>{tr(`Ver arquivos (${block.files.length})`, `View files (${block.files.length})`)}</span>
                              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`} />
                            </button>

                            <div className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px] shrink-0">
                              <button
                                type="button"
                                disabled={disabled}
                                aria-pressed={global}
                                onClick={() => setRule(block.key, { mode: "global" })}
                                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                  global
                                    ? "bg-slate-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                }`}
                              >
                                {tr("Global", "Global")}
                              </button>
                              <button
                                type="button"
                                disabled={disabled}
                                aria-pressed={!global}
                                onClick={() => {
                                  if (global) {
                                    setRule(block.key, { mode: "custom", action: "pack", customPack: initial });
                                  }
                                }}
                                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                  !global
                                    ? "bg-emerald-600 text-white"
                                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                }`}
                              >
                                {tr("Personalizar", "Custom")}
                              </button>
                            </div>
                          </div>
                        </div>

                        {rule?.mode === "custom" && (
                          <div className="pt-3 border-t border-emerald-500/20 space-y-3">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300">
                                {tr("Ação do bloco:", "Group action:")}
                              </span>
                              <div className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px]">
                                {(
                                  [
                                    {
                                      id: "pack",
                                      label: tr("Empacotar", "Pack"),
                                      activeClass: "bg-emerald-600 text-white",
                                    },
                                    {
                                      id: "loose",
                                      label: tr("Sem empacotar (soltos)", "Leave unpacked (loose)"),
                                      activeClass: "bg-sky-600 text-white",
                                    },
                                    {
                                      id: "exclude",
                                      label: tr("Remover da saída", "Exclude from output"),
                                      activeClass: "bg-rose-600 text-white",
                                    },
                                  ] as const
                                ).map((opt) => {
                                  const selected = rule.action === opt.id;
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      disabled={disabled}
                                      aria-pressed={selected}
                                      onClick={() => {
                                        const action: OutputBlockAction = opt.id;
                                        setRule(
                                          block.key,
                                          action === "pack"
                                            ? { mode: "custom", action, customPack: spec }
                                            : { mode: "custom", action },
                                        );
                                      }}
                                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                        selected
                                          ? opt.activeClass
                                          : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {rule.action === "pack" && (
                              <PackFields
                                spec={rule.customPack}
                                disabled={disabled}
                                onChange={(customPack) => setRule(block.key, { ...rule, customPack })}
                              />
                            )}
                          </div>
                        )}

                        {isExpanded && (
                          <div className="max-h-[36dvh] overflow-y-auto pt-2.5 border-t border-slate-200/80 dark:border-zinc-800/80 space-y-1.5">
                            {block.files.map((file) => (
                              <div
                                key={file.path}
                                onDoubleClick={(e) => {
                                  if (
                                    e.target instanceof HTMLElement &&
                                    e.target.closest("button, input, select, textarea, a, label")
                                  ) {
                                    return;
                                  }
                                  void openFileWithOs(file.path);
                                }}
                                className="flex items-center justify-between gap-2.5 rounded-lg px-2 py-1.5 hover:bg-slate-200/50 dark:hover:bg-zinc-800/50 transition-colors cursor-pointer"
                              >
                                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                  <MediaThumbnail path={file.path} category={file.probe.category} size="sm" title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")} />
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-medium text-slate-800 dark:text-zinc-200" title={`${file.path} (${tr("Clique duplo para abrir", "Double-click to open")})`}>
                                      {getBasename(file.path)}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-zinc-400">
                                      <span>{formatBytes(file.probe.size_bytes)}</span>
                                      {sortBy === "date" && file.modifiedAtMs != null && (
                                        <time dateTime={new Date(file.modifiedAtMs).toISOString()}>
                                          {dateFormat.format(file.modifiedAtMs)}
                                        </time>
                                      )}
                                    </div>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  className={`${SECONDARY_BTN_CLASS} shrink-0`}
                                  disabled={disabled}
                                  onClick={() => onChange({ ...config, detachedPaths: [...detachedPaths, file.path] })}
                                >
                                  {tr("Tirar do bloco", "Remove from group")}
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}

              {manualFiles.length > 0 && (
                <section className="space-y-3">
                  {splitMode !== "none" && (
                    <div className="pt-2 pb-1 flex items-center gap-2.5">
                      <div className="h-1 w-5 rounded-full bg-emerald-500/60 shrink-0" />
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 shrink-0">
                        {tr("Fora dos blocos", "Outside groups")} · {manualFiles.length}
                      </span>
                      <div className="h-px flex-1 bg-slate-200 dark:bg-zinc-800 min-w-[24px]" />
                    </div>
                  )}

                  {manualFiles.map((file) => {
                    const override = fileOverrides[file.path];
                    const block = splitMode === "none" ? null : getOutputBlock(file, splitMode, lang);
                    const action =
                      !block && override?.action === "main_pack"
                        ? "global"
                        : override?.action ?? (block ? "separate" : "global");

                    const cardTone =
                      action === "exclude"
                        ? "border-slate-200 dark:border-zinc-800 bg-slate-100/60 dark:bg-zinc-950/30 opacity-75"
                        : action === "separate" || action === "custom_pack"
                          ? "border-emerald-500/45 bg-emerald-500/5"
                          : "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-950/40";

                    const standardAction: FileOutputAction = block ? "main_pack" : "global";

                    return (
                      <article
                        key={file.path}
                        onDoubleClick={(e) => {
                          if (
                            e.target instanceof HTMLElement &&
                            e.target.closest("button, input, select, textarea, a, label")
                          ) {
                            return;
                          }
                          void openFileWithOs(file.path);
                        }}
                        className={`rounded-xl border p-3.5 space-y-3 transition-colors cursor-pointer ${cardTone}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <MediaThumbnail path={file.path} category={file.probe.category} size="md" title={tr("Clique duplo para abrir no aplicativo padrão", "Double-click to open in default app")} />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100 truncate" title={`${file.path} (${tr("Clique duplo para abrir", "Double-click to open")})`}>
                                {getBasename(file.path)}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                                <span>{categoryLabel(file.probe.category, tr)}</span>
                                <span>· {formatBytes(file.probe.size_bytes)}</span>
                                {sortBy === "date" && file.modifiedAtMs != null && (
                                  <time
                                    title={tr("Data de modificação", "Date modified")}
                                    dateTime={new Date(file.modifiedAtMs).toISOString()}
                                  >
                                    · {dateFormat.format(file.modifiedAtMs)}
                                  </time>
                                )}
                                {block && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-200/75 dark:bg-zinc-800 text-[10px] font-semibold text-slate-600 dark:text-zinc-300">
                                    {block.label}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <div
                              role="group"
                              aria-label={tr("Saída do arquivo", "File output")}
                              className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-0.5 text-[11px]"
                            >
                              {(
                                [
                                  {
                                    value: standardAction,
                                    label: tr("Pacote padrão", "Standard archive"),
                                    activeClass: "bg-slate-900 text-white dark:bg-zinc-100 dark:text-zinc-900",
                                  },
                                  {
                                    value: "separate" as FileOutputAction,
                                    label: tr("Solto", "Loose"),
                                    activeClass: "bg-sky-600 text-white",
                                  },
                                  {
                                    value: "custom_pack" as FileOutputAction,
                                    label: tr("Pacote próprio", "Own archive"),
                                    activeClass: "bg-emerald-600 text-white",
                                  },
                                  {
                                    value: "exclude" as FileOutputAction,
                                    label: tr("Remover", "Exclude"),
                                    activeClass: "bg-rose-600 text-white",
                                  },
                                ] as const
                              ).map((opt) => {
                                const selected = action === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    disabled={disabled}
                                    aria-pressed={selected}
                                    onClick={() => setFileAction(file, opt.value)}
                                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                      selected
                                        ? opt.activeClass
                                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>

                            {block && (
                              <button
                                type="button"
                                className={SECONDARY_BTN_CLASS}
                                disabled={disabled}
                                onClick={() =>
                                  onChange({
                                    ...config,
                                    detachedPaths: detachedPaths.filter((p) => p !== file.path),
                                  })
                                }
                              >
                                {tr("Devolver ao bloco", "Return to group")}
                              </button>
                            )}
                          </div>
                        </div>

                        {action === "custom_pack" && (
                          <div className="pt-3 border-t border-emerald-500/20">
                            <PackFields
                              spec={override?.customPack ?? globalPackSpec(fileArchiveName(file), packConfig)}
                              disabled={disabled}
                              onChange={(spec) => setFileAction(file, "custom_pack", spec)}
                            />
                          </div>
                        )}
                      </article>
                    );
                  })}
                </section>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <footer className="px-5 py-3 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/40 flex flex-wrap items-center justify-between gap-3">
          {plan.validationError ? (
            <p role="alert" className="text-xs font-semibold text-red-600 dark:text-red-400">
              {tr(plan.validationError.pt, plan.validationError.en)}
            </p>
          ) : (
            <span className="text-xs text-slate-500 dark:text-zinc-400" aria-live="polite">
              {tr(
                `${packCount} pacote(s) · ${plan.separateFiles.length} solto(s) · ${plan.excludedByOutputFiles.length} excluído(s)`,
                `${packCount} archive(s) · ${plan.separateFiles.length} loose · ${plan.excludedByOutputFiles.length} excluded`,
              )}
            </span>
          )}

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition cursor-pointer"
          >
            {tr("Concluir", "Done")}
          </button>
        </footer>

        {confirmReset && (
          <Modal title={tr("Restaurar a saída personalizada?", "Reset custom output?")} onClose={() => setConfirmReset(false)}>
            <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-paper dark:bg-zinc-900 p-5 shadow-2xl">
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                  {tr("Restaurar a saída personalizada?", "Reset custom output?")}
                </h3>
                <p className="text-xs text-slate-600 dark:text-zinc-400">
                  {tr("Todos os arquivos voltarão ao pacote padrão.", "All files will return to the standard archive.")}
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  data-initial-focus
                  onClick={() => setConfirmReset(false)}
                  className="rounded-xl border border-slate-300 dark:border-zinc-700 bg-paper dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-200 transition cursor-pointer"
                >
                  {tr("Cancelar", "Cancel")}
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange({ ...defaultOutputAdvancedConfig(), enabled: true });
                    setExpandedBlocks(new Set());
                    setConfirmReset(false);
                  }}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-white transition cursor-pointer disabled:opacity-50"
                >
                  {tr("Restaurar", "Reset")}
                </button>
              </div>
            </div>
          </Modal>
        )}
      </div>
    </Modal>
  );
}
