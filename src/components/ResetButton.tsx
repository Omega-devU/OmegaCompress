import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { useI18n } from "../i18n";

const RESET_SPIN_MS = 420;

export function ResetButton({
  onClick,
  disabled,
  small = false,
  visible = true,
  spinOnClick = true,
  externalSpinTick = 0,
}: {
  onClick: () => void;
  disabled?: boolean;
  small?: boolean;
  visible?: boolean;
  spinOnClick?: boolean;
  externalSpinTick?: number;
}) {
  const { tr } = useI18n();
  const title = tr("Restaurar padrões", "Restore defaults");
  const [spinning, setSpinning] = useState(false);
  const [spinKey, setSpinKey] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevExternalTickRef = useRef(externalSpinTick);

  function triggerSpin() {
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    setSpinning(true);
    setSpinKey((k) => k + 1);
    timerRef.current = setTimeout(() => {
      setSpinning(false);
      timerRef.current = null;
    }, RESET_SPIN_MS);
  }

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    if (externalSpinTick > prevExternalTickRef.current) {
      prevExternalTickRef.current = externalSpinTick;
      triggerSpin();
    } else {
      prevExternalTickRef.current = externalSpinTick;
    }
  }, [externalSpinTick]);

  if (!visible && !spinning) return null;
  const exiting = !visible && spinning;

  function handleClick() {
    if (disabled || exiting) return;
    if (spinOnClick) triggerSpin();
    onClick();
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled}
      tabIndex={exiting ? -1 : undefined}
      aria-hidden={exiting ? true : undefined}
      aria-label={exiting ? undefined : title}
      title={exiting ? undefined : title}
      className={[
        "inline-flex shrink-0 items-center justify-center rounded-md text-slate-500 hover:text-emerald-600 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50",
        small ? "w-5 h-5" : "w-7 h-7",
        exiting ? "pointer-events-none reset-btn-exit" : "",
      ].join(" ")}
    >
      <RotateCcw
        key={spinKey}
        size={small ? 13 : 16}
        className={spinning ? "reset-icon-spin text-emerald-600 dark:text-emerald-400" : undefined}
        aria-hidden="true"
      />
    </button>
  );
}
