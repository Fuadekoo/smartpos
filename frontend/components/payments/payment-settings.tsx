"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  FlaskConical,
  Info,
  KeyRound,
  PlugZap,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { useState } from "react";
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ApiError, errorMessage } from "@/lib/api/client";
import {
  type ConnectionTest,
  type CredentialInput,
  type CredentialView,
  type GatewayEnvironment,
  type GatewayProvider,
  type PaymentSettings,
  paymentSettingsApi,
  type SettingsIssue,
  type TapMode,
} from "@/lib/api/payment-settings";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const QUERY_KEY = ["payment-settings"];
const ENV_LABEL: Record<GatewayEnvironment, string> = {
  sandbox: "Test keys",
  production: "Production keys",
};

type SecretName = "secretKey" | "webhookSecret" | "tapSecretKey";
type PlainName = "merchantId" | "keyId" | "tapMerchantId";

/** What the form holds for one environment. Secrets start empty (never sent to the browser). */
interface KeyForm {
  merchantId: string;
  keyId: string;
  tapMerchantId: string;
  secretKey: string;
  webhookSecret: string;
  tapSecretKey: string;
  /** Saved secrets the user chose to remove. */
  remove: Record<SecretName, boolean>;
}

function keyForm(view: CredentialView): KeyForm {
  return {
    merchantId: view.merchantId ?? "",
    keyId: view.keyId ?? "",
    tapMerchantId: view.tapMerchantId ?? "",
    secretKey: "",
    webhookSecret: "",
    tapSecretKey: "",
    remove: { secretKey: false, webhookSecret: false, tapSecretKey: false },
  };
}

