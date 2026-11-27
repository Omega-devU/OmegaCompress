import { FileText, Film, Image as ImageIcon, Music } from "lucide-react";
import { useEffect, useState } from "react";
import { getMediaThumbnail } from "../api";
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

export function MediaThumbnail({ path, category, size = "md", title }: MediaThumbnailProps) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (category === "Other") {
      setSrc(null);
      return;
    }
    let cancelled = false;
    getMediaThumbnail(path, category)
      .then((dataUrl) => {
        if (!cancelled) setSrc(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setSrc(null);
      });
    return () => {
      cancelled = true;
    };
  }, [path, category]);

  const boxClass =
    size === "sm"
      ? "w-7 h-7 rounded-md"
      : "w-9 h-9 rounded-lg";
  const iconClass = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";

  return (
    <div
      title={title}
      className={`${boxClass} shrink-0 overflow-hidden border border-slate-200/80 dark:border-zinc-700/80 bg-slate-100 dark:bg-zinc-800/90 flex items-center justify-center relative`}
    >
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          className="w-full h-full object-cover"
        />
      ) : (
        fallbackIcon(category, iconClass)
      )}
    </div>
  );
}
