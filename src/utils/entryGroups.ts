import { Category, InputFileItem } from "../types";
import { getBasename } from "./format";

export type EntrySortBy = "added" | "name" | "size" | "compress";
export type EntrySortDir = "asc" | "desc";

export type DocumentCategory =
  | "text_reading"
  | "spreadsheets"
  | "presentations"
  | "data_config"
  | "code_projects"
  | "subtitles"
  | "other";

export interface EntryTabViewState {
  search: string;
  sortBy: EntrySortBy;
  sortDir: EntrySortDir;
  separateByType: boolean;
  collapsedGroups: Set<string>;
  selectedForRemoval: Set<string>;
}

export interface MediaTabViewState {
  showImages: boolean;
  showVideos: boolean;
  showAudios: boolean;
  dismissedImageWarnings: string[];
  perFileFilter: "all" | "Video" | "Image" | "Audio";
}

export interface StatusTabViewState {
  query: string;
  resultFilter: string;
}

export function defaultEntryTabViewState(): EntryTabViewState {
  return {
    search: "",
    sortBy: "added",
    sortDir: "asc",
    separateByType: true,
    collapsedGroups: new Set(),
    selectedForRemoval: new Set(),
  };
}

export function defaultMediaTabViewState(): MediaTabViewState {
  return {
    showImages: false,
    showVideos: false,
    showAudios: false,
    dismissedImageWarnings: [],
    perFileFilter: "all",
  };
}

export function defaultStatusTabViewState(): StatusTabViewState {
  return {
    query: "",
    resultFilter: "all",
  };
}

export const TYPE_SORT_ORDER: Record<Category, number> = {
  Image: 0,
  Video: 1,
  Audio: 2,
  Other: 3,
};

export const DOCUMENT_CATEGORY_ORDER: Record<DocumentCategory, number> = {
  text_reading: 0,
  spreadsheets: 1,
  presentations: 2,
  data_config: 3,
  code_projects: 4,
  subtitles: 5,
  other: 6,
};

const TEXT_READING_EXTS = new Set([
  "txt", "md", "markdown", "pdf", "doc", "docx", "odt", "rtf",
  "epub", "mobi", "azw", "azw3", "fb2", "djvu", "pages",
  "tex", "rst", "adoc", "log", "nfo", "license",
  "1", "2", "3", "4", "5", "6", "7", "8", "man",
]);

const SPREADSHEET_EXTS = new Set([
  "xls", "xlsx", "xlsm", "xlsb", "ods", "csv", "tsv", "numbers",
]);

const PRESENTATION_EXTS = new Set([
  "ppt", "pptx", "pptm", "odp", "key",
]);

const DATA_CONFIG_EXTS = new Set([
  "xml", "json", "jsonl", "ndjson", "yaml", "yml", "ini", "cfg", "conf",
  "toml", "xsd", "plist", "rc", "kcfg", "knsrc", "notifyrc", "desktop",
  "env", "properties", "sql", "sqlite", "db", "cube", "reg",
]);

const CODE_PROJECTS_EXTS = new Set([
  "c", "cc", "cpp", "cxx", "h", "hh", "hpp", "hxx", "ipp", "mm", "m",
  "cs", "java", "kt", "kts", "go", "rs", "py", "pyw", "rb", "php",
  "swift", "scala", "lua", "pl", "r", "js", "mjs", "cjs", "jsx", "ts", "tsx",
  "html", "htm", "css", "scss", "sass", "less", "vue", "svelte",
  "sh", "bash", "zsh", "bat", "cmd", "ps1", "psm1", "cmake", "make", "mk",
  "dockerfile", "patch", "diff", "po", "pot", "qml", "qrc", "ui",
  "kdenlive", "kdenlivetitle", "otio", "sln", "csproj", "vcxproj",
  "xcodeproj", "gradle", "glsl", "hlsl", "wgsl",
]);

const SUBTITLE_EXTS = new Set([
  "srt", "ass", "ssa", "vtt", "sub", "sbv", "lrc", "idx", "sup",
]);

export function getFileExtension(path: string): string {
  const name = getBasename(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}

export function getDocumentCategory(ext: string): DocumentCategory {
  if (!ext) return "other";
  if (TEXT_READING_EXTS.has(ext)) return "text_reading";
  if (SPREADSHEET_EXTS.has(ext)) return "spreadsheets";
  if (PRESENTATION_EXTS.has(ext)) return "presentations";
  if (DATA_CONFIG_EXTS.has(ext)) return "data_config";
  if (CODE_PROJECTS_EXTS.has(ext)) return "code_projects";
  if (SUBTITLE_EXTS.has(ext)) return "subtitles";
  return "other";
}

export function documentCategoryLabel(
  cat: DocumentCategory,
  tr: (pt: string, en: string) => string,
): string {
  switch (cat) {
    case "text_reading":
      return tr("Textos e leitura", "Text & reading");
    case "spreadsheets":
      return tr("Planilhas", "Spreadsheets");
    case "presentations":
      return tr("Apresentações", "Presentations");
    case "data_config":
      return tr("Dados e configuração", "Data & configuration");
    case "code_projects":
      return tr("Código e projetos", "Code & projects");
    case "subtitles":
      return tr("Legendas", "Subtitles");
    case "other":
      return tr("Outros", "Other");
  }
}

export const NATURAL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export interface IndexedEntry {
  item: InputFileItem;
  idx: number;
  basename: string;
  ext: string;
  docCategory: DocumentCategory;
  lowerRelPath: string;
}

export function buildIndexedEntry(item: InputFileItem, idx: number): IndexedEntry {
  const basename = getBasename(item.path);
  const ext = getFileExtension(item.path);
  return {
    item,
    idx,
    basename,
    ext,
    docCategory: item.probe.category === "Other" ? getDocumentCategory(ext) : "other",
    lowerRelPath: item.relativePath.toLocaleLowerCase(),
  };
}

export function sortIndexedEntries(
  entries: IndexedEntry[],
  kind: "media" | "doc",
  sortBy: EntrySortBy,
  sortDir: EntrySortDir,
  separateByType: boolean,
): IndexedEntry[] {
  const factor = sortDir === "asc" ? 1 : -1;
  const copy = entries.slice();
  copy.sort((left, right) => {
    const a = left.item;
    const b = right.item;
    if (separateByType) {
      if (kind === "media") {
        const catDiff = TYPE_SORT_ORDER[a.probe.category] - TYPE_SORT_ORDER[b.probe.category];
        if (catDiff !== 0) return catDiff;
      } else {
        const docDiff = DOCUMENT_CATEGORY_ORDER[left.docCategory] - DOCUMENT_CATEGORY_ORDER[right.docCategory];
        if (docDiff !== 0) return docDiff;
      }
      if (left.ext !== right.ext) {
        return left.ext < right.ext ? -1 : 1;
      }
    }
    if (sortBy === "compress" && kind === "media") {
      const incDiff = (a.included ? 0 : 1) - (b.included ? 0 : 1);
      if (incDiff !== 0) return incDiff * factor;
    }
    if (sortBy === "added") {
      return (left.idx - right.idx) * factor;
    }
    if (sortBy === "size") {
      const sizeDiff = a.probe.size_bytes - b.probe.size_bytes;
      if (sizeDiff !== 0) return sizeDiff * factor;
    }
    const nameDiff = NATURAL_COLLATOR.compare(left.basename, right.basename);
    if (nameDiff !== 0) return nameDiff * factor;
    return NATURAL_COLLATOR.compare(a.relativePath, b.relativePath) * factor;
  });
  return copy;
}
