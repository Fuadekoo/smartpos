"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ImageUp, RotateCcw, ShoppingBasket, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import {
  BRANDING_QUERY_KEY,
  type Branding,
  cacheBranding,
  useBranding,
} from "@/hooks/use-branding";
import { settingsApi } from "@/lib/api/admin";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/utils";

const MAX_INPUT_BYTES = 5 * 1024 * 1024;
const MAX_STORED_CHARS = 690_000; // backend limit is 700k characters
const MAX_SIDE = 512;
const ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml";

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Couldn't read the file"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("This file isn't a readable image"));
    img.src = src;
  });
}

/**
 * Prepares an uploaded logo: small SVGs are kept as vectors; everything else is
 * scaled to fit 512×512 (never enlarged), keeping transparency, as PNG — or WebP
 * if the PNG would be too big.
 */
async function prepareLogo(file: File): Promise<string> {
  if (!ACCEPT.split(",").includes(file.type)) throw new Error("Use a PNG, JPEG, WebP or SVG image");
  if (file.size > MAX_INPUT_BYTES) throw new Error("The file is larger than 5 MB");
  const original = await readAsDataUrl(file);
  if (file.type === "image/svg+xml" && original.length <= MAX_STORED_CHARS) {
    await loadImage(original); // make sure it renders
    return original;
  }
  const img = await loadImage(original);
  const width = img.naturalWidth || MAX_SIDE;
  const height = img.naturalHeight || MAX_SIDE;
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't process the image");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  let result = canvas.toDataURL("image/png");
  if (result.length > MAX_STORED_CHARS) result = canvas.toDataURL("image/webp", 0.9);
  if (result.length > MAX_STORED_CHARS)
    throw new Error("The logo is too detailed; try a simpler image");
  return result;
}

/** Settings → Company info: the company logo, or the default cart logo. */
export function LogoSettings({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const { logo, name } = useBranding();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const shown = preview ?? logo;

  const save = useMutation({
    mutationFn: (value: string | null) => settingsApi.update("branding", { logo: value }),
    meta: { silent: true },
    onSuccess: (_res, value) => {
      const next: Branding = { name, logo: value };
      queryClient.setQueryData(BRANDING_QUERY_KEY, next);
      cacheBranding(next);
      void queryClient.invalidateQueries({ queryKey: BRANDING_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      setPreview(null);
      setConfirmRemove(false);
      toast.success(value ? "Logo saved. Everyone sees it now." : "Back to the default logo.");
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setProcessing(true);
    try {
      setPreview(await prepareLogo(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't use this image");
    } finally {
      setProcessing(false);
      if (input.current) input.current.value = "";
    }
  };

  const busy = processing || save.isPending;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ImageUp className="size-4 text-muted-foreground" aria-hidden="true" />
          Company logo
          {preview && <Badge variant="secondary">Not saved yet</Badge>}
        </CardTitle>
        <CardDescription>
          Shown in the menu, on the sign-in page, in the browser tab and on receipts. Without a logo
          the app uses the cart symbol.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <FormAlert message={error} />
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          {/* Drop zone + current logo */}
          <Button
            type="button"
            variant="outline"
            disabled={!canManage || busy}
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              if (canManage) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (canManage) void pick(e.dataTransfer.files[0]);
            }}
            className={cn(
              "h-auto min-h-48 flex-col gap-3 border-dashed p-6 whitespace-normal",
              dragging && "border-primary bg-primary/5",
            )}
            aria-label={shown ? "Change logo" : "Upload logo"}
          >
            {processing ? (
              <Spinner className="size-6" aria-hidden="true" />
            ) : shown ? (
              // eslint-disable-next-line @next/next/no-img-element -- data URL preview
              <img src={shown} alt="Company logo" className="max-h-28 max-w-full object-contain" />
            ) : (
              <span className="flex size-20 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
                <ShoppingBasket className="size-9" aria-hidden="true" />
              </span>
            )}
            {canManage && (
              <span className="flex flex-col items-center gap-1 text-center">
                <span className="flex items-center gap-1.5 font-medium">
                  <Upload className="size-4" aria-hidden="true" />
                  {shown ? "Change logo" : "Upload logo"}
                </span>
                <span className="text-xs font-normal text-muted-foreground">
                  Click or drop an image · PNG, JPG, WebP or SVG · up to 5 MB
                </span>
              </span>
            )}
          </Button>
          <Input
            ref={input}
            type="file"
            accept={ACCEPT}
            className="hidden"
            tabIndex={-1}
            onChange={(e) => void pick(e.target.files?.[0])}
          />

          {/* Where it appears */}
          <div className="space-y-3">
            <p className="text-sm font-medium">Preview</p>
            <div className="flex items-center gap-2 rounded-lg bg-sidebar p-3 text-sidebar-foreground">
              <PreviewMark src={shown} />
              <div className="min-w-0 text-sm leading-tight">
                <p className="truncate font-semibold">{name}</p>
                <p className="truncate text-xs opacity-70">Menu</p>
              </div>
            </div>
            <div className="mx-auto w-48 rounded-md border bg-white p-3 text-center font-mono text-[10px] leading-snug text-black shadow-sm">
              {shown ? (
                // eslint-disable-next-line @next/next/no-img-element -- data URL preview
                <img
                  src={shown}
                  alt=""
                  className="mx-auto mb-1 max-h-10 object-contain grayscale"
                />
              ) : null}
              <p className="font-sans text-xs font-bold">{name}</p>
              <p>Receipt · 0001</p>
              <p className="tracking-widest text-neutral-400">- - - - - - - - -</p>
              <p className="flex justify-between">
                <span>TOTAL</span>
                <span>Br 120.00</span>
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              Tip: a square logo on a transparent or white background looks best. Thermal printers
              print it in black and white.
            </p>
          </div>
        </div>

        {canManage && (
          <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
            {preview ? (
              <>
                <Button variant="outline" onClick={() => setPreview(null)} disabled={busy}>
                  Discard
                </Button>
                <Button onClick={() => save.mutate(preview)} disabled={busy}>
                  {save.isPending && <Spinner aria-hidden="true" />}
                  Save logo
                </Button>
              </>
            ) : (
              logo && (
                <Button variant="outline" onClick={() => setConfirmRemove(true)} disabled={busy}>
                  <RotateCcw /> Use default logo
                </Button>
              )
            )}
          </div>
        )}
      </CardContent>

      <AlertDialog
        open={confirmRemove}
        onOpenChange={(o) => !save.isPending && setConfirmRemove(o)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove the company logo?</AlertDialogTitle>
            <AlertDialogDescription>
              Everyone will see the default cart logo again, in the app and on receipts. You can
              upload a logo again at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep logo</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                save.mutate(null);
              }}
            >
              {save.isPending && <Spinner aria-hidden="true" />}
              Use default logo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function PreviewMark({ src }: { src: string | null }) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element -- data URL preview
    return <img src={src} alt="" className="size-8 rounded-lg bg-white object-contain p-0.5" />;
  }
  return (
    <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
      <ShoppingBasket className="size-4" aria-hidden="true" />
    </span>
  );
}
