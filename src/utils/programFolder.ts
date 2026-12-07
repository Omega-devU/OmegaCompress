import type { InputFileItem } from "../types";
import { getBasename } from "./format";

export interface ProgramFolderDetection {
  folderNames: string[];
  programRootPrefixes: string[];
  programMediaPaths: Set<string>;
  programAllPaths: Set<string>;
}

const EXEC_LIB_EXTENSIONS = new Set([
  "exe",
  "dll",
  "so",
  "dylib",
  "msi",
  "appimage",
  "sys",
  "ocx",
  "pyd",
  "node",
  "jar",
  "apk",
  "asar",
]);

const CODE_UI_EXTENSIONS = new Set([
  "cpp",
  "cc",
  "cxx",
  "c",
  "h",
  "hpp",
  "rs",
  "py",
  "js",
  "ts",
  "tsx",
  "jsx",
  "qml",
  "ui",
  "rc",
  "knsrc",
  "desktop",
  "po",
  "mo",
  "qm",
  "cmake",
  "sh",
  "bat",
  "ps1",
  "cs",
  "java",
  "kt",
  "swift",
  "go",
  "rb",
  "php",
  "csproj",
  "sln",
  "xcodeproj",
]);

const MANIFEST_NAMES = new Set([
  "cmakelists.txt",
  "package.json",
  "cargo.toml",
  "pyproject.toml",
  "setup.py",
  "makefile",
  "meson.build",
  "build.gradle",
  "pom.xml",
  "composer.json",
  "appmanifest.json",
  "info.plist",
  "androidmanifest.xml",
]);

const APP_SUBDIRS = new Set([
  "bin",
  "lib",
  "lib64",
  "share",
  "plugins",
  "resources",
  "locales",
  "i18n",
  "node_modules",
  "src",
  "include",
  "icons",
  "pics",
]);

function normalizeRelPath(rel: string): string {
  return rel.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function fileExtensionLower(path: string): string {
  const base = getBasename(path);
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot >= base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/**
 * Detects imported application/source directories (e.g. Kdenlive or desktop app bundles)
 * so internal program media are unchecked by default to avoid breaking UI/app layouts.
 */
export function detectProgramFolders(
  items: ReadonlyArray<Pick<InputFileItem, "path" | "relativePath" | "probe">>,
): ProgramFolderDetection {
  const programMediaPaths = new Set<string>();
  const programAllPaths = new Set<string>();
  const programRootPrefixes: string[] = [];
  const folderNames: string[] = [];

  if (items.length < 5) {
    return { folderNames, programRootPrefixes, programMediaPaths, programAllPaths };
  }

  type NormalizedItem = {
    item: Pick<InputFileItem, "path" | "relativePath" | "probe">;
    dirParts: string[];
  };

  const normalized: NormalizedItem[] = items.map((item) => {
    const rel = normalizeRelPath(item.relativePath);
    const lastSlash = rel.lastIndexOf("/");
    const dirStr = lastSlash >= 0 ? rel.slice(0, lastSlash) : "";
    const dirParts = dirStr ? dirStr.split("/").filter(Boolean) : [];
    return { item, dirParts };
  });

  // `collect_input_files` always prefixes folders with the dropped directory name (`dirParts.length >= 1`).
  // Check depths 1..3 from shallowest to deepest so parent folders like `kdenlive-26.11.80` cover their tree,
  // while mixed parent folders like `Test File/` fall through to child program folders.
  const prefixByDepth = new Map<string, { depth: number; entries: NormalizedItem[] }>();
  for (const entry of normalized) {
    const maxDepth = Math.min(3, entry.dirParts.length);
    for (let d = 1; d <= maxDepth; d++) {
      const prefix = entry.dirParts.slice(0, d).join("/");
      const key = `${d}::${prefix.toLowerCase()}`;
      let group = prefixByDepth.get(key);
      if (!group) {
        group = { depth: d, entries: [] };
        prefixByDepth.set(key, group);
      }
      group.entries.push(entry);
    }
  }

  const candidates = Array.from(prefixByDepth.entries()).sort((a, b) => a[1].depth - b[1].depth);
  const coveredPrefixesLower: string[] = [];

  for (const [key, group] of candidates) {
    if (group.entries.length < 5) continue;
    const prefixLower = key.slice(key.indexOf("::") + 2);
    if (
      coveredPrefixesLower.some(
        (parent) => prefixLower === parent || prefixLower.startsWith(`${parent}/`),
      )
    ) {
      continue;
    }

    const prefixPartsLen = group.depth;
    let execLibCount = 0;
    let manifestCount = 0;
    let codeUiCount = 0;
    let hasAppSubdir = false;
    let directLooseMedia = 0;
    let directCodeOrManifest = 0;
    const childCodeCounts = new Map<string, number>();

    for (const { item, dirParts } of group.entries) {
      const ext = fileExtensionLower(item.path);
      const baseLower = getBasename(item.path).toLowerCase();
      const isExec = EXEC_LIB_EXTENSIONS.has(ext);
      const isManifest = MANIFEST_NAMES.has(baseLower);
      const isCodeUi = CODE_UI_EXTENSIONS.has(ext);

      if (isExec) execLibCount++;
      if (isManifest) manifestCount++;
      if (isCodeUi) codeUiCount++;

      if (dirParts.length === prefixPartsLen) {
        if (item.probe.category !== "Other") directLooseMedia++;
        if (isManifest || isCodeUi) directCodeOrManifest++;
      } else {
        const nextSeg = dirParts[prefixPartsLen].toLowerCase();
        if (isManifest || isCodeUi) {
          childCodeCounts.set(nextSeg, (childCodeCounts.get(nextSeg) ?? 0) + 1);
        }
        if (!hasAppSubdir) {
          for (let i = prefixPartsLen; i < dirParts.length; i++) {
            if (APP_SUBDIRS.has(dirParts[i].toLowerCase())) {
              hasAppSubdir = true;
              break;
            }
          }
        }
      }
    }

    const total = group.entries.length;
    const codeOrManifest = codeUiCount + manifestCount;
    const isProgram =
      (execLibCount >= 1 && (codeOrManifest >= 2 || hasAppSubdir)) ||
      (manifestCount >= 1 && (codeUiCount >= 3 || hasAppSubdir)) ||
      (codeUiCount >= 10 && codeUiCount / total >= 0.3);

    if (!isProgram) continue;

    // Guard against mixed parent folders (e.g. `Test File/` containing many loose user photos
    // alongside a separate subfolder like `kdenlive-26.11.80/`): if direct loose media sit alongside
    // zero direct code/manifests and one child folder holds >= 85% of code/manifests, descend instead.
    if (directLooseMedia >= 8 && directCodeOrManifest === 0 && codeOrManifest > 0) {
      const maxChild = Math.max(0, ...childCodeCounts.values());
      if (maxChild / codeOrManifest >= 0.85) {
        continue;
      }
    }

    coveredPrefixesLower.push(prefixLower);
    const sampleParts = group.entries[0]?.dirParts ?? [];
    const displayName = sampleParts[prefixPartsLen - 1] ?? prefixLower;
    const originalPrefix = sampleParts.slice(0, prefixPartsLen).join("/");

    if (!folderNames.includes(displayName)) {
      folderNames.push(displayName);
    }
    programRootPrefixes.push(originalPrefix);

    for (const { item } of group.entries) {
      programAllPaths.add(item.path);
      if (item.probe.category !== "Other") {
        programMediaPaths.add(item.path);
      }
    }
  }

  return { folderNames, programRootPrefixes, programMediaPaths, programAllPaths };
}