/** Only what changed: unchanged plain fields and untouched secrets are left out. */
function changes(form: KeyForm, view: CredentialView): CredentialInput | undefined {
  const out: CredentialInput = {};
  for (const name of ["merchantId", "keyId", "tapMerchantId"] as PlainName[]) {
    const value = form[name].trim();
    if (value !== (view[name] ?? "")) out[name] = value;
  }
  for (const name of ["secretKey", "webhookSecret", "tapSecretKey"] as SecretName[]) {
    const value = form[name].replace(/\s+/g, "");
    if (value) out[name] = value;
    else if (form.remove[name]) out[name] = "";
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Settings → Payments: who charges cards, with which keys, test or production. */
export function PaymentSettingsPanel() {
  const settings = useQuery({ queryKey: QUERY_KEY, queryFn: paymentSettingsApi.get });
  // Bumped after each save: the form starts again from what was saved.
  const [formKey, setFormKey] = useState(0);

  if (settings.isError) {
    return <QueryError error={settings.error} onRetry={() => void settings.refetch()} />;
  }
  if (settings.isPending) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-32" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  return (
    <PaymentSettingsForm
      key={formKey}
      saved={settings.data}
      onSaved={() => setFormKey((k) => k + 1)}
    />
  );
}

function StatusCard({ saved }: { saved: PaymentSettings }) {
  const live = saved.environment === "production";
  const on = saved.provider !== "disabled" || saved.tapMode !== "disabled";
  return (
    <Card
      className={cn(
        "border-2",
        live ? "border-emerald-600/50" : "border-amber-400/70",
        !on && "border-border",
      )}
    >
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <CreditCard className="size-5" aria-hidden="true" />
          Card payments
          {!on ? (
            <Badge variant="secondary">Off</Badge>
          ) : live ? (
            <Badge className="bg-emerald-600 text-white" data-testid="mode-badge">
              PRODUCTION · real money
            </Badge>
          ) : (
            <Badge className="bg-amber-400 text-amber-950" data-testid="mode-badge">
              TEST MODE · no real money
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          {saved.source === "database"
            ? "These settings are saved here and used by the server right away."
            : "The server is still using the payment values from its .env file. Save this page once to manage them here instead."}
        </CardDescription>
      </CardHeader>
      {(saved.problem || (saved.source === "database" && saved.envHasKeys)) && (
        <CardContent className="grid gap-3">
          {saved.problem && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>Card payments are off: the saved settings cannot be used</AlertTitle>
              <AlertDescription>{saved.problem}</AlertDescription>
            </Alert>
          )}
          {saved.source === "database" && saved.envHasKeys && (
            <Alert>
              <Info />
              <AlertTitle>The .env file still has payment keys</AlertTitle>
              <AlertDescription>
                They are no longer used. For safety, delete the VA_SECRET_KEY, VA_WEBHOOK_SECRET and
                VA_TAP_SECRET_KEY lines from the backend .env file.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      )}
    </Card>
  );
}

function PaymentSettingsForm({ saved, onSaved }: { saved: PaymentSettings; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [provider, setProvider] = useState<GatewayProvider>(saved.provider);
  const [environment, setEnvironment] = useState<GatewayEnvironment>(saved.environment);
  const [tapMode, setTapMode] = useState<TapMode>(saved.tapMode);
  const [currency, setCurrency] = useState(saved.currency ?? "");
  const [keys, setKeys] = useState<Record<GatewayEnvironment, KeyForm>>({
    sandbox: keyForm(saved.credentials.sandbox),
    production: keyForm(saved.credentials.production),
  });
  const [keysTab, setKeysTab] = useState<GatewayEnvironment>(saved.environment);
  const [issues, setIssues] = useState<SettingsIssue[]>([]);
  const [confirming, setConfirming] = useState(false);

  const goingLive = environment === "production" && saved.environment !== "production";

  const save = useMutation({
    mutationFn: (confirmProduction: boolean) =>
      paymentSettingsApi.update({
        provider,
        environment,
        tapMode,
        currency: currency.trim() ? currency.trim().toUpperCase() : null,
        credentials: {
          sandbox: changes(keys.sandbox, saved.credentials.sandbox),
          production: changes(keys.production, saved.credentials.production),
        },
        ...(confirmProduction ? { confirmProduction: true } : {}),
      }),
    onSuccess: (data) => {
      setIssues([]);
      queryClient.setQueryData(QUERY_KEY, data);
      void queryClient.invalidateQueries({ queryKey: ["card-payments", "config"] });
      toast.success(
        data.environment === "production"
          ? "Saved. Production is on: real cards are charged."
          : "Saved. Test mode is on: no real money moves.",
      );
      onSaved();
    },
    onError: (error) => {
      const found =
        error instanceof ApiError &&
        (error.details as { issues?: SettingsIssue[] } | undefined)?.issues;
      if (found && found.length > 0) {
        setIssues(found);
        // Show the keys the problems are about.
        if (
          found.some((i) =>
            [
              "merchantId",
              "keyId",
              "secretKey",
              "webhookSecret",
              "tapMerchantId",
              "tapSecretKey",
            ].includes(i.field),
          )
        ) {
          setKeysTab(environment);
        }
        toast.error("Check the highlighted settings");
      } else {
        setIssues([]);
        toast.error(errorMessage(error));
      }
    },
  });

  const issueFor = (field: string) => issues.find((i) => i.field === field)?.message;
  const keyIssue = (env: GatewayEnvironment, field: string) =>
    env === environment ? issueFor(field) : undefined;
  const update = (env: GatewayEnvironment, patch: Partial<KeyForm>) =>
    setKeys((k) => ({ ...k, [env]: { ...k[env], ...patch } }));

  const submit = () => {
    if (goingLive) setConfirming(true);
    else save.mutate(false);
  };

  return (
    <div className="grid gap-4">
      <StatusCard saved={saved} />

      {!saved.canStoreSecrets && (
        <Alert variant="destructive">
          <ShieldAlert />
          <AlertTitle>The server cannot store secret keys yet</AlertTitle>
          <AlertDescription>
            Add SETTINGS_ENCRYPTION_KEY to the backend .env file (32 random bytes, base64) and
            restart the server. It encrypts the keys saved here.
          </AlertDescription>
        </Alert>
      )}
      {saved.paymentsInProgress > 0 && (
        <Alert>
          <Info />
          <AlertDescription>
            {saved.paymentsInProgress} card payment
            {saved.paymentsInProgress === 1 ? " is" : "s are"} in progress. Gateway changes can be
            saved once they finish.
          </AlertDescription>
        </Alert>
      )}

      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Card>
          <CardHeader>
            <CardTitle>Mode</CardTitle>
            <CardDescription>
              Test mode uses the Visa Acceptance sandbox: test cards only, no real money. Switch to
              production when you are ready to take real payments.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div role="radiogroup" aria-label="Mode" className="grid gap-3 sm:grid-cols-2">
              <ModeOption
                selected={environment === "sandbox"}
                onSelect={() => setEnvironment("sandbox")}
                icon={<FlaskConical className="size-5" aria-hidden="true" />}
                title="Test mode"
                text="Sandbox keys. Use test cards; nothing is really charged."
                tone="amber"
              />
              <ModeOption
                selected={environment === "production"}
                onSelect={() => setEnvironment("production")}
                icon={<CreditCard className="size-5" aria-hidden="true" />}
                title="Production"
                text="Live keys. Real cards are charged."
                tone="emerald"
              />
            </div>

            <FieldGroup className="grid gap-4 sm:grid-cols-3">
              <Field data-invalid={!!issueFor("provider") || undefined}>
                <FieldLabel htmlFor="pay-provider">Card form on the till</FieldLabel>
                <Select value={provider} onValueChange={(v) => setProvider(v as GatewayProvider)}>
                  <SelectTrigger id="pay-provider" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="disabled">Off (record card payments by hand)</SelectItem>
                    <SelectItem value="visa-acceptance">Visa Acceptance</SelectItem>
                    <SelectItem value="mock">Simulator (test mode only)</SelectItem>
                  </SelectContent>
                </Select>
                {issueFor("provider") && <FieldError>{issueFor("provider")}</FieldError>}
              </Field>
              <Field data-invalid={!!issueFor("tapMode") || undefined}>
                <FieldLabel htmlFor="pay-tap">Phone tap (Android app)</FieldLabel>
                <Select value={tapMode} onValueChange={(v) => setTapMode(v as TapMode)}>
                  <SelectTrigger id="pay-tap" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="disabled">Off</SelectItem>
                    <SelectItem value="sdk">Visa Tap to Pay</SelectItem>
                    <SelectItem value="mock">Simulated taps (test mode only)</SelectItem>
                  </SelectContent>
                </Select>
                {issueFor("tapMode") && <FieldError>{issueFor("tapMode")}</FieldError>}
              </Field>
              <Field>
                <FieldLabel htmlFor="pay-currency">Currency</FieldLabel>
                <Input
                  id="pay-currency"
                  value={currency}
                  maxLength={3}
                  placeholder="Store currency"
                  className="uppercase"
                  onChange={(e) => setCurrency(e.target.value.replace(/[^a-z]/gi, ""))}
                />
                <FieldDescription>
                  3 letters, e.g. USD. Empty = the store&apos;s currency.
                </FieldDescription>
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-5" aria-hidden="true" />
              Visa Acceptance keys
            </CardTitle>
            <CardDescription>
              From the Business Center: Payment Configuration → Key Management → REST API, Shared
              Secret. Test and production have different keys. Secret keys are encrypted on the
              server and never shown again.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs value={keysTab} onValueChange={(v) => setKeysTab(v as GatewayEnvironment)}>
              <TabsList>
                {(["sandbox", "production"] as const).map((env) => (
                  <TabsTrigger key={env} value={env}>
                    {ENV_LABEL[env]}
                    {env === environment && (
                      <Badge variant="outline" className="ml-1">
                        in use
                      </Badge>
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>
              {(["sandbox", "production"] as const).map((env) => (
                <TabsContent key={env} value={env} className="pt-4">
                  <KeyFields
                    env={env}
                    form={keys[env]}
                    view={saved.credentials[env]}
                    onChange={(patch) => update(env, patch)}
                    issue={(field) => keyIssue(env, field)}
                    disabled={!saved.canStoreSecrets}
                  />
                </TabsContent>
              ))}
            </Tabs>
          </CardContent>
        </Card>

        {issues.length > 0 && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-4">
                {issues.map((i) => (
                  <li key={`${i.field}-${i.message}`}>{i.message}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        <div className="flex justify-end">
          <Button type="submit" size="lg" disabled={save.isPending}>
            {save.isPending && <Spinner />}
            Save payment settings
          </Button>
        </div>
      </form>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Switch to production?</AlertDialogTitle>
            <AlertDialogDescription>
              Real cards will be charged with your live keys. Test cards stop working. Test payments
              made so far stay as they are; refund those in the sandbox Business Center if needed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay in test mode</AlertDialogCancel>
            <AlertDialogAction onClick={() => save.mutate(true)}>
              Yes, take real payments
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ModeOption({
  selected,
  onSelect,
  icon,
  title,
  text,
  tone,
}: {
  selected: boolean;
  onSelect: () => void;
  icon: React.ReactNode;
  title: string;
  text: string;
  tone: "amber" | "emerald";
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex items-start gap-3 rounded-xl border-2 p-4 text-left transition-colors",
        selected
          ? tone === "amber"
            ? "border-amber-400 bg-amber-50 dark:bg-amber-950/30"
            : "border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30"
          : "border-border hover:bg-muted/50",
      )}
    >
      <span
        className={cn(
          "rounded-lg p-2",
          tone === "amber"
            ? "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300"
            : "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300",
        )}
      >
        {icon}
      </span>
      <span className="grid gap-0.5">
        <span className="font-semibold">{title}</span>
        <span className="text-sm text-muted-foreground">{text}</span>
      </span>
    </button>
  );
}

function KeyFields({
  env,
  form,
  view,
  onChange,
  issue,
  disabled,
}: {
  env: GatewayEnvironment;
  form: KeyForm;
  view: CredentialView;
  onChange: (patch: Partial<KeyForm>) => void;
  issue: (field: string) => string | undefined;
  disabled: boolean;
}) {
  const id = (name: string) => `${env}-${name}`;
  const secret = (name: SecretName, label: string, help: string) => (
    <SecretField
      id={id(name)}
      label={label}
      help={help}
      saved={view[`${name}Set` as const]}
      value={form[name]}
      removed={form.remove[name]}
      onChange={(value) => onChange({ [name]: value })}
      onRemove={(removed) => onChange({ remove: { ...form.remove, [name]: removed } })}
      error={issue(name)}
      disabled={disabled}
    />
  );

  return (
    <div className="grid gap-6">
      <FieldGroup className="grid gap-4 sm:grid-cols-2">
        <Field data-invalid={!!issue("merchantId") || undefined}>
          <FieldLabel htmlFor={id("merchantId")}>Merchant ID</FieldLabel>
          <Input
            id={id("merchantId")}
            value={form.merchantId}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onChange({ merchantId: e.target.value })}
          />
          {issue("merchantId") && <FieldError>{issue("merchantId")}</FieldError>}
        </Field>
        <Field data-invalid={!!issue("keyId") || undefined}>
          <FieldLabel htmlFor={id("keyId")}>Key ID</FieldLabel>
          <Input
            id={id("keyId")}
            value={form.keyId}
            autoComplete="off"
            spellCheck={false}
            placeholder="e.g. 1a2b3c4d-…"
            onChange={(e) => onChange({ keyId: e.target.value })}
          />
          {issue("keyId") && <FieldError>{issue("keyId")}</FieldError>}
        </Field>
        {secret("secretKey", "Secret key", "The REST shared secret (base64).")}
        {secret(
          "webhookSecret",
          "Webhook secret",
          env === "production"
            ? "Required in production: verifies payment notifications from Visa."
            : "Optional in test mode.",
        )}
      </FieldGroup>

      <div className="grid gap-3">
        <p className="text-sm font-medium">Phone tap (Android app)</p>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={!!issue("tapMerchantId") || undefined}>
            <FieldLabel htmlFor={id("tapMerchantId")}>Merchant ID for phones</FieldLabel>
            <Input
              id={id("tapMerchantId")}
              value={form.tapMerchantId}
              autoComplete="off"
              spellCheck={false}
              placeholder="Same as above"
              onChange={(e) => onChange({ tapMerchantId: e.target.value })}
            />
            {issue("tapMerchantId") && <FieldError>{issue("tapMerchantId")}</FieldError>}
          </Field>
          {secret(
            "tapSecretKey",
            "Acceptance Devices secret key",
            "Business Center → Payment Configuration → Key Management. Sent only to connected terminals.",
          )}
        </FieldGroup>
      </div>

      <ConnectionTester env={env} form={form} view={view} />
    </div>
  );
}

function SecretField({
  id,
  label,
  help,
  saved,
  value,
  removed,
  onChange,
  onRemove,
  error,
  disabled,
}: {
  id: string;
  label: string;
  help: string;
  saved: boolean;
  value: string;
  removed: boolean;
  onChange: (value: string) => void;
  onRemove: (removed: boolean) => void;
  error?: string;
  disabled: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel htmlFor={id} className="flex items-center gap-2">
        {label}
        {saved && !removed && !value && (
          <Badge variant="secondary" className="gap-1">
            <CheckCircle2 aria-hidden="true" />
            Saved
          </Badge>
        )}
        {removed && <Badge variant="destructive">Will be removed</Badge>}
      </FieldLabel>
      <div className="flex gap-2">
        <Input
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          disabled={disabled || removed}
          autoComplete="new-password"
          spellCheck={false}
          placeholder={saved ? "•••••••• saved (type to replace)" : "Paste it here"}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={visible ? `Hide ${label}` : `Show ${label}`}
          onClick={() => setVisible((v) => !v)}
          disabled={!value}
        >
          {visible ? <EyeOff /> : <Eye />}
        </Button>
      </div>
      <FieldDescription>
        {help}
        {saved && (
          <>
            {" "}
            <button
              type="button"
              className="text-destructive underline-offset-2 hover:underline"
              onClick={() => {
                onChange("");
                onRemove(!removed);
              }}
            >
              {removed ? "Keep the saved one" : "Remove the saved one"}
            </button>
          </>
        )}
      </FieldDescription>
      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}

function ConnectionTester({
  env,
  form,
  view,
}: {
  env: GatewayEnvironment;
  form: KeyForm;
  view: CredentialView;
}) {
  const [result, setResult] = useState<ConnectionTest | null>(null);
  const test = useMutation({
    mutationFn: () => paymentSettingsApi.test(env, changes(form, view)),
    onSuccess: setResult,
    onError: (e) =>
      setResult({ ok: false, message: errorMessage(e), testedAt: new Date().toISOString() }),
  });
  const shown =
    result ??
    (view.lastTestAt && view.lastTestOk !== null
      ? { ok: view.lastTestOk, message: view.lastTestMessage ?? "", testedAt: view.lastTestAt }
      : null);

  return (
    <div className="grid gap-2 rounded-lg bg-muted/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Server: <code>{view.host}</code>
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => test.mutate()}
          disabled={test.isPending}
        >
          {test.isPending ? <Spinner /> : <PlugZap aria-hidden="true" />}
          Test connection
        </Button>
      </div>
      {shown && (
        <p
          className={cn(
            "flex items-start gap-1.5 text-sm",
            shown.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive",
          )}
          role="status"
        >
          {shown.ok ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          ) : (
            <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          )}
          <span>
            {shown.message}{" "}
            <span className="text-muted-foreground">({formatDateTime(shown.testedAt)})</span>
          </span>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Checks the merchant ID, key ID and secret key (typed or saved) with Visa. No money moves.
      </p>
    </div>
  );
}
