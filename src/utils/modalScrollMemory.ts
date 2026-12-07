export type ModalScrollKey = "media" | "output";

export type SortField = "added" | "name" | "date" | "size" | "compress";
export type SortDir = "asc" | "desc";
export type PrimaryGroupMode = "resolution" | "fps" | null;

interface ModalViewSettings {
  media: {
    sortField: SortField;
    sortDir: SortDir;
    separateByType: boolean;
    separateAnimated: boolean;
    primaryGroup: PrimaryGroupMode;
    subdivideCross: boolean;
    subdivideExactDims: boolean;
  };
  output: {
    sortBy: Exclude<SortField, "compress">;
    descending: boolean;
  };
}

export interface ModalScrollSnapshot {
  scrollTop: number;
  renderBudget: number;
  collapsedKeys?: string[];
  expandedKeys?: string[];
}

const sessionScrollMemory = new Map<ModalScrollKey, ModalScrollSnapshot>();
const sessionViewSettings: Partial<ModalViewSettings> = {};

export function getModalViewSettings<K extends ModalScrollKey>(key: K): ModalViewSettings[K] | undefined {
  return sessionViewSettings[key];
}

export function saveModalViewSettings<K extends ModalScrollKey>(key: K, settings: ModalViewSettings[K]): void {
  sessionViewSettings[key] = settings;
}

/**
 * Returns the saved scroll position and expanded/collapsed state for an individual
 * editor modal within the current app session (cleared on app restart or global reset).
 */
export function getModalScrollMemory(key: ModalScrollKey): ModalScrollSnapshot | null {
  return sessionScrollMemory.get(key) ?? null;
}

/** Saves the current scroll position and render budget while preserving group state. */
export function saveModalScrollMemory(
  key: ModalScrollKey,
  scrollTop: number,
  renderBudget: number,
): void {
  const prev = sessionScrollMemory.get(key);
  sessionScrollMemory.set(key, {
    ...prev,
    scrollTop: Math.max(0, scrollTop),
    renderBudget: Math.max(50, renderBudget),
  });
}

/** Saves the collapsed group keys for an individual editor modal in session memory. */
export function saveModalCollapsedKeys(key: ModalScrollKey, keys: Iterable<string>): void {
  const prev = sessionScrollMemory.get(key);
  sessionScrollMemory.set(key, {
    scrollTop: prev?.scrollTop ?? 0,
    renderBudget: prev?.renderBudget ?? 50,
    ...prev,
    collapsedKeys: [...keys],
  });
}

/** Saves the expanded group/block keys for an individual editor modal in session memory. */
export function saveModalExpandedKeys(key: ModalScrollKey, keys: Iterable<string>): void {
  const prev = sessionScrollMemory.get(key);
  sessionScrollMemory.set(key, {
    scrollTop: prev?.scrollTop ?? 0,
    renderBudget: prev?.renderBudget ?? 50,
    ...prev,
    expandedKeys: [...keys],
  });
}

/** Clears saved modal scroll positions and group states (invoked on global reset). */
export function resetModalScrollMemory(): void {
  sessionScrollMemory.clear();
  delete sessionViewSettings.media;
  delete sessionViewSettings.output;
}
