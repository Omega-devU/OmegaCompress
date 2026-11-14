import { ReactNode, useEffect, useRef, useState } from "react";

interface HoverTooltipProps {
  content: ReactNode;
  children: ReactNode;
  delayMs?: number;
  className?: string;
}

export function HoverTooltip({
  content,
  children,
  delayMs = 180,
  className = "",
}: HoverTooltipProps) {
  const [open, setOpen] = useState(false);
  const [placeBelow, setPlaceBelow] = useState(false);
  const [align, setAlign] = useState<"center" | "left" | "right">("center");
  const triggerRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);

  function clearTimer() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function updatePlacement() {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPlaceBelow(rect.top < 120);
    if (rect.left < 150) {
      setAlign("left");
    } else if (window.innerWidth - rect.right < 150) {
      setAlign("right");
    } else {
      setAlign("center");
    }
  }

  function handleShow(immediate: boolean) {
    clearTimer();
    updatePlacement();
    if (immediate || delayMs <= 0) {
      setOpen(true);
    } else {
      timerRef.current = window.setTimeout(() => {
        updatePlacement();
        setOpen(true);
      }, delayMs);
    }
  }

  function handleHide() {
    clearTimer();
    setOpen(false);
  }

  useEffect(() => {
    return () => clearTimer();
  }, []);

  const alignClass =
    align === "left"
      ? "left-0"
      : align === "right"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  return (
    <div
      ref={triggerRef}
      onMouseEnter={() => handleShow(false)}
      onMouseLeave={handleHide}
      onFocus={() => handleShow(true)}
      onBlur={handleHide}
      onKeyDown={(e) => {
        if (e.key === "Escape") handleHide();
      }}
      className={`relative inline-flex ${className}`}
    >
      {children}
      {open && content && (
        <div
          role="tooltip"
          className={`pointer-events-none absolute z-50 w-max max-w-xs rounded-xl border border-slate-700 bg-slate-900 text-slate-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100 px-3 py-2 text-xs font-normal leading-relaxed shadow-xl ${alignClass} ${
            placeBelow ? "top-full mt-2" : "bottom-full mb-2"
          }`}
        >
          {content}
        </div>
      )}
    </div>
  );
}
