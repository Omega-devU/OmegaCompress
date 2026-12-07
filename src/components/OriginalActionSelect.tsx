import { InputFileItem, OriginalAction } from "../types";
import { useI18n } from "../i18n";
import { HoverTooltip } from "./HoverTooltip";

export type ChangeOriginalAction = (path: string, action?: OriginalAction) => void;

export function OriginalActionSelect({ item, fallback, onChange, disabled }: {
  item: InputFileItem;
  fallback: OriginalAction;
  onChange: ChangeOriginalAction;
  disabled: boolean;
}) {
  const { tr } = useI18n();
  const tooltip = tr(
    "Quando uma mídia fica em 'Manter original' ou é desmarcada, por padrão ela segue a preferência global definida na aba Mídia (copiar original para a saída ou ignorar arquivo). Você também pode escolher individualmente aqui.",
    "When a media item is set to 'Keep original' or unchecked, by default it follows the global preference set in the Media tab (copy original to output or skip file). You can also override it per file here.",
  );
  return (
    <HoverTooltip content={tooltip}>
      <select value={item.originalAction === fallback ? "" : item.originalAction ?? ""} disabled={disabled}
        aria-label={tr("Destino do original", "Original file action") + " · " + item.relativePath}
        className="max-w-full rounded border border-slate-300 bg-paper dark:bg-zinc-800 dark:border-zinc-700 px-1 py-0.5 text-xs cursor-pointer"
        onChange={(e) => onChange(item.path, e.target.value === "copy" ? "copy" : e.target.value === "skip" ? "skip" : undefined)}>
        <option value="">{fallback === "copy" ? tr("Global · copiar", "Global · copy") : tr("Global · ignorar", "Global · skip")}</option>
        {fallback !== "copy" && <option value="copy">{tr("Copiar original", "Copy original")}</option>}
        {fallback !== "skip" && <option value="skip">{tr("Ignorar na saída", "Skip in output")}</option>}
      </select>
    </HoverTooltip>
  );
}
