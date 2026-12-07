"use client";

import { format, formatDistanceToNow } from "date-fns";
import { KeyRound, Languages, Monitor, MonitorSmartphone, Moon, Sun } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useMemo } from "react";
import { initials } from "@/components/layout/user-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useT } from "@/hooks/use-t";
import { logout } from "@/lib/auth/session";
import { LOCALES, type Locale } from "@/lib/i18n";
import { useAuthStore } from "@/stores/auth-store";
import { useLocaleStore } from "@/stores/locale-store";

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-3 sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm sm:col-span-2">{value}</dd>
    </div>
  );
}

/** Groups "module:action" permission keys by module for a readable summary. */
function groupPermissions(permissions: string[]) {
  const groups = new Map<string, string[]>();
  for (const key of permissions) {
    const [module = key, action = ""] = key.split(":");
    const list = groups.get(module) ?? [];
    list.push(action.replaceAll("_", " "));
    groups.set(module, list);
  }
  return [...groups.entries()].map(([module, actions]) => ({
    module: module.replaceAll("_", " "),
    actions,
  }));
}

/** Who you are: identity, branches, last sign-in and what your role allows. */
export function ProfileSection() {
  const user = useAuthStore((s) => s.user);
  const grouped = useMemo(() => groupPermissions(user?.permissions ?? []), [user?.permissions]);
  if (!user) return null;

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader className="flex flex-row items-center gap-4">
          <Avatar className="size-14 rounded-xl">
            <AvatarFallback className="rounded-xl bg-primary/10 text-lg text-primary">
              {initials(user.firstName, user.lastName)}
            </AvatarFallback>
          </Avatar>
          <div className="space-y-1">
            <CardTitle className="text-lg">{user.fullName}</CardTitle>
            <CardDescription>
              <Badge variant="secondary">{user.role.displayName}</Badge>
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="space-y-4">
            <Detail label="Email" value={user.email} />
            <Detail label="Username" value={user.username ?? "—"} />
            <Detail label="Phone" value={user.phone ?? "—"} />
            <Detail
              label="Branches"
              value={
                user.hasAllBranchAccess ? (
                  "All branches"
                ) : user.branches.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {user.branches.map((b) => (
                      <Badge key={b.id} variant="outline">
                        {b.name}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  "None assigned"
                )
              }
            />
            <Detail
              label="Last sign-in"
              value={
                user.lastLoginAt ? (
                  <time
                    dateTime={user.lastLoginAt}
                    title={format(new Date(user.lastLoginAt), "PPpp")}
                  >
                    {formatDistanceToNow(new Date(user.lastLoginAt), { addSuffix: true })}
                  </time>
                ) : (
                  "—"
                )
              }
            />
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>What you can do</CardTitle>
          <CardDescription>
            Permissions granted by your role ({user.permissions.length}). An administrator can
            change them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {grouped.map(({ module, actions }) => (
              <div key={module} className="space-y-1.5">
                <p className="text-sm font-medium capitalize">{module}</p>
                <div className="flex flex-wrap gap-1">
                  {actions.map((a) => (
                    <Badge key={a} variant="outline" className="font-normal capitalize">
                      {a}
                    </Badge>
                  ))}
                </div>
                <Separator className="mt-3 sm:hidden" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** Personal preferences kept in this browser: language and light/dark mode. */
export function PreferencesSection() {
  const t = useT();
  const locale = useLocaleStore((s) => s.locale);
  const setLocale = useLocaleStore((s) => s.setLocale);
  const { theme, setTheme } = useTheme();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Preferences</CardTitle>
        <CardDescription>
          How the app looks for you on this device. Store colours are set by an administrator in
          Settings → Appearance.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel htmlFor="pref-language">
                <Languages className="size-4 text-muted-foreground" aria-hidden="true" />
                {t("language.label")}
              </FieldLabel>
              <FieldDescription>Menus, the dashboard, sales and stock screens.</FieldDescription>
            </FieldContent>
            <Select value={locale} onValueChange={(v) => setLocale(v as Locale)}>
              <SelectTrigger id="pref-language" className="w-full sm:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LOCALES.map((l) => (
                  <SelectItem key={l.code} value={l.code} lang={l.code}>
                    {l.native}
                    {l.native !== l.name && (
                      <span className="text-muted-foreground"> · {l.name}</span>
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Separator />
          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel id="pref-theme-label">{t("theme.change")}</FieldLabel>
              <FieldDescription>
                System follows your device&apos;s light or dark setting.
              </FieldDescription>
            </FieldContent>
            <ToggleGroup
              type="single"
              variant="outline"
              value={theme ?? "system"}
              onValueChange={(v) => v && setTheme(v)}
              aria-labelledby="pref-theme-label"
            >
              <ToggleGroupItem value="light">
                <Sun /> {t("theme.light")}
              </ToggleGroupItem>
              <ToggleGroupItem value="dark">
                <Moon /> {t("theme.dark")}
              </ToggleGroupItem>
              <ToggleGroupItem value="system">
                <Monitor /> {t("theme.system")}
              </ToggleGroupItem>
            </ToggleGroup>
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

/** Password and sessions. */
export function SecuritySection() {
  const router = useRouter();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Security</CardTitle>
        <CardDescription>Keep your account safe.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel>Password</FieldLabel>
              <FieldDescription>
                Change it regularly, and right away if you think someone else knows it.
              </FieldDescription>
            </FieldContent>
            <Button asChild variant="outline">
              <Link href="/change-password">
                <KeyRound /> Change password
              </Link>
            </Button>
          </Field>
          <Separator />
          <Field orientation="responsive">
            <FieldContent>
              <FieldLabel>Signed-in devices</FieldLabel>
              <FieldDescription>
                Sign out every device signed in to your account, including this one.
              </FieldDescription>
            </FieldContent>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline">
                  <MonitorSmartphone /> Sign out on all devices
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Sign out everywhere?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Every device signed in to your account, including this one, will be signed out.
                    Use this if you think someone else knows your password.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={async () => {
                      await logout(true);
                      router.replace("/login");
                    }}
                  >
                    Sign out everywhere
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
