"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Battery,
  BatteryCharging,
  BatteryLow,
  CheckCircle2,
  Copy,
  MoreHorizontal,
  Nfc,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Smartphone,
  Trash2,
  UserRound,
} from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { QueryError } from "@/components/data/query-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useCardConfig } from "@/components/payments/use-card-config";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { API_BASE, errorMessage } from "@/lib/api/client";
import {
  type DisplayStatus,
  devicesApi,
  displayStatus,
  type PairingCode,
  type PaymentDevice,
  serverAddressForPhones,
} from "@/lib/api/devices";
import { formatDateTime, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const ANY_BRANCH = "any";
const QUERY_KEY = ["devices"];

/** "just now", "3 min ago", "2 h ago", then the date. */
export function timeAgo(value: string | null, now = Date.now()): string {
  if (!value) return "never";
  const seconds = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000));
  if (seconds < 15) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return formatDateTime(value);
}

const STATUS: Record<DisplayStatus, { label: string; dot: string; text: string }> = {
  ready: {
    label: "Online · ready",
    dot: "bg-emerald-500",
    text: "text-emerald-700 dark:text-emerald-400",
  },
  busy: {
    label: "Online · taking a payment",
    dot: "bg-sky-500 animate-pulse",
    text: "text-sky-700 dark:text-sky-400",
  },
  setup: {
    label: "Online · setting up",
    dot: "bg-amber-500",
    text: "text-amber-700 dark:text-amber-400",
  },
  problem: {
    label: "Online · needs attention",
    dot: "bg-amber-500",
    text: "text-amber-700 dark:text-amber-400",
  },
  offline: { label: "Offline", dot: "bg-red-500", text: "text-red-700 dark:text-red-400" },
  never: {
    label: "Not connected yet",
    dot: "bg-muted-foreground/50",
    text: "text-muted-foreground",
  },
  off: { label: "Turned off", dot: "bg-muted-foreground/50", text: "text-muted-foreground" },
};

