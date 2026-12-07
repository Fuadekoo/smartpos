"use client";

import { ImageOff } from "lucide-react";
import { useState } from "react";
import { mediaUrl } from "@/lib/media";
import { cn } from "@/lib/utils";

/**
 * Small product photo for lists. Lazy-loaded: the browser fetches it only when
 * the row scrolls into view. Falls back to a placeholder when there is no
 * image or it fails to load.
 */
export function ProductThumb({
  imageUrl,
  size = 40,
  className,
}: {
  imageUrl: string | null | undefined;
  size?: number;
  className?: string;
}) {
  const src = mediaUrl(imageUrl);
  const [failed, setFailed] = useState<string | null>(null);
  const style = { width: size, height: size };
  if (!src || failed === src) {
    return (
      <span
        style={style}
        className={cn(
          "flex shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground",
          className,
        )}
      >
        <ImageOff className="size-[45%] max-h-4 max-w-4" aria-hidden="true" />
      </span>
    );
  }
  return (
    // Static export: next/image optimisation isn't available.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      width={size}
      height={size}
      style={style}
      onError={() => setFailed(src)}
      className={cn("shrink-0 rounded-md border bg-white object-cover", className)}
    />
  );
}
