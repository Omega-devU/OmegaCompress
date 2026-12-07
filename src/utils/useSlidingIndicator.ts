import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";

interface IndicatorBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function useSlidingIndicator<T extends HTMLElement>(selection: string, activeSelector: string) {
  const ref = useRef<T>(null);
  const hasMeasuredRef = useRef(false);
  const boundsRef = useRef<IndicatorBounds | null>(null);
  const prevSelectionRef = useRef<string | null>(null);
  const [bounds, setBounds] = useState<IndicatorBounds | null>(null);
  const [suppressTransition, setSuppressTransition] = useState(true);

  useLayoutEffect(() => {
    const container = ref.current;
    const active = container?.querySelector<HTMLElement>(activeSelector);
    if (!container || !active) return;

    const selectionChanged =
      hasMeasuredRef.current &&
      prevSelectionRef.current !== null &&
      prevSelectionRef.current !== selection;
    prevSelectionRef.current = selection;

    const measure = (allowAnimate: boolean) => {
      // Layout offsets ignore temporary hover and press scaling.
      const next: IndicatorBounds = {
        x: active.offsetLeft,
        y: active.offsetTop,
        width: active.offsetWidth,
        height: active.offsetHeight,
      };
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
      if (!allowAnimate) {
        const indicatorEl = container.querySelector<HTMLElement>(':scope > [class*="-indicator"]');
        if (indicatorEl) {
          indicatorEl.style.transition = "none";
          indicatorEl.style.width = `${next.width}px`;
          indicatorEl.style.height = `${next.height}px`;
          indicatorEl.style.transform = `translate(${next.x}px, ${next.y}px)`;
          void indicatorEl.offsetWidth;
        }
      }
      hasMeasuredRef.current = true;
      boundsRef.current = next;
      setSuppressTransition(!allowAnimate);
      setBounds(next);
    };

    measure(selectionChanged);
    const onUiScale = () => measure(false);
    const observer = new ResizeObserver(onUiScale);
    observer.observe(container);
    container.querySelectorAll("button").forEach((button) => observer.observe(button, { box: "border-box" }));
    window.addEventListener("omega:uiscale", onUiScale);
    return () => {
      observer.disconnect();
      window.removeEventListener("omega:uiscale", onUiScale);
    };
  }, [selection, activeSelector]);

  const style: CSSProperties | null = bounds
    ? {
        width: bounds.width,
        height: bounds.height,
        transform: "translate(" + bounds.x + "px, " + bounds.y + "px)",
        ...(suppressTransition ? { transition: "none" } : {}),
      }
    : null;

  return { ref, style };
}