/** Ticks every second, so "last seen" and countdowns stay current. */
function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Settings → Terminals: connect phones and watch their live status. */
export function TerminalSettings({ canManage }: { canManage: boolean }) {
  const devices = useQuery({
    queryKey: QUERY_KEY,
    queryFn: devicesApi.list,
    // Live status: phones report every 20 seconds.
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
  const config = useCardConfig();
  const [connecting, setConnecting] = useState(false);
  const now = useNow();

  const list = devices.data ?? [];
  const online = list.filter((d) => d.isActive && d.connection === "online").length;
  const tap = config.data?.tapToPhone;

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1.5">
            <CardTitle className="flex items-center gap-2">
              <Smartphone className="size-5" aria-hidden="true" />
              Payment terminals
            </CardTitle>
            <CardDescription>
              Android phones running the SmartPOS Tap app take card payments for the tills. Only
              terminals connected here can take payments.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {devices.isFetching && !devices.isPending && (
              <RefreshCw
                className="size-4 animate-spin text-muted-foreground"
                aria-label="Refreshing"
              />
            )}
            {canManage && (
              <Button onClick={() => setConnecting(true)}>
                <Plus aria-hidden="true" />
                Connect a terminal
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="grid gap-3">
          {tap && !tap.enabled && (
            <Alert>
              <AlertTriangle />
              <AlertTitle>Tap to phone is turned off on the server</AlertTitle>
              <AlertDescription>
                Terminals can connect and report their status, but cannot take payments until the
                server sets <code>TAP_TO_PHONE_MODE</code> to <code>mock</code> or <code>sdk</code>.
              </AlertDescription>
            </Alert>
          )}
          {tap?.enabled && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Nfc className="size-4" aria-hidden="true" />
              Card reader:
              {tap.mode === "mock" ? (
                <Badge variant="secondary">Simulated (no real cards)</Badge>
              ) : (
                <Badge>Visa Tap to Pay{config.data?.testMode ? " · test" : ""}</Badge>
              )}
              {list.length > 0 && (
                <span>
                  · {online} of {list.length} online
                </span>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {devices.isError ? (
        <QueryError error={devices.error} onRetry={() => void devices.refetch()} />
      ) : devices.isPending ? (
        Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-28" />)
      ) : list.length === 0 ? (
        <Card>
          <CardContent>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Smartphone />
                </EmptyMedia>
                <EmptyTitle>No terminals yet</EmptyTitle>
                <EmptyDescription>
                  Install the SmartPOS Tap app on an Android phone, then connect it with a one-time
                  code.
                </EmptyDescription>
              </EmptyHeader>
              {canManage && (
                <EmptyContent>
                  <Button onClick={() => setConnecting(true)}>
                    <Plus aria-hidden="true" />
                    Connect a terminal
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          </CardContent>
        </Card>
      ) : (
        <ul className="grid gap-3" aria-label="Payment terminals">
          {list.map((device) => (
            <TerminalRow key={device.id} device={device} canManage={canManage} now={now} />
          ))}
        </ul>
      )}

      <HowToConnect />

      {canManage && connecting && <ConnectDialog open onOpenChange={setConnecting} />}
    </div>
  );
}

function BatteryInfo({ percent, charging }: { percent: number | null; charging: boolean | null }) {
  if (percent === null) return null;
  const Icon = charging ? BatteryCharging : percent <= 20 ? BatteryLow : Battery;
  return (
    <span
      className={cn("inline-flex items-center gap-1", percent <= 20 && !charging && "text-red-600")}
    >
      <Icon className="size-4" aria-hidden="true" />
      {percent}%{charging ? " charging" : ""}
    </span>
  );
}

function TerminalRow({
  device,
  canManage,
  now,
}: {
  device: PaymentDevice;
  canManage: boolean;
  now: number;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const status = displayStatus(device);
  const look = STATUS[status];

  const toggle = useMutation({
    mutationFn: () => devicesApi.update(device.id, { isActive: !device.isActive }),
    onSuccess: (d) => {
      toast.success(d.isActive ? `${d.name} turned on` : `${d.name} turned off`);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => devicesApi.remove(device.id),
    onSuccess: () => {
      toast.success(`${device.name} disconnected`);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const details = [
    device.model,
    device.osVersion && `Android ${device.osVersion}`,
    device.appVersion && `app ${device.appVersion}`,
  ].filter(Boolean);

  return (
    <li>
      <Card className={cn("py-4", !device.isActive && "opacity-70")}>
        <CardContent className="grid gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <div className="relative rounded-lg bg-muted p-2">
                <Smartphone className="size-5" aria-hidden="true" />
                <span
                  className={cn(
                    "absolute -top-0.5 -right-0.5 size-3 rounded-full ring-2 ring-card",
                    look.dot,
                  )}
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0">
                <p className="truncate font-medium">{device.name}</p>
                <p className={cn("text-sm font-medium", look.text)} data-testid="terminal-status">
                  {look.label}
                  {status === "busy" && device.currentPayment && (
                    <>: {formatMoney(device.currentPayment.amount)}</>
                  )}
                  {(status === "offline" || status === "off") && device.lastSeenAt && (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · last seen {timeAgo(device.lastSeenAt, now)}
                    </span>
                  )}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {device.branch?.name ?? "Any branch"}
                  {details.length > 0 && ` · ${details.join(" · ")}`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 text-sm">
              {device.connection === "online" && (
                <BatteryInfo percent={device.batteryPercent} charging={device.charging} />
              )}
              {canManage && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`Actions for ${device.name}`}>
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setEditing(true)}>
                      <Pencil />
                      Rename or change branch
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => toggle.mutate()} disabled={toggle.isPending}>
                      <Power />
                      {device.isActive ? "Turn off (stop payments)" : "Turn on"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(true)}>
                      <Trash2 />
                      Disconnect
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>

          {device.connection === "online" && device.isActive && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Nfc className="size-4" aria-hidden="true" />
                {device.readerReady
                  ? `Reader ready${device.readerName ? ` (${device.readerName})` : ""}`
                  : "Reader not ready"}
              </span>
              {device.lastUser && (
                <span className="inline-flex items-center gap-1">
                  <UserRound className="size-4" aria-hidden="true" />
                  {device.lastUser.name}
                </span>
              )}
              <span>Last report {timeAgo(device.lastSeenAt, now)}</span>
            </div>
          )}

          {device.isActive && device.connection === "online" && device.problems.length > 0 && (
            <ul className="grid gap-1 text-sm text-amber-700 dark:text-amber-400">
              {device.problems.map((p) => (
                <li key={p} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  {p}
                </li>
              ))}
            </ul>
          )}

          {status === "offline" && (
            <p className="text-sm text-muted-foreground">
              Check that the phone is on, the SmartPOS Tap app is open and it has internet.
            </p>
          )}
          {status === "never" && (
            <p className="text-sm text-muted-foreground">
              Paired, but the app has not reported yet. Open the SmartPOS Tap app on the phone.
            </p>
          )}
        </CardContent>
      </Card>

      {canManage && editing && <EditDialog device={device} open onOpenChange={setEditing} />}
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {device.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The phone stops taking payments at once. To use it again, connect it with a new code.
              A payment it is taking right now can still finish. To pause a phone instead, turn it
              off.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => remove.mutate()}>
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

function BranchSelect({
  value,
  onChange,
  id,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  id: string;
}) {
  const { branches } = useActiveBranch();
  return (
    <Select
      value={value ?? ANY_BRANCH}
      onValueChange={(v) => onChange(v === ANY_BRANCH ? null : v)}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY_BRANCH}>Any branch its user works in</SelectItem>
        {branches.map((b) => (
          <SelectItem key={b.id} value={b.id}>
            {b.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function EditDialog({
  device,
  open,
  onOpenChange,
}: {
  device: PaymentDevice;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(device.name);
  const [branchId, setBranchId] = useState<string | null>(device.branch?.id ?? null);

  const save = useMutation({
    mutationFn: () => devicesApi.update(device.id, { name: name.trim(), branchId }),
    onSuccess: () => {
      toast.success("Terminal updated");
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) save.mutate();
          }}
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>Edit terminal</DialogTitle>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`name-${device.id}`}>Name</FieldLabel>
              <Input
                id={`name-${device.id}`}
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`branch-${device.id}`}>Branch</FieldLabel>
              <BranchSelect id={`branch-${device.id}`} value={branchId} onChange={setBranchId} />
              <FieldDescription>
                It only takes payments for this branch&apos;s tills.
              </FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || save.isPending}>
              {save.isPending && <Spinner />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const noSubscribe = () => () => undefined;

/** The API address as the browser sees it (null while pre-rendering). */
function useServerAddress() {
  const origin = useSyncExternalStore(
    noSubscribe,
    () => window.location.origin,
    () => null,
  );
  return origin ? serverAddressForPhones(API_BASE, origin) : null;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label={label}
      onClick={() =>
        void navigator.clipboard
          ?.writeText(value)
          .then(() => toast.success("Copied"))
          .catch(() => toast.error("Could not copy"))
      }
    >
      <Copy />
    </Button>
  );
}

/** Connect: choose a name and branch, get a code, watch the phone use it. */
function ConnectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { branchId: activeBranch } = useActiveBranch();
  const [name, setName] = useState("");
  // Mounted only while open, so every opening starts fresh.
  const [branchId, setBranchId] = useState<string | null>(activeBranch ?? null);
  const [code, setCode] = useState<PairingCode | null>(null);
  const server = useServerAddress();
  const now = useNow();

  const create = useMutation({
    mutationFn: () => devicesApi.createPairingCode({ name: name.trim() || undefined, branchId }),
    onSuccess: setCode,
    onError: (e) => toast.error(errorMessage(e)),
  });

  const pairing = useQuery({
    queryKey: ["devices", "pairing", code?.id],
    queryFn: () => devicesApi.pairingStatus(code!.id),
    enabled: open && !!code,
    refetchInterval: (q) => (q.state.data?.status === "waiting" || !q.state.data ? 2000 : false),
  });
  const paired = pairing.data?.status === "paired" ? pairing.data.device : null;

  useEffect(() => {
    if (paired) void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  }, [paired, queryClient]);

  const secondsLeft = code
    ? Math.max(0, Math.round((new Date(code.expiresAt).getTime() - now) / 1000))
    : 0;
  const expired = !!code && !paired && (secondsLeft === 0 || pairing.data?.status === "expired");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Connect a terminal</DialogTitle>
          <DialogDescription>
            {code
              ? "Type this code into the SmartPOS Tap app on the phone."
              : "Give the phone a name, choose its branch, then get a one-time code."}
          </DialogDescription>
        </DialogHeader>

        {!code ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="terminal-name">Name</FieldLabel>
                <Input
                  id="terminal-name"
                  placeholder="e.g. Till 2 phone"
                  value={name}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                />
                <FieldDescription>
                  Optional: the phone&apos;s model is used otherwise.
                </FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="terminal-branch">Branch</FieldLabel>
                <BranchSelect id="terminal-branch" value={branchId} onChange={setBranchId} />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="submit" disabled={create.isPending}>
                {create.isPending && <Spinner />}
                Get a code
              </Button>
            </DialogFooter>
          </form>
        ) : paired ? (
          <div className="grid justify-items-center gap-3 py-4 text-center">
            <CheckCircle2 className="size-12 text-emerald-600" aria-hidden="true" />
            <p className="text-lg font-semibold">{paired.name} is connected</p>
            <p className="text-sm text-muted-foreground">
              {[paired.model, paired.branch?.name ?? "Any branch"].filter(Boolean).join(" · ")}. It
              now shows in the list with its live status.
            </p>
            <DialogFooter className="w-full">
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="grid gap-4">
            <div className="grid justify-items-center gap-1 rounded-xl bg-muted p-5">
              <p
                className={cn(
                  "font-mono text-4xl font-bold tracking-[0.2em] select-all",
                  expired && "text-muted-foreground line-through",
                )}
                data-testid="pairing-code"
              >
                {code.code}
              </p>
              <p
                className="flex items-center gap-2 text-sm text-muted-foreground"
                aria-live="polite"
              >
                {expired ? (
                  "This code has expired."
                ) : (
                  <>
                    <Spinner className="size-3.5" />
                    Waiting for the phone… code valid for {Math.floor(secondsLeft / 60)}:
                    {String(secondsLeft % 60).padStart(2, "0")}
                  </>
                )}
              </p>
            </div>

            {server && (
              <Field>
                <FieldLabel htmlFor="server-address">Server address (for the app)</FieldLabel>
                <div className="flex gap-2">
                  <Input id="server-address" readOnly value={server.url} className="font-mono" />
                  <CopyButton value={server.url} label="Copy server address" />
                </div>
                {server.isLocalhost && (
                  <FieldDescription>
                    The phone cannot reach <code>localhost</code>. Use this computer&apos;s Wi-Fi
                    address instead, e.g. <code>http://192.168.1.20:3000/api/v1</code> (or{" "}
                    <code>http://10.0.2.2:4000/api/v1</code> on the Android emulator).
                  </FieldDescription>
                )}
              </Field>
            )}

            <ol className="grid list-decimal gap-1 pl-5 text-sm text-muted-foreground">
              <li>Open the SmartPOS Tap app on the phone.</li>
              <li>Enter the server address above and sign in with a cashier account.</li>
              <li>
                On <span className="font-medium text-foreground">Connect this phone</span>, type the
                code and press <span className="font-medium text-foreground">Connect</span>.
              </li>
            </ol>

            <DialogFooter>
              {expired ? (
                <Button onClick={() => create.mutate()} disabled={create.isPending}>
                  {create.isPending && <Spinner />}
                  Make a new code
                </Button>
              ) : (
                <Button variant="outline" onClick={() => onOpenChange(false)}>
                  Close
                </Button>
              )}
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function HowToConnect() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">How to connect a phone</CardTitle>
        <CardDescription>About two minutes per phone.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="grid list-decimal gap-2 pl-5 text-sm">
          <li>
            <span className="font-medium">Get a phone that can take cards:</span> Android 12 or
            later with NFC, not rooted, with a screen lock. For testing, any Android phone or the
            emulator works with the simulated reader.
          </li>
          <li>
            <span className="font-medium">Install the SmartPOS Tap app</span> (the APK from{" "}
            <code>android-pos-companion</code>, built by your IT person).
          </li>
          <li>
            <span className="font-medium">Press Connect a terminal</span> above. Choose its name and
            branch, then press <span className="font-medium">Get a code</span>.
          </li>
          <li>
            <span className="font-medium">On the phone:</span> enter the server address and sign in
            as a cashier. Type the code and press <span className="font-medium">Connect</span>. The
            code works once, for 10 minutes.
          </li>
          <li>
            <span className="font-medium">Done:</span> it shows here as{" "}
            <span className="font-medium text-emerald-700 dark:text-emerald-400">
              Online · ready
            </span>
            . At the till choose <span className="font-medium">Card → Phone tap</span>, and the
            phone picks the payment up.
          </li>
        </ol>
        <p className="mt-3 text-sm text-muted-foreground">
          Lost a phone? Turn it off or disconnect it here: it stops taking payments at once.
        </p>
      </CardContent>
    </Card>
  );
}
