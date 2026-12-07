"use client";

import { ImageUp, RefreshCw, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { productsApi } from "@/lib/api/catalog";
import { errorMessage } from "@/lib/api/client";
import { IMAGE_ACCEPT, mediaUrl, prepareImage } from "@/lib/media";
import { cn } from "@/lib/utils";

/**
 * Product photo: pick or drop an image, it is shrunk in the browser and stored
 * on the server; the field's value is the stored path ("" = no image).
 */
export function ProductImageField({
  value,
  onChange,
  error,
  disabled,
  className,
}: {
  value: string;
  onChange: (path: string) => void;
  error?: { message?: string } | undefined;
  disabled?: boolean;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [broken, setBroken] = useState<string | null>(null);
  const src = mediaUrl(value);
  const showImage = src && broken !== src;

  async function pick(file: File | undefined) {
    if (!file || busy) return;
    setBusy(true);
    try {
      const image = await prepareImage(file);
      const { url } = await productsApi.uploadImage(image);
      onChange(url);
    } catch (e) {
      toast.error(errorMessage(e, "Couldn't upload the image"));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <Field data-invalid={Boolean(error)} className={className}>
      <FieldLabel htmlFor="product-image">Image (optional)</FieldLabel>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <button
          id="product-image"
          type="button"
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!disabled) void pick(e.dataTransfer.files[0]);
          }}
          aria-label={showImage ? "Change image" : "Upload image"}
          className={cn(
            "relative flex size-32 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed bg-muted/40 text-muted-foreground transition-colors outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60",
            dragging && "border-primary bg-primary/5",
            error && "border-destructive",
          )}
        >
          {showImage ? (
            // eslint-disable-next-line @next/next/no-img-element -- static export: no next/image optimisation
            <img
              src={src}
              alt="Product"
              decoding="async"
              onError={() => setBroken(src)}
              className="size-full bg-white object-contain"
            />
          ) : (
            <span className="flex flex-col items-center gap-1 text-xs">
              <ImageUp className="size-7" aria-hidden="true" />
              {broken ? "Image not found" : "Add photo"}
            </span>
          )}
          {busy && (
            <span className="absolute inset-0 flex items-center justify-center bg-background/70">
              <Spinner className="size-6" aria-hidden="true" />
            </span>
          )}
        </button>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || busy}
              onClick={() => input.current?.click()}
            >
              {value ? <RefreshCw /> : <ImageUp />}
              {busy ? "Uploading…" : value ? "Change image" : "Upload image"}
            </Button>
            {value && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled || busy}
                onClick={() => {
                  setBroken(null);
                  onChange("");
                }}
              >
                <Trash2 /> Remove
              </Button>
            )}
          </div>
          <FieldDescription>
            Click or drop a photo · JPEG, PNG or WebP. It is resized automatically and saved when
            you save the product.
          </FieldDescription>
          <FieldError errors={[error]} />
        </div>
      </div>
      <Input
        ref={input}
        type="file"
        accept={IMAGE_ACCEPT}
        className="hidden"
        tabIndex={-1}
        onChange={(e) => void pick(e.target.files?.[0])}
      />
    </Field>
  );
}
