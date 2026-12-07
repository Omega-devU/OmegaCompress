const DOUBLE_CLICK_MS = 400;

function isVerticallyScrollable(el: HTMLElement): boolean {
  if (el.scrollHeight <= el.clientHeight + 2) return false;
  const overflowY = getComputedStyle(el).overflowY;
  return overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
}

/**
 * Finds the scrollable element whose vertical scrollbar arrow button was clicked.
 * Covers native right-side scrollbars (`clientX >= rect.left + clientWidth`) and
 * classic/overlay top/bottom arrow zones (`clientY` within top/bottom button bounds).
 */
function findScrollbarButtonHit(
  target: EventTarget | null,
  clientX: number,
  clientY: number,
): { container: HTMLElement; zone: "top" | "bottom" } | null {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== document.documentElement) {
    if (isVerticallyScrollable(node)) {
      const rect = node.getBoundingClientRect();
      const sbStart = rect.left + node.clientLeft + node.clientWidth;
      const sbWidth = rect.right - sbStart;
      if (
        sbWidth >= 6 &&
        clientX >= sbStart - 1 &&
        clientX <= rect.right + 1 &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        const buttonZone = Math.max(22, Math.round(sbWidth) + 4);
        if (clientY <= rect.top + buttonZone) {
          return { container: node, zone: "top" };
        }
        if (clientY >= rect.bottom - buttonZone) {
          return { container: node, zone: "bottom" };
        }
      }
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * Installs a global capture-phase listener that jumps to the very top or bottom of a
 * scrollable container when the user double-clicks rapidly on the top or bottom
 * scrollbar arrow button.
 */
export function installScrollbarDoubleClickJump(): () => void {
  let lastClick: { container: HTMLElement; zone: "top" | "bottom"; time: number } | null = null;

  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0) return;
    const hit = findScrollbarButtonHit(event.target, event.clientX, event.clientY);
    if (!hit) {
      lastClick = null;
      return;
    }

    const now = performance.now();
    if (
      lastClick &&
      lastClick.container === hit.container &&
      lastClick.zone === hit.zone &&
      now - lastClick.time <= DOUBLE_CLICK_MS
    ) {
      lastClick = null;
      event.preventDefault();
      const reduceMotion =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const behavior: ScrollBehavior = reduceMotion ? "instant" : "smooth";

      if (hit.zone === "top") {
        hit.container.scrollTo({ top: 0, behavior });
      } else {
        const shouldFallbackScroll = hit.container.dispatchEvent(
          new CustomEvent("omega:scroll-jump-bottom", {
            cancelable: true,
            detail: { behavior },
          }),
        );
        if (shouldFallbackScroll) {
          hit.container.scrollTo({ top: hit.container.scrollHeight, behavior });
        }
      }
      return;
    }

    lastClick = { container: hit.container, zone: hit.zone, time: now };
  };

  window.addEventListener("mousedown", onMouseDown, { capture: true });
  return () => window.removeEventListener("mousedown", onMouseDown, { capture: true });
}
