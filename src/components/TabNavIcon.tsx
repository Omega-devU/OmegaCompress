import { useEffect, useId, useRef } from "react";
import type { AppTab } from "../types";

export const TAB_ICON_HOVER_DELAY_MS = 750;

type AnimMode = "idle" | "running" | "stopping";

interface TabNavIconProps {
  tabId: AppTab;
  animate: boolean;
  className?: string;
}

const REST_Y2 = {
  b1: "14",
  b2: "5",
  b3: "9",
} as const;

const PERIODIC_ICON_CONFIG = {
  settings: {
    period: 60,
    cruiseVel: 165,
    accelTime: 0.18,
    minCoast: 28,
    stopMin: 0.28,
    stopMax: 0.52,
  },
  media: {
    period: 9,
    cruiseVel: 14.0,
    accelTime: 0.18,
    minCoast: 3.6,
    stopMin: 0.28,
    stopMax: 0.5,
  },
} as const;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

export function TabNavIcon({ tabId, animate, className = "" }: TabNavIconProps) {
  const uidRaw = useId();
  const uidClean = uidRaw.replace(/:/g, "");
  const clipId = `tab-film-clip-${uidClean}`;
  const saveClipId = `tab-save-clip-${uidClean}`;

  const svgRef = useRef<SVGSVGElement>(null);
  const entryFolderRef = useRef<SVGPathElement>(null);
  const entryArrowRef = useRef<SVGGElement>(null);
  const filmStripRef = useRef<SVGGElement>(null);
  const outputDiskRef = useRef<SVGGElement>(null);
  const outputSlotRef = useRef<SVGLineElement>(null);
  const bar1Ref = useRef<SVGLineElement>(null);
  const bar2Ref = useRef<SVGLineElement>(null);
  const bar3Ref = useRef<SVGLineElement>(null);
  const gearRef = useRef<SVGGElement>(null);
  const aboutRingRef = useRef<SVGCircleElement>(null);
  const aboutGlyphRef = useRef<SVGGElement>(null);
  const aboutStemRef = useRef<SVGPathElement>(null);
  const aboutDotRef = useRef<SVGPathElement>(null);

  const reducedMotionRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);

  const stateRef = useRef({
    mode: "idle" as AnimMode,
    // Cyclic envelope state (entry, output, status, about)
    phase: 0,
    env: 0,
    speedScale: 1,
    // Periodic forward state (media, settings)
    pos: 0,
    vel: 0,
    stopStartPos: 0,
    stopTargetPos: 0,
    stopDuration: 0.4,
    stopElapsed: 0,
    stopM0: 0,
  });

  function setStateLabel(nextMode: AnimMode) {
    stateRef.current.mode = nextMode;
    svgRef.current?.setAttribute("data-icon-state", nextMode);
  }

  function resetSvgToRest() {
    entryFolderRef.current?.removeAttribute("transform");
    entryArrowRef.current?.removeAttribute("transform");
    filmStripRef.current?.removeAttribute("transform");
    outputDiskRef.current?.removeAttribute("transform");
    outputSlotRef.current?.setAttribute("opacity", "0");
    bar1Ref.current?.setAttribute("y2", REST_Y2.b1);
    bar2Ref.current?.setAttribute("y2", REST_Y2.b2);
    bar3Ref.current?.setAttribute("y2", REST_Y2.b3);
    gearRef.current?.removeAttribute("transform");
    aboutRingRef.current?.removeAttribute("transform");
    aboutGlyphRef.current?.removeAttribute("transform");
    aboutStemRef.current?.removeAttribute("transform");
    aboutDotRef.current?.removeAttribute("transform");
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
    st.pos = 0;
    st.vel = 0;
    st.stopStartPos = 0;
    st.stopTargetPos = 0;
    st.stopElapsed = 0;
    st.stopM0 = 0;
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
      const isPeriodic = tabId === "media" || tabId === "settings";

      if (isPeriodic) {
        const cfg =
          tabId === "settings"
            ? PERIODIC_ICON_CONFIG.settings
            : PERIODIC_ICON_CONFIG.media;

        if (st.mode === "running") {
          st.vel = Math.min(cfg.cruiseVel, st.vel + (cfg.cruiseVel / cfg.accelTime) * dt);
          st.pos += st.vel * dt;
        } else if (st.mode === "stopping") {
          st.stopElapsed += dt;
          const u = Math.min(1, st.stopElapsed / st.stopDuration);
          if (u >= 1) {
            stopImmediately();
            return;
          }
          const d = st.stopTargetPos - st.stopStartPos;
          const u2 = u * u;
          const u3 = u2 * u;
          st.pos =
            st.stopStartPos +
            d * (3 * u2 - 2 * u3) +
            st.stopM0 * (u - 2 * u2 + u3);
        } else {
          return;
        }

        if (tabId === "settings") {
          const deg = st.pos % cfg.period;
          gearRef.current?.setAttribute(
            "transform",
            `rotate(${deg.toFixed(2)} 12 12)`,
          );
        } else {
          const dy = st.pos % cfg.period;
          filmStripRef.current?.setAttribute(
            "transform",
            `translate(0 ${dy.toFixed(3)})`,
          );
        }

        rafIdRef.current = window.requestAnimationFrame(step);
        return;
      }

      // Cyclic envelope controller: entry, output, status, about
      const cfg =
        tabId === "entry"
          ? { period: 0.82, rampIn: 0.16, rampOut: 0.36 }
          : tabId === "output"
            ? { period: 1.05, rampIn: 0.18, rampOut: 0.38 }
            : tabId === "status"
              ? { period: 2.1, rampIn: 0.22, rampOut: 0.42 }
              : { period: 0.88, rampIn: 0.16, rampOut: 0.36 };

      if (st.mode === "running") {
        st.env = Math.min(1, st.env + dt / cfg.rampIn);
        st.speedScale = 1;
        st.phase += ((2 * Math.PI) / cfg.period) * dt;
      } else if (st.mode === "stopping") {
        st.env = Math.max(0, st.env - dt / cfg.rampOut);
        st.speedScale = Math.max(0, st.speedScale - dt / cfg.rampOut);
        st.phase += ((2 * Math.PI) / cfg.period) * st.speedScale * dt;
        if (st.env <= 0) {
          stopImmediately();
          return;
        }
      } else {
        return;
      }

      const e = smoothstep(st.env);

      if (tabId === "entry") {
        const wave = Math.pow(0.5 - 0.5 * Math.cos(st.phase), 1.25);
        const arrowX = e * wave * 4.8;
        const folderX =
          e *
          Math.pow(0.5 - 0.5 * Math.cos(Math.max(0, st.phase - 0.25)), 1.25) *
          0.65;
        entryArrowRef.current?.setAttribute(
          "transform",
          `translate(${arrowX.toFixed(3)} 0)`,
        );
        entryFolderRef.current?.setAttribute(
          "transform",
          `translate(${folderX.toFixed(3)} 0)`,
        );
      } else if (tabId === "output") {
        const c = ((st.phase / (2 * Math.PI)) % 1 + 1) % 1;
        let rawY = 0;
        if (c < 0.18) {
          rawY = 1.8 * smoothstep(c / 0.18);
        } else if (c < 0.6) {
          rawY = 1.8 + (-10.0 - 1.8) * smoothstep((c - 0.18) / 0.42);
        } else if (c < 0.72) {
          rawY = -10.0;
        } else {
          rawY = -10.0 * (1 - smoothstep((c - 0.72) / 0.28));
        }
        const diskY = e * rawY;
        outputDiskRef.current?.setAttribute(
          "transform",
          `translate(0 ${diskY.toFixed(3)})`,
        );
        outputSlotRef.current?.setAttribute("opacity", e.toFixed(3));
      } else if (tabId === "status") {
        const y1 = 14 + e * (12.25 + 3.25 * Math.sin(st.phase - 0.4) - 14);
        const y2 = 5 + e * (8.25 + 3.75 * Math.sin(st.phase + 1.7) - 5);
        const y3 = 9 + e * (10.25 + 4.25 * Math.sin(st.phase + 3.8) - 9);
        bar1Ref.current?.setAttribute("y2", y1.toFixed(3));
        bar2Ref.current?.setAttribute("y2", y2.toFixed(3));
        bar3Ref.current?.setAttribute("y2", y3.toFixed(3));
      } else if (tabId === "about") {
        const dotWave = 0.5 - 0.5 * Math.cos(st.phase);
        const stemWave = 0.5 - 0.5 * Math.cos(Math.max(0, st.phase - 0.3));
        const tiltDeg = e * Math.sin(st.phase) * 9.5;
        const dotY = -e * dotWave * 2.3;
        const stemY = -e * stemWave * 0.95;
        const ringScale = 1 + e * dotWave * 0.05;
        aboutRingRef.current?.setAttribute(
          "transform",
          `translate(12 12) scale(${ringScale.toFixed(4)}) translate(-12 -12)`,
        );
        aboutGlyphRef.current?.setAttribute(
          "transform",
          `rotate(${tiltDeg.toFixed(2)} 12 14)`,
        );
        aboutStemRef.current?.setAttribute(
          "transform",
          `translate(0 ${stemY.toFixed(3)})`,
        );
        aboutDotRef.current?.setAttribute(
          "transform",
          `translate(0 ${dotY.toFixed(3)})`,
        );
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
  }, [tabId]);

  useEffect(() => {
    const st = stateRef.current;

    if (reducedMotionRef.current) {
      if (st.mode !== "idle") stopImmediately();
      return;
    }

    const isPeriodic = tabId === "media" || tabId === "settings";

    if (animate) {
      if (st.mode === "idle") {
        st.phase = 0;
        st.env = 0;
        st.speedScale = 1;
        st.pos = 0;
        st.vel = 0;
        setStateLabel("running");
        ensureRunningLoop();
      } else if (st.mode === "stopping") {
        if (isPeriodic) {
          const d = st.stopTargetPos - st.stopStartPos;
          const u = Math.min(1, st.stopElapsed / st.stopDuration);
          const u2 = u * u;
          st.vel = Math.max(
            0,
            (d * (6 * u - 6 * u2) + st.stopM0 * (1 - 4 * u + 3 * u2)) /
              st.stopDuration,
          );
        } else {
          st.speedScale = 1;
        }
        setStateLabel("running");
        ensureRunningLoop();
      }
    } else if (st.mode === "running") {
      if (isPeriodic) {
        const cfg =
          tabId === "settings"
            ? PERIODIC_ICON_CONFIG.settings
            : PERIODIC_ICON_CONFIG.media;
        const target =
          Math.ceil((st.pos + Math.max(cfg.minCoast, st.vel * 0.25)) / cfg.period) *
          cfg.period;
        const d = Math.max(0.001, target - st.pos);
        const duration = clamp(
          (2.2 * d) / Math.max(st.vel, cfg.cruiseVel * 0.2),
          cfg.stopMin,
          cfg.stopMax,
        );
        st.stopStartPos = st.pos;
        st.stopTargetPos = target;
        st.stopDuration = duration;
        st.stopElapsed = 0;
        st.stopM0 = Math.min(st.vel * duration, 2.8 * d);
      }
      setStateLabel("stopping");
      ensureRunningLoop();
    }
  }, [animate, tabId]);

  return (
    <svg
      ref={svgRef}
      data-tab-icon={tabId}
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
      {tabId === "entry" && (
        <>
          <path
            ref={entryFolderRef}
            d="M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1"
          />
          <g ref={entryArrowRef}>
            <path d="M2 13h10" />
            <path d="m9 16 3-3-3-3" />
          </g>
        </>
      )}

      {tabId === "media" && (
        <>
          <defs>
            <clipPath id={clipId}>
              <rect x="3" y="4" width="18" height="16" />
            </clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            <g ref={filmStripRef}>
              <path d="M3 -6h18" />
              <path d="M3 3h18" />
              <path d="M3 12h18" />
              <path d="M3 -1.5h4" />
              <path d="M3 7.5h4" />
              <path d="M3 16.5h4" />
              <path d="M17 -1.5h4" />
              <path d="M17 7.5h4" />
              <path d="M17 16.5h4" />
            </g>
          </g>
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <path d="M7 3v18" />
          <path d="M17 3v18" />
        </>
      )}

      {tabId === "output" && (
        <>
          <defs>
            <clipPath id={saveClipId}>
              <rect x="0" y="1.9" width="24" height="22.1" />
            </clipPath>
          </defs>
          <g clipPath={`url(#${saveClipId})`}>
            <g ref={outputDiskRef}>
              <path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
              <path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7" />
              <path d="M7 3v4a1 1 0 0 0 1 1h7" />
            </g>
          </g>
          <line ref={outputSlotRef} x1="2" y1="2" x2="22" y2="2" opacity="0" />
        </>
      )}

      {tabId === "status" && (
        <>
          <path d="M3 3v16a2 2 0 0 0 2 2h16" />
          <line ref={bar1Ref} x1="8" y1="17" x2="8" y2={REST_Y2.b1} />
          <line ref={bar2Ref} x1="13" y1="17" x2="13" y2={REST_Y2.b2} />
          <line ref={bar3Ref} x1="18" y1="17" x2="18" y2={REST_Y2.b3} />
        </>
      )}

      {tabId === "settings" && (
        <g ref={gearRef}>
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </g>
      )}

      {tabId === "about" && (
        <>
          <circle ref={aboutRingRef} cx="12" cy="12" r="10" />
          <g ref={aboutGlyphRef}>
            <path ref={aboutStemRef} d="M12 16v-4" />
            <path ref={aboutDotRef} d="M12 8h.01" />
          </g>
        </>
      )}
    </svg>
  );
}
