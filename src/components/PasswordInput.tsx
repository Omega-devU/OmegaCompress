import { Eye, EyeOff } from "lucide-react";
import { useState, type ComponentProps } from "react";
import { useI18n } from "../i18n";

export function PasswordInput({ className = "", ...props }: Omit<ComponentProps<"input">, "type">) {
  const { tr } = useI18n();
  const [visible, setVisible] = useState(false);
  const label = visible ? tr("Ocultar senha", "Hide password") : tr("Mostrar senha", "Show password");
  const Icon = visible ? EyeOff : Eye;
  return (
    <div className="relative min-w-0">
      <input {...props} type={visible ? "text" : "password"} className={`w-full pr-10 ${className}`} />
      <button
        type="button"
        aria-label={props["aria-label"] ? `${label} · ${props["aria-label"]}` : label}
        title={label}
        disabled={props.disabled}
        onClick={() => setVisible(!visible)}
        className="absolute inset-y-0 right-1 my-1 rounded-lg px-2 text-slate-600 hover:bg-slate-200 dark:text-zinc-300 dark:hover:bg-zinc-800 disabled:opacity-50"
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>
  );
}
