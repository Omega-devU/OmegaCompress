const MAX_CLICK_MS = 800;
const CONTROL =
  'button, [role="button"], [role="switch"], input:is([type="button"], [type="submit"], [type="reset"], [type="checkbox"], [type="radio"])';

type PressPhase = "pressed" | "released" | "forwarding" | "spent";

interface ControlPress {
  control: Element;
  pointerId: number;
  start: number;
  phase: PressPhase;
}

function asElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

function findControl(target: EventTarget | null): Element | null {
  const el = asElement(target);
  if (!el) return null;
  const control = el.closest(CONTROL) ?? el.closest("label")?.control ?? null;
  return control?.matches(CONTROL) ? control : null;
}

/**
 * Installs a global pointer/click guard that enforces a single clean activation
 * per valid release within `MAX_CLICK_MS`, recovers automatically if a previous
 * `pointerup` was missed outside the viewport, and preserves keyboard and label
 * forwarding activations.
 */
export function installControlPressGuard(): void {
  let press: ControlPress | null = null;

  window.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      const control = findControl(event.target);
      if (!control) {
        press = null;
        return;
      }

      // Always re-arm on a new primary pointerdown so a missed pointerup never locks future clicks.
      press = {
        control,
        pointerId: event.pointerId,
        start: event.timeStamp,
        phase: "pressed",
      };
    },
    true,
  );

  window.addEventListener(
    "pointermove",
    (event) => {
      if (!press || press.phase !== "pressed" || press.pointerId !== event.pointerId) return;
      if (event.pointerType === "mouse" && (event.buttons & 1) === 0) {
        press = null;
      }
    },
    true,
  );

  window.addEventListener(
    "pointerup",
    (event) => {
      if (!press || press.phase !== "pressed" || press.pointerId !== event.pointerId || event.button !== 0) {
        return;
      }
      const elapsed = event.timeStamp - press.start;
      const valid = findControl(event.target) === press.control && elapsed >= 0 && elapsed < MAX_CLICK_MS;
      press.phase = valid ? "released" : "spent";
    },
    true,
  );

  window.addEventListener(
    "pointercancel",
    (event) => {
      if (press?.pointerId === event.pointerId) press.phase = "spent";
    },
    true,
  );

  const clearStalePress = () => {
    press = null;
  };
  window.addEventListener("blur", clearStalePress);
  window.addEventListener("dragstart", clearStalePress, true);
  window.addEventListener("contextmenu", clearStalePress, true);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) press = null;
  });

  window.addEventListener(
    "click",
    (event) => {
      const control = findControl(event.target);
      const el = asElement(event.target);
      if (!control || !el) return;
      const direct = el.closest(CONTROL) === control;
      const pointerClick =
        event.detail > 0 || (event instanceof PointerEvent && Boolean(event.pointerType));

      // A label first receives a click, then forwards one to its input as its default action.
      if (
        press?.phase === "forwarding" &&
        press.control === control &&
        direct &&
        (pointerClick || event.isTrusted)
      ) {
        press.phase = "spent";
        return;
      }

      // Keyboard, assistive technology and HTMLElement.click() do not need a pointer press.
      if (!pointerClick) return;

      if (press?.phase === "released" && press.control === control) {
        press.phase = direct ? "spent" : "forwarding";
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}
