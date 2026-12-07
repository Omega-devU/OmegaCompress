import { AlertTriangle, X } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../i18n";
import type { ImageCodecChoice, InputFileItem } from "../types";
import { getLowerExtension, isAnimatedImageItem } from "../utils/media";

export function ImageFormatWarning({
  codec, items, showCompression = false, dismissed, onDismiss,
}: {
  codec: ImageCodecChoice;
  items: readonly InputFileItem[];
  showCompression?: boolean;
  dismissed?: readonly string[];
  onDismiss?: (key: string) => void;
}) {
  const { tr } = useI18n();
  const [closed, setClosed] = useState<string[]>([]);
  if (codec !== "jpeg" && codec !== "png") return null;

  const animated = items.filter(isAnimatedImageItem).map((item) => getLowerExtension(item.path));
  const gifOrWebp = animated.includes("gif") || animated.includes("webp");
  const avif = animated.includes("avif");
  const hasAnimation = gifOrWebp || avif;
  const key = hasAnimation ? `${codec}:animated:${gifOrWebp}:${avif}` : codec;
  if ((!showCompression && !hasAnimation) || (dismissed ?? closed).includes(key)) return null;

  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-300">
      <AlertTriangle className="mt-1 size-3.5 shrink-0" aria-hidden="true" />
      <div className="flex-1 space-y-1 py-0.5 leading-snug" role="status">
        {hasAnimation ? (
          <>
            <p className="font-semibold">{tr("Imagens animadas detectadas", "Animated images detected")}</p>
            {codec === "jpeg" ? (
              <p>{tr(
                "JPEG é estático. As imagens animadas seguem a regra dos originais: copiar ou ignorar.",
                "JPEG is static. Animated images follow the original-file rule: copy or skip.",
              )}</p>
            ) : (
              <>
                {gifOrWebp && <p>{tr(
                  "GIF e WebP animados seguem a regra dos originais: copiar ou ignorar.",
                  "Animated GIF and WebP follow the original-file rule: copy or skip.",
                )}</p>}
                {avif && <p>{tr(
                  "Ao converter um AVIF animado, o app gera um PNG animado (APNG). Visualizadores que só leem PNG estático mostram apenas um quadro.",
                  "Converting an animated AVIF creates an animated PNG (APNG). Viewers that only support static PNG show a single frame.",
                )}</p>}
              </>
            )}
          </>
        ) : <p>{tr("PNG e JPEG podem gerar arquivos maiores que AVIF e WebP.", "PNG and JPEG can produce larger files than AVIF and WebP.")}</p>}
      </div>
      <button type="button" aria-label={tr("Fechar aviso", "Dismiss warning")}
        onClick={() => onDismiss ? onDismiss(key) : setClosed((previous) => [...previous, key])}
        className="shrink-0 cursor-pointer rounded p-1 text-slate-600 hover:bg-amber-500/15 dark:text-zinc-200">
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
