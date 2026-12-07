import { useEffect, useRef } from "react";

export const HEADER_ACTION_HOVER_DELAY_MS = 120;

export type HeaderActionVariant = "viewer" | "basic" | "advanced";

type AnimMode = "idle" | "running" | "stopping";

interface HeaderActionIconProps {
  variant: HeaderActionVariant;
  animate: boolean;
  className?: string;
}

const SLIDER_REST = {
  s1Y: "14",
  s1TopY1: "10",
  s2Y: "8",
  s2BotY2: "12",
  s3Y: "16",
  s3TopY1: "12",
} as const;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

export function HeaderActionIcon({
  variant,
  animate,
  className = "",
}: HeaderActionIconProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const viewerBaseRef = useRef<SVGGElement>(null);
  const viewerFlapsRef = useRef<SVGGElement>(null);
  const starMainRef = useRef<SVGPathElement>(null);
  const starTopRef = useRef<SVGGElement>(null);
  const starBotRef = useRef<SVGGElement>(null);
  const s1BotRef = useRef<SVGLineElement>(null);
  const s1TopRef = useRef<SVGLineElement>(null);
  const s1ThumbRef = useRef<SVGLineElement>(null);
  const s2BotRef = useRef<SVGLineElement>(null);
  const s2TopRef = useRef<SVGLineElement>(null);
  const s2ThumbRef = useRef<SVGLineElement>(null);
  const s3BotRef = useRef<SVGLineElement>(null);
  const s3TopRef = useRef<SVGLineElement>(null);
  const s3ThumbRef = useRef<SVGLineElement>(null);

  const reducedMotionRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);

  const stateRef = useRef({
    mode: "idle" as AnimMode,
    phase: 0,
    env: 0,
    speedScale: 1,
  });

  function setStateLabel(nextMode: AnimMode) {
    stateRef.current.mode = nextMode;
    svgRef.current?.setAttribute("data-icon-state", nextMode);
  }

  function resetSvgToRest() {
    viewerBaseRef.current?.removeAttribute("transform");
    viewerFlapsRef.current?.removeAttribute("transform");
    starMainRef.current?.removeAttribute("transform");
    starTopRef.current?.removeAttribute("transform");
    starBotRef.current?.removeAttribute("transform");

    s1BotRef.current?.setAttribute("y2", SLIDER_REST.s1Y);
    s1TopRef.current?.setAttribute("y1", SLIDER_REST.s1TopY1);
    s1ThumbRef.current?.setAttribute("y1", SLIDER_REST.s1Y);
    s1ThumbRef.current?.setAttribute("y2", SLIDER_REST.s1Y);

    s2BotRef.current?.setAttribute("y2", SLIDER_REST.s2BotY2);
    s2TopRef.current?.setAttribute("y1", SLIDER_REST.s2Y);
    s2ThumbRef.current?.setAttribute("y1", SLIDER_REST.s2Y);
    s2ThumbRef.current?.setAttribute("y2", SLIDER_REST.s2Y);

    s3BotRef.current?.setAttribute("y2", SLIDER_REST.s3Y);
    s3TopRef.current?.setAttribute("y1", SLIDER_REST.s3TopY1);
    s3ThumbRef.current?.setAttribute("y1", SLIDER_REST.s3Y);
    s3ThumbRef.current?.setAttribute("y2", SLIDER_REST.s3Y);
  }

  function cancelLoop() {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }

  function stopImmediately() {
    cancelLoop();
    const st = stateRef.current;
    st.phase = 0;
    st.env = 0;
    st.speedScale = 1;
    setStateLabel("idle");
    resetSvgToRest();
  }

  function ensureRunningLoop() {
    if (rafIdRef.current !== null) return;
    let lastTime = performance.now();

    const step = (now: number) => {
      rafIdRef.current = null;
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const st = stateRef.current;
      const period =
        variant === "viewer" ? 1.1 : variant === "basic" ? 1.05 : 1.15;
      const rampIn = 0.18;
      const rampOut = 0.36;

      if (st.mode === "running") {
        st.env = Math.min(1, st.env + dt / rampIn);
        st.speedScale = 1;
        st.phase += ((2 * Math.PI) / period) * dt;
      } else if (st.mode === "stopping") {
        st.env = Math.max(0, st.env - dt / rampOut);
        st.speedScale = Math.max(0, st.speedScale - dt / rampOut);
        st.phase += ((2 * Math.PI) / period) * st.speedScale * dt;
        if (st.env <= 0) {
          stopImmediately();
          return;
        }
      } else {
        return;
      }

      const e = smoothstep(st.env);

      if (variant === "viewer") {
        const wave = 0.5 - 0.5 * Math.cos(st.phase);
        const flapsY = -e * wave * 1.55;
        const flapsScaleX = 1 + e * wave * 0.04;
        const baseY = e * wave * 0.5;
        viewerFlapsRef.current?.setAttribute(
          "transform",
          `translate(0 ${flapsY.toFixed(3)}) translate(12 8.5) scale(${flapsScaleX.toFixed(4)} 1) translate(-12 -8.5)`,
        );
        viewerBaseRef.current?.setAttribute(
          "transform",
          `translate(0 ${baseY.toFixed(3)})`,
        );
      } else if (variant === "basic") {
        const mainWave = 0.5 - 0.5 * Math.cos(st.phase);
        const mainScale = 1 + e * mainWave * 0.08;
        const mainRot = e * Math.sin(st.phase) * 9;
        const topScale = 1 + e * Math.sin(st.phase + 0.8) * 0.28;
        const botScale = 1 + e * Math.sin(st.phase + 3.4) * 0.3;

        starMainRef.current?.setAttribute(
          "transform",
          `translate(12 12) rotate(${mainRot.toFixed(2)}) scale(${mainScale.toFixed(4)}) translate(-12 -12)`,
        );
        starTopRef.current?.setAttribute(
          "transform",
          `translate(20 5) scale(${topScale.toFixed(4)}) translate(-20 -5)`,
        );
        starBotRef.current?.setAttribute(
          "transform",
          `translate(4 18) scale(${botScale.toFixed(4)}) translate(-4 -18)`,
        );
      } else {
        const y1 = 14 + e * (11.2 + 3.2 * Math.sin(st.phase + 0.6) - 14);
        const y2 = 8 + e * (11.0 + 3.2 * Math.sin(st.phase + 2.7) - 8);
        const y3 = 16 + e * (12.5 + 3.6 * Math.sin(st.phase + 4.8) - 16);

        const y1s = y1.toFixed(3);
        const y1Top = (y1 - 4).toFixed(3);
        s1BotRef.current?.setAttribute("y2", y1s);
        s1TopRef.current?.setAttribute("y1", y1Top);
        s1ThumbRef.current?.setAttribute("y1", y1s);
        s1ThumbRef.current?.setAttribute("y2", y1s);

        const y2s = y2.toFixed(3);
        const y2Bot = (y2 + 4).toFixed(3);
        s2BotRef.current?.setAttribute("y2", y2Bot);
        s2TopRef.current?.setAttribute("y1", y2s);
        s2ThumbRef.current?.setAttribute("y1", y2s);
        s2ThumbRef.current?.setAttribute("y2", y2s);

        const y3s = y3.toFixed(3);
        const y3Top = (y3 - 4).toFixed(3);
        s3BotRef.current?.setAttribute("y2", y3s);
        s3TopRef.current?.setAttribute("y1", y3Top);
        s3ThumbRef.current?.setAttribute("y1", y3s);
        s3ThumbRef.current?.setAttribute("y2", y3s);
      }

      rafIdRef.current = window.requestAnimationFrame(step);
    };

    rafIdRef.current = window.requestAnimationFrame(step);
  }

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = mq.matches;
    const onChange = (e: MediaQueryListEvent) => {
      reducedMotionRef.current = e.matches;
      if (e.matches) {
        stopImmediately();
      }
    };
    mq.addEventListener("change", onChange);
    return () => {
      mq.removeEventListener("change", onChange);
      cancelLoop();
    };
  }, [variant]);

  useEffect(() => {
    const st = stateRef.current;

    if (reducedMotionRef.current) {
      if (st.mode !== "idle") stopImmediately();
      return;
    }

    if (animate) {
      if (st.mode === "idle") {
        st.phase = 0;
        st.env = 0;
        st.speedScale = 1;
        setStateLabel("running");
        ensureRunningLoop();
      } else if (st.mode === "stopping") {
        st.speedScale = 1;
        setStateLabel("running");
        ensureRunningLoop();
      }
    } else if (st.mode === "running") {
      setStateLabel("stopping");
      ensureRunningLoop();
    }
  }, [animate, variant]);

  return (
    <svg
      ref={svgRef}
      data-action-icon={variant}
      data-icon-state="idle"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {variant === "viewer" && (
        <>
          <g ref={viewerBaseRef}>
            <path d="M12 22v-9" />
            <path d="M20 13v3.87a2.06 2.06 0 0 1-1.11 1.83l-6 3.08a1.93 1.93 0 0 1-1.78 0l-6-3.08A2.06 2.06 0 0 1 4 16.87V13" />
          </g>
          <g ref={viewerFlapsRef}>
            <path d="M15.17 2.21a1.67 1.67 0 0 1 1.63 0L21 4.57a1.93 1.93 0 0 1 0 3.36L8.82 14.79a1.655 1.655 0 0 1-1.64 0L3 12.43a1.93 1.93 0 0 1 0-3.36z" />
            <path d="M21 12.43a1.93 1.93 0 0 0 0-3.36L8.83 2.2a1.64 1.64 0 0 0-1.63 0L3 4.57a1.93 1.93 0 0 0 0 3.36l12.18 6.86a1.636 1.636 0 0 0 1.63 0z" />
          </g>
        </>
      )}

      {variant === "basic" && (
        <>
          <path
            ref={starMainRef}
            d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"
          />
          <g ref={starTopRef}>
            <path d="M20 3v4" />
            <path d="M22 5h-4" />
          </g>
          <g ref={starBotRef}>
            <path d="M4 17v2" />
            <path d="M5 18H3" />
          </g>
        </>
      )}

      {variant === "advanced" && (
        <>
          <line ref={s1BotRef} x1="4" x2="4" y1="21" y2={SLIDER_REST.s1Y} />
          <line ref={s1TopRef} x1="4" x2="4" y1={SLIDER_REST.s1TopY1} y2="3" />
          <line ref={s2BotRef} x1="12" x2="12" y1="21" y2={SLIDER_REST.s2BotY2} />
          <line ref={s2TopRef} x1="12" x2="12" y1={SLIDER_REST.s2Y} y2="3" />
          <line ref={s3BotRef} x1="20" x2="20" y1="21" y2={SLIDER_REST.s3Y} />
          <line ref={s3TopRef} x1="20" x2="20" y1={SLIDER_REST.s3TopY1} y2="3" />
          <line ref={s1ThumbRef} x1="2" x2="6" y1={SLIDER_REST.s1Y} y2={SLIDER_REST.s1Y} />
          <line ref={s2ThumbRef} x1="10" x2="14" y1={SLIDER_REST.s2Y} y2={SLIDER_REST.s2Y} />
          <line ref={s3ThumbRef} x1="18" x2="22" y1={SLIDER_REST.s3Y} y2={SLIDER_REST.s3Y} />
        </>
      )}
    </svg>
  );
}
