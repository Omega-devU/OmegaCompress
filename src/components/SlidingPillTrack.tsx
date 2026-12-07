import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface SlidingPillTrackProps {
  selection: string | null;
  indicatorClassName: string;
  className?: string;
  role?: string;
  "aria-label"?: string;
  activeSelector?: string;
  children: ReactNode;
}

interface PillBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function measureRelativeOffset(container: HTMLElement, target: HTMLElement): PillBounds | null {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = target;
  while (node && node !== container) {
    x += node.offsetLeft;
    y += node.offsetTop;
    const parent: Element | null = node.offsetParent;
    if (!(parent instanceof HTMLElement)) break;
    if (parent !== container && !container.contains(parent)) break;
    node = parent;
  }
  if (node !== container && !container.contains(target)) return null;
  return {
    x,
    y,
    width: target.offsetWidth,
    height: target.offsetHeight,
  };
}

export function SlidingPillTrack({
  selection,
  indicatorClassName,
  className = "",
  role,
  "aria-label": ariaLabel,
  activeSelector = 'button[aria-pressed="true"]',
  children,
}: SlidingPillTrackProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const hasMeasuredRef = useRef(false);
  const boundsRef = useRef<PillBounds | null>(null);
  const prevSelectionRef = useRef<string | null>(null);
  const [bounds, setBounds] = useState<PillBounds | null>(null);
  const [animateNext, setAnimateNext] = useState(false);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || selection == null) {
      boundsRef.current = null;
      prevSelectionRef.current = selection;
      setBounds(null);
      hasMeasuredRef.current = false;
      setAnimateNext(false);
      return;
    }

    const selectionChanged =
      hasMeasuredRef.current &&
      prevSelectionRef.current !== null &&
      prevSelectionRef.current !== selection;
    prevSelectionRef.current = selection;

    const measure = (allowAnimate: boolean) => {
      const active = container.querySelector<HTMLElement>(activeSelector);
      if (!active) {
        boundsRef.current = null;
        setBounds(null);
        return;
      }
      const next = measureRelativeOffset(container, active);
      if (!next || next.width <= 0 || next.height <= 0) {
        boundsRef.current = null;
        setBounds(null);
        return;
      }
      const prev = boundsRef.current;
      if (
        prev &&
        prev.x === next.x &&
        prev.y === next.y &&
        prev.width === next.width &&
        prev.height === next.height
      ) {
        return;
      }
      if (!allowAnimate && indicatorRef.current) {
        const el = indicatorRef.current;
        el.style.transition = "none";
        el.style.width = `${next.width}px`;
        el.style.height = `${next.height}px`;
        el.style.transform = `translate(${next.x}px, ${next.y}px)`;
        void el.offsetWidth;
      }
      hasMeasuredRef.current = true;
      boundsRef.current = next;
      setAnimateNext(allowAnimate);
      setBounds(next);
    };

    measure(selectionChanged);
    const onUiScale = () => measure(false);
    const observer = new ResizeObserver(onUiScale);
    observer.observe(container);
    container.querySelectorAll("button").forEach((btn) => {
      observer.observe(btn, { box: "border-box" });
    });
    window.addEventListener("omega:uiscale", onUiScale);
    return () => {
      observer.disconnect();
      window.removeEventListener("omega:uiscale", onUiScale);
    };
  }, [selection, activeSelector]);

  return (
    <div
      ref={containerRef}
      role={role}
      aria-label={ariaLabel}
      className={`relative isolate ${className}`}
    >
      {bounds && (
        <span
          ref={indicatorRef}
          aria-hidden="true"
          className={`segmented-indicator pointer-events-none absolute left-0 top-0 ${indicatorClassName}`}
          style={{
            width: bounds.width,
            height: bounds.height,
            transform: `translate(${bounds.x}px, ${bounds.y}px)`,
            transition: animateNext ? undefined : "none",
          }}
        />
      )}
      {children}
    </div>
  );
}
