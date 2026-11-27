import { cloneElement, isValidElement, ReactNode, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../i18n";

interface HoverTooltipProps {
  content: ReactNode;
  children: ReactNode;
  delayMs?: number;
  className?: string;
}

export function HoverTooltip({
  content,
  children,
  delayMs = 750,
  className = "",
}: HoverTooltipProps) {
  const { tr } = useI18n();
  const tooltipId = useId();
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
    const clipParent = el.closest(".overflow-y-auto, .overflow-hidden, [role='dialog']");
    const clipRect = clipParent
      ? clipParent.getBoundingClientRect()
      : { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
    const topSpace = Math.min(rect.top, rect.top - clipRect.top);
    const leftSpace = Math.min(rect.left, rect.left - clipRect.left);
    const rightSpace = Math.min(window.innerWidth - rect.right, clipRect.right - rect.right);

    setPlaceBelow(topSpace < 115);
    if (leftSpace < 175) {
      setAlign("left");
    } else if (rightSpace < 175) {
      setAlign("right");
    } else {
      setAlign("center");
    }
  }

  function handleShow(immediate: boolean) {
    if (!content) return;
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

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, [open]);

  const alignClass =
    align === "left"
      ? "left-0"
      : align === "right"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  const child = isValidElement<{
    "aria-describedby"?: string;
    disabled?: boolean;
    href?: string;
    tabIndex?: number;
  }>(children) ? children : null;
  const focusableChild = child && !child.props.disabled && (
    child.props.tabIndex != null && child.props.tabIndex >= 0 ||
    child.type === "button" || child.type === "input" || child.type === "select" ||
    child.type === "textarea" || (child.type === "a" && child.props.href)
  );
  const focusableWrapper = Boolean(content && !focusableChild);

  return (
    <div
      ref={triggerRef}
      tabIndex={focusableWrapper ? 0 : undefined}
      role={focusableWrapper ? "group" : undefined}
      aria-label={focusableWrapper ? tr("Mais informações", "More information") : undefined}
      aria-describedby={focusableWrapper ? tooltipId : undefined}
      onMouseEnter={() => handleShow(false)}
      onMouseLeave={handleHide}
      onPointerDown={handleHide}
      onMouseDown={handleHide}
      onFocus={(event) => {
        const target = event.target;
        if (target instanceof HTMLSelectElement) return;
        if (target instanceof HTMLElement && !target.matches(":focus-visible")) return;
        handleShow(true);
      }}
      onBlur={handleHide}
      className={`relative inline-flex ${className}`}
    >
      {content && focusableChild && child
        ? cloneElement(child, {
            "aria-describedby": [child.props["aria-describedby"], tooltipId].filter(Boolean).join(" "),
          })
        : children}
      {content && (
        <div
          id={tooltipId}
          role="tooltip"
          hidden={!open}
          className={`pointer-events-none absolute z-50 w-max max-w-xs whitespace-pre-line rounded-xl border border-slate-700 bg-slate-900 text-zinc-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100 px-3 py-2 text-xs font-normal normal-case tracking-normal text-left leading-relaxed shadow-xl ${alignClass} ${
            placeBelow ? "top-full mt-2" : "bottom-full mb-2"
          }`}
        >
          {content}
        </div>
      )}
    </div>
  );
}
