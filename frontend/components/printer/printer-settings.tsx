"use client";

import { Bluetooth, Cable, Printer, PrinterCheck, Unplug } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useT } from "@/hooks/use-t";
import {
  connectPrinter,
  disconnectPrinter,
  PrinterError,
  printTest,
  reconnectPrinter,
} from "@/lib/printer/printer";
import { bluetoothSupported, serialSupported } from "@/lib/printer/transport";
import { cn } from "@/lib/utils";
import { type PrintMode, usePrinterStore } from "@/stores/printer-store";

const BAUD_RATES = [9600, 19200, 38400, 57600, 115200];
const noop = () => () => undefined;

/** Connect and configure this device's thermal receipt printer. */
export function PrinterSettings() {
  const t = useT();
  const s = usePrinterStore();
  // Browser features, read after hydration (the page is pre-rendered without navigator).
  const support = {
    bluetooth: useSyncExternalStore(noop, bluetoothSupported, () => false),
    serial: useSyncExternalStore(noop, serialSupported, () => false),
  };
  const [busy, setBusy] = useState<null | "bluetooth" | "serial" | "test">(null);

  useEffect(() => {
    void reconnectPrinter();
  }, []);

  const fail = (error: unknown) => {
    if (error instanceof PrinterError && error.code === "CANCELLED") return;
    if (error instanceof PrinterError && error.code === "NO_WRITABLE") {
      toast.error(t("printer.noWritable"));
      return;
    }
    toast.error(
      t("printer.failed", { reason: error instanceof Error ? error.message : String(error) }),
    );
  };

  const connect = async (kind: "bluetooth" | "serial") => {
    setBusy(kind);
    try {
      const name = await connectPrinter(kind);
      toast.success(t("printer.status.connected", { name }));
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    try {
      const name = await printTest();
      toast.success(t("printer.printed"), { description: t("printer.printedOn", { name }) });
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  };

  const supported = support.bluetooth || support.serial;
  const connected = s.status === "connected" || s.status === "printing";
  const statusText =
    s.status === "connecting"
      ? t("printer.status.connecting")
      : s.status === "printing"
        ? t("printer.status.printing")
        : connected && s.printer
          ? t("printer.status.connected", { name: s.printer.name })
          : t("printer.status.disconnected");

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Printer className="size-4 text-muted-foreground" aria-hidden="true" />
          {t("printer.title")}
        </CardTitle>
        <CardDescription>{t("printer.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          {!supported && (
            <Alert>
              <Printer />
              <AlertDescription>{t("printer.unsupported")}</AlertDescription>
            </Alert>
          )}

          {/* Connection */}
          <div className="flex flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-center">
            <span
              className={cn(
                "flex size-11 shrink-0 items-center justify-center rounded-full",
                connected ? "bg-emerald-500/12 text-emerald-600" : "bg-muted text-muted-foreground",
              )}
              aria-hidden="true"
            >
              {s.status === "connecting" || s.status === "printing" ? (
                <Spinner />
              ) : connected ? (
                <PrinterCheck className="size-5" />
              ) : (
                <Printer className="size-5" />
              )}
            </span>
            <div className="min-w-0 flex-1" role="status" aria-live="polite">
              <p className="font-medium">{statusText}</p>
              {s.printer && !connected && (
                <p className="text-sm text-muted-foreground">{s.printer.name}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {connected ? (
                <>
                  <Button onClick={() => void test()} disabled={busy !== null}>
                    {busy === "test" ? <Spinner aria-hidden="true" /> : <PrinterCheck />}
                    {t("printer.testPrint")}
                  </Button>
                  <Button variant="outline" onClick={() => void disconnectPrinter()}>
                    <Unplug /> {t("printer.disconnect")}
                  </Button>
                </>
              ) : (
                <>
                  {support.bluetooth && (
                    <Button onClick={() => void connect("bluetooth")} disabled={busy !== null}>
                      {busy === "bluetooth" ? <Spinner aria-hidden="true" /> : <Bluetooth />}
                      {s.printer?.kind === "bluetooth"
                        ? t("printer.reconnect")
                        : t("printer.connectBluetooth")}
                    </Button>
                  )}
                  {support.serial && (
                    <Button
                      variant="outline"
                      onClick={() => void connect("serial")}
                      disabled={busy !== null}
                    >
                      {busy === "serial" ? <Spinner aria-hidden="true" /> : <Cable />}
                      {t("printer.connectSerial")}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
          {s.printer && !connected && (
            <Button
              variant="link"
              size="sm"
              className="h-auto w-fit p-0 text-muted-foreground"
              onClick={() => void disconnectPrinter(true)}
            >
              {t("printer.forget")}
            </Button>
          )}
          {support.serial && <FieldDescription>{t("printer.connectSerialHint")}</FieldDescription>}

          <Separator />

          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel id="printer-paper">{t("printer.paper")}</FieldLabel>
            </FieldContent>
            <ToggleGroup
              type="single"
              variant="outline"
              value={String(s.paper)}
              onValueChange={(v) => v && s.set({ paper: Number(v) as 58 | 80 })}
              aria-labelledby="printer-paper"
            >
              <ToggleGroupItem value="58">58 mm</ToggleGroupItem>
              <ToggleGroupItem value="80">80 mm</ToggleGroupItem>
            </ToggleGroup>
          </Field>

          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel id="printer-mode">{t("printer.mode")}</FieldLabel>
              <FieldDescription>{t("printer.modeHint")}</FieldDescription>
            </FieldContent>
            <ToggleGroup
              type="single"
              variant="outline"
              value={s.mode}
              onValueChange={(v) => v && s.set({ mode: v as PrintMode })}
              aria-labelledby="printer-mode"
            >
              <ToggleGroupItem value="auto">{t("printer.mode.auto")}</ToggleGroupItem>
              <ToggleGroupItem value="text">{t("printer.mode.text")}</ToggleGroupItem>
              <ToggleGroupItem value="image">{t("printer.mode.image")}</ToggleGroupItem>
            </ToggleGroup>
          </Field>

          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="printer-auto">{t("printer.autoPrint")}</FieldLabel>
              <FieldDescription>{t("printer.autoPrintHint")}</FieldDescription>
            </FieldContent>
            <Switch
              id="printer-auto"
              checked={s.autoPrint}
              onCheckedChange={(autoPrint) => s.set({ autoPrint })}
            />
          </Field>

          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="printer-qr">{t("printer.qr")}</FieldLabel>
              <FieldDescription>{t("printer.qrHint")}</FieldDescription>
            </FieldContent>
            <Switch id="printer-qr" checked={s.qr} onCheckedChange={(qr) => s.set({ qr })} />
          </Field>

          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="printer-logo">{t("printer.logo")}</FieldLabel>
              <FieldDescription>{t("printer.logoHint")}</FieldDescription>
            </FieldContent>
            <Switch
              id="printer-logo"
              checked={s.logo}
              onCheckedChange={(logo) => s.set({ logo })}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="printer-copies">{t("printer.copies")}</FieldLabel>
              <Select value={String(s.copies)} onValueChange={(v) => s.set({ copies: Number(v) })}>
                <SelectTrigger id="printer-copies" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[1, 2, 3].map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {support.serial && (
              <Field>
                <FieldLabel htmlFor="printer-baud">{t("printer.baudRate")}</FieldLabel>
                <Select
                  value={String(s.baudRate)}
                  onValueChange={(v) => s.set({ baudRate: Number(v) })}
                >
                  <SelectTrigger id="printer-baud" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BAUD_RATES.map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n.toLocaleString()} baud
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </div>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
