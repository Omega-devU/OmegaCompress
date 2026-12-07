import { cloneElement, isValidElement, ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  const triggerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);

  function clearTimer() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function handleShow(immediate: boolean) {
    if (!content) return;
    clearTimer();
    if (immediate || delayMs <= 0) {
      setOpen(true);
    } else {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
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

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const tooltip = tooltipRef.current;
    if (!open || !trigger || !tooltip) return;

    const margin = 8;
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const anchor = trigger.getBoundingClientRect();
    const bubble = tooltip.getBoundingClientRect();
    const above = anchor.top - margin - bubble.height;
    const below = anchor.bottom + margin;
    const preferredTop = above >= margin || anchor.top > viewportHeight - anchor.bottom ? above : below;
    const center = anchor.left + (anchor.width - bubble.width) / 2;
    tooltip.style.left = `${Math.max(margin, Math.min(center, viewportWidth - bubble.width - margin))}px`;
    tooltip.style.top = `${Math.max(margin, Math.min(preferredTop, viewportHeight - bubble.height - margin))}px`;
  }, [open, content]);

  useEffect(() => {
    if (!open) return;
    const hide = () => setOpen(false);
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      hide();
    };
    document.addEventListener("keydown", dismiss, true);
    window.addEventListener("resize", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("keydown", dismiss, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, [open]);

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
      {content && (open ? createPortal(
        <div
          id={tooltipId}
          ref={tooltipRef}
          role="tooltip"
          className="tooltip-enter pointer-events-none fixed left-0 top-0 z-[90] w-max whitespace-pre-line rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-left text-xs font-normal leading-relaxed normal-case tracking-normal text-zinc-50 shadow-xl dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100 [overflow-wrap:anywhere]"
          style={{ maxWidth: "min(20rem, calc(100vw - 16px))" }}
        >
          {content}
        </div>,
        triggerRef.current?.closest("dialog[open]") ?? document.body,
      ) : <div id={tooltipId} hidden>{content}</div>)}
    </div>
  );
}
