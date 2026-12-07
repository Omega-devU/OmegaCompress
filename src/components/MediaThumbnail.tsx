import { FileText, Film, Image as ImageIcon, Music } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getCachedMediaThumbnail, getMediaThumbnail } from "../api";
import { Category } from "../types";

interface MediaThumbnailProps {
  path: string;
  category: Category;
  size?: "sm" | "md";
  title?: string;
}

function fallbackIcon(cat: Category, iconClass: string) {
  if (cat === "Image") return <ImageIcon className={`${iconClass} text-sky-500 shrink-0`} />;
  if (cat === "Video") return <Film className={`${iconClass} text-violet-500 shrink-0`} />;
  if (cat === "Audio") return <Music className={`${iconClass} text-yellow-500 shrink-0`} />;
  return <FileText className={`${iconClass} text-slate-500 dark:text-zinc-400 shrink-0`} />;
}

const intersectionCallbacks = new Map<Element, () => void>();
let sharedObserver: IntersectionObserver | null = null;

function getSharedObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const cb = intersectionCallbacks.get(entry.target);
          if (cb) {
            intersectionCallbacks.delete(entry.target);
            sharedObserver?.unobserve(entry.target);
            cb();
          }
        }
      },
      { rootMargin: "250px 0px" },
    );
  }
  return sharedObserver;
}

function ResolvedMediaThumbnail({ path, category, size = "md", title }: MediaThumbnailProps) {
  const [src, setSrc] = useState<string | null>(() => getCachedMediaThumbnail(path, category) ?? null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const cached = getCachedMediaThumbnail(path, category);
    if (cached !== undefined) {
      setSrc(cached);
      return;
    }
    setSrc(null);
    let cancelled = false;
    const loadThumb = () => {
      if (cancelled) return;
      getMediaThumbnail(path, category)
        .then((dataUrl) => {
          if (!cancelled) setSrc(dataUrl);
        })
        .catch(() => {
          if (!cancelled) setSrc(null);
        });
    };

    const el = boxRef.current;
    const obs = el ? getSharedObserver() : null;
    if (el && obs) {
      intersectionCallbacks.set(el, loadThumb);
      obs.observe(el);
      return () => {
        cancelled = true;
        intersectionCallbacks.delete(el);
        obs.unobserve(el);
      };
    }

    loadThumb();
    return () => {
      cancelled = true;
    };
  }, [path, category]);

  const boxClass = size === "sm" ? "w-7 h-7 rounded-md" : "w-9 h-9 rounded-lg";
  const iconClass = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";

  return (
    <div
      ref={boxRef}
      title={title}
      className={`${boxClass} shrink-0 overflow-hidden border border-slate-200/80 dark:border-zinc-700/80 bg-slate-100 dark:bg-zinc-800/90 flex items-center justify-center relative`}
    >
      {src ? (
        <img src={src} alt="" loading="lazy" className="w-full h-full object-cover" />
      ) : (
        fallbackIcon(category, iconClass)
      )}
    </div>
  );
}

export function MediaThumbnail(props: MediaThumbnailProps) {
  if (props.category === "Other") {
    const boxClass = props.size === "sm" ? "w-7 h-7 rounded-md" : "w-9 h-9 rounded-lg";
    const iconClass = props.size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";
    return (
      <div
        title={props.title}
        className={`${boxClass} shrink-0 overflow-hidden border border-slate-200/80 dark:border-zinc-700/80 bg-slate-100 dark:bg-zinc-800/90 flex items-center justify-center relative`}
      >
        <FileText className={`${iconClass} text-slate-500 dark:text-zinc-400 shrink-0`} />
      </div>
    );
  }
  return <ResolvedMediaThumbnail {...props} />;
}
