"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Banknote,
  CloudOff,
  ListRestart,
  PauseCircle,
  Percent,
  Store,
  Trash2,
  UserRound,
  WalletCards,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { FormAlert } from "@/components/forms/form-alert";
import { OpenShiftDialog } from "@/components/pos/open-shift-dialog";
import { ReceiptDialog } from "@/components/pos/receipt-dialog";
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
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useActiveBranch } from "@/hooks/use-active-branch";
import { useT } from "@/hooks/use-t";
import { ApiError, errorMessage, newIdempotencyKey } from "@/lib/api/client";
import {
  posApi,
  type ProductSummary,
  type Receipt,
  type SaleSummary,
  type Tender,
} from "@/lib/api/pos";
import { buildOfflineSale } from "@/lib/offline/offline-sale";
import { useOfflineStore } from "@/stores/offline-store";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { type CartLine, cartOps, type CartPackaging } from "@/stores/pos-store";
import { CartLines } from "./cart-lines";
import { CustomerPicker } from "./customer-picker";
import { describeDiscount, DiscountEditor } from "./discount-editor";
import { HeldSalesSheet } from "./held-sales-sheet";
import { Rich, timeAgo } from "./i18n-helpers";
import { useCardConfig } from "@/components/payments/use-card-config";
import { salesApi } from "@/lib/api/sales";
import { type CardGateway, PaymentDialog } from "./payment-dialog";
import { ProductSearch, type ProductSearchHandle } from "./product-search";
import { toSaleContext, usePosCart } from "./use-pos-cart";

export function PosView() {
  const t = useT();
  const { branchId, branches, setBranch } = useActiveBranch();

  if (!branchId) {
    return (
      <Empty className="min-h-[60vh]">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Store />
          </EmptyMedia>
          <EmptyTitle>{t("pos.chooseBranch")}</EmptyTitle>
          <EmptyDescription>{t("pos.chooseBranchHint")}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row flex-wrap justify-center">
          {branches.map((b) => (
            <Button key={b.id} variant="outline" onClick={() => setBranch(b.id)}>
              {b.name}
            </Button>
          ))}
        </EmptyContent>
      </Empty>
    );
  }
  return <Register branchId={branchId} />;
}

function Register({ branchId }: { branchId: string }) {
  const t = useT();
  const queryClient = useQueryClient();
  const permissions = useAuthStore((s) => s.permissions);
  const canDiscount = permissions.has("pos:discount");
  const canOpenShift =
    permissions.has("cash_shifts:operate") || permissions.has("cash_shifts:manage");
  const searchRef = useRef<ProductSearchHandle>(null);

  const pos = usePosCart(branchId);
  const { cart, update, quote, offline } = pos;
  const user = useAuthStore((s) => s.user);

  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<{
    id: string;
    change: string;
    /** Offline sale: the receipt printed from this device. */
    receipt?: Receipt;
  } | null>(null);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [holdLabel, setHoldLabel] = useState("");
  const [clearOpen, setClearOpen] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [resumingId, setResumingId] = useState<string | null>(null);

  const shift = useQuery({
    queryKey: ["cash-shifts", "current"],
    queryFn: posApi.currentShift,
    staleTime: 60_000,
    enabled: !offline,
  });
  // The last shift seen online, so offline sales know a shift is open.
  const cachedShift = useOfflineStore((s) => (user ? s.shifts[user.id] : undefined));
  const setCachedShift = useOfflineStore((s) => s.setShift);
  useEffect(() => {
    if (shift.isSuccess && user) setCachedShift(user.id, shift.data ?? null);
  }, [shift.isSuccess, shift.data, user, setCachedShift]);
  const openShift = shift.data ?? (offline || shift.isError ? (cachedShift ?? null) : null);
  const shiftLoading = shift.isPending && !offline && cachedShift === undefined;
  const shiftElsewhere = openShift && openShift.branch.id !== branchId;

  const focusSearch = useCallback(() => searchRef.current?.focus(), []);

  // --- Cart edits ------------------------------------------------------------
  function addProduct(product: ProductSummary, quantity: string, packaging: CartPackaging | null) {
    // Packages are always whole; so are goods not sold by weight.
    const qty =
      product.unit.allowDecimal && !packaging
        ? quantity
        : String(Math.max(1, Math.round(Number(quantity))));
    update((c) =>
      cartOps.add(c, {
        productId: product.id,
        name: product.name,
        sku: product.sku,
        quantity: qty,
        allowDecimal: product.unit.allowDecimal,
        unit: product.unit.abbreviation,
        packaging,
        packagingOptions: sellablePackagings(product),
      }),
    );
  }

  // --- Checkout ----------------------------------------------------------------
  const checkout = useMutation({
    mutationFn: ({ tenders, key }: { tenders: Tender[]; key: string }) =>
      posApi.checkout(
        { ...toSaleContext(cart, branchId), payments: tenders, note: cart.note || null },
        key,
      ),
    meta: { silent: true },
    onSuccess: (sale) => {
      pos.clear();
      setPaying(false);
      setPayError(null);
      setCompleted({ id: sale.id, change: sale.totals.changeDue });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["cash-shifts"] });
    },
    onError: (error, { tenders, key }) => {
      // The server couldn't be reached: keep the sale on this device. It is sent
      // later with the same key, so if it did get through it is not recorded twice.
      if (error instanceof ApiError && (error.status === 0 || error.status >= 502)) {
        saveOffline(tenders, key);
        return;
      }
      // A rejected sale didn't happen: the next attempt gets a fresh key.
      // Network/server errors keep the key so a retry can't charge twice.
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        update((c) => ({ ...c, checkoutKey: null }));
      }
      if (error instanceof ApiError && error.code === "SHIFT_REQUIRED") {
        setPayError(t("pos.shift.required"));
      } else if (error instanceof ApiError && error.code === "INSUFFICIENT_STOCK") {
        setPayError(`${error.message} ${t("pos.stock.adjust")}`);
        void pos.refetchQuote();
      } else {
        setPayError(errorMessage(error));
      }
    },
  });

  // --- Offline sale: saved on this device, synced when the server is back --------
  const addOfflineSale = useOfflineStore((s) => s.addSale);
  const nextOfflineNumber = useOfflineStore((s) => s.nextNumber);
  function saveOffline(tenders: Tender[], key: string) {
    if (!quote || !user) return;
    const pack = pos.pack;
    if ((pack?.settings.requireOpenShift ?? true) && !openShift) {
      setPayError(
        "No open cash shift is known on this device. Reconnect to open a shift before selling offline.",
      );
      return;
    }
    const at = new Date();
    const sale = buildOfflineSale({
      id: key,
      number: nextOfflineNumber(pack?.branch.code ?? "POS", at),
      at,
      user: { id: user.id, fullName: user.fullName },
      context: toSaleContext(cart, branchId),
      note: cart.note || null,
      tenders,
      quote,
      pack,
      customer: cart.customer,
    });
    addOfflineSale(sale);
    pos.clear();
    setPaying(false);
    setPayError(null);
    setCompleted({ id: sale.id, change: sale.change, receipt: sale.receipt });
    toast.warning(`Saved offline as ${sale.number}`, {
      description: "It will be sent to the server automatically when the connection returns.",
    });
  }

  // --- Pay by card (payment gateway) ----------------------------------------------
  const cardConfig = useCardConfig();
  const cardGateway: CardGateway | null =
    (cardConfig.data?.enabled || cardConfig.data?.tapToPhone?.enabled) && !offline
      ? {
          web: Boolean(cardConfig.data.enabled),
          tap: Boolean(cardConfig.data.tapToPhone?.enabled),
          saleContext: () => ({ ...toSaleContext(cart, branchId), note: cart.note || null }),
          onPaid: (saleId) => {
            pos.clear();
            setPaying(false);
            setPayError(null);
            void salesApi
              .get(saleId)
              .then((sale) => setCompleted({ id: sale.id, change: sale.totals.changeDue }))
              .catch(() => setCompleted({ id: saleId, change: "0.00" }));
            void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
            void queryClient.invalidateQueries({ queryKey: ["cash-shifts"] });
          },
        }
      : null;

  function submitPayment(tenders: Tender[]) {
    const key = cart.checkoutKey ?? newIdempotencyKey();
    if (!cart.checkoutKey) update((c) => ({ ...c, checkoutKey: key }));
    setPayError(null);
    if (offline) saveOffline(tenders, key);
    else checkout.mutate({ tenders, key });
  }

  const canPay = cart.lines.length > 0 && pos.quoteIsCurrent && !pos.quoteError;
  const startPayment = useCallback(() => {
    if (!canPay) return;
    setPayError(null);
    setPaying(true);
  }, [canPay]);

  // --- Hold and resume --------------------------------------------------------------
  const hold = useMutation({
    mutationFn: (label: string) =>
      posApi.holdCart(
        { ...toSaleContext(cart, branchId), note: cart.note || null },
        label.trim() || undefined,
      ),
    onSuccess: (sale) => {
      pos.clear();
      setHoldOpen(false);
      setHoldLabel("");
      void queryClient.invalidateQueries({ queryKey: ["pos", "held"] });
      toast.success(
        sale.holdLabel ? t("pos.hold.doneAs", { label: sale.holdLabel }) : t("pos.hold.done"),
      );
      focusSearch();
    },
  });

  async function resume(sale: SaleSummary) {
    if (cart.lines.length > 0) {
      toast.error(t("pos.resume.clearFirst"));
      return;
    }
    setResumingId(sale.id);
    try {
      const resumed = await posApi.resumeCart(sale.id);
      // Units and packagings come from the product (held lines don't carry them).
      const products = await Promise.all(
        resumed.items.map((i) =>
          posApi
            .lookup(i.sku, branchId)
            .then((r) => r.product)
            .catch(() => null),
        ),
      );
      const lines: CartLine[] = resumed.items.map((i, n) => {
        const product = products[n];
        // Held package lines keep their packaging; quantity goes back to packages.
        const packaging =
          i.packaging?.id && i.packageQuantity
            ? { id: i.packaging.id, name: i.packaging.name, factor: i.packaging.factor }
            : null;
        return {
          productId: i.productId,
          name: i.productName,
          sku: i.sku,
          quantity: String(Number(packaging ? i.packageQuantity : i.quantity)),
          allowDecimal: product?.unit.allowDecimal ?? !Number.isInteger(Number(i.quantity)),
          unit: product?.unit.abbreviation ?? "unit",
          discount: i.discount,
          packaging,
          packagingOptions: product ? sellablePackagings(product) : packaging ? [packaging] : [],
        };
      });
      update(() => ({
        lines,
        customer: resumed.customer
          ? {
              id: resumed.customer.id,
              name: resumed.customer.name,
              code: resumed.customer.code,
              availableCredit: "0",
            }
          : null,
        orderDiscount: resumed.orderDiscount,
        note: resumed.note ?? "",
        checkoutKey: null,
      }));
      await posApi.discardCart(sale.id);
      void queryClient.invalidateQueries({ queryKey: ["pos", "held"] });
      setHeldOpen(false);
      toast.success(t("pos.resume.done"));
      focusSearch();
    } catch (error) {
      toast.error(errorMessage(error, t("pos.resume.failed")));
    } finally {
      setResumingId(null);
    }
  }

  // --- Keyboard shortcuts -------------------------------------------------------------
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const dialogOpen =
        paying || customerOpen || heldOpen || holdOpen || clearOpen || shiftOpen || completed;
      if (dialogOpen) return;
      if (e.key === "F2") {
        e.preventDefault();
        focusSearch();
      } else if (e.key === "F4") {
        e.preventDefault();
        setCustomerOpen(true);
      } else if (e.key === "F8" && cart.lines.length > 0 && !offline) {
        e.preventDefault();
        setHoldOpen(true);
      } else if (e.key === "F9" || e.key === "F12") {
        e.preventDefault();
        startPayment();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    paying,
    customerOpen,
    heldOpen,
    holdOpen,
    clearOpen,
    shiftOpen,
    completed,
    cart.lines.length,
    offline,
    startPayment,
    focusSearch,
  ]);

  const totals = quote?.totals;
  const itemCount = cart.lines.reduce((n, l) => n + (l.allowDecimal ? 1 : Number(l.quantity)), 0);

  return (
    <div className="flex flex-col gap-4 lg:h-[calc(100svh-7.5rem)]">
      {offline && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-900 dark:text-amber-200"
        >
          <CloudOff className="size-4 shrink-0" aria-hidden="true" />
          <span className="font-medium">Offline mode.</span>
          <span>
            {pos.pack
              ? `Selling from the product list saved ${timeAgo(t, pos.pack.generatedAt)}. Sales are kept on this device and synced automatically.`
              : "No product list is saved on this till yet: connect to the server once to download it."}
          </span>
        </div>
      )}
      {/* Shift status */}
      <div
        className={cn(
          "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-2.5 text-sm",
          !openShift && !shiftLoading && "border-amber-500/40 bg-amber-500/10",
        )}
        role="status"
      >
        <WalletCards className="size-4 text-muted-foreground" aria-hidden="true" />
        {shiftLoading ? (
          <Skeleton className="h-4 w-64" />
        ) : openShift ? (
          <span>
            <Rich
              text={t("pos.shift.status")}
              parts={{
                number: <span className="font-medium">{openShift.shiftNumber}</span>,
                register: <span className="font-medium">{openShift.register.name}</span>,
                ago: timeAgo(t, openShift.openedAt),
              }}
            />
            {shiftElsewhere && (
              <span className="ml-2 font-medium text-amber-700 dark:text-amber-400">
                {t("pos.shift.elsewhere", { code: openShift.branch.code })}
              </span>
            )}
          </span>
        ) : (
          <span className="font-medium text-amber-800 dark:text-amber-300">
            {t("pos.shift.none")}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {!openShift && !shiftLoading && canOpenShift && (
            <Button size="sm" onClick={() => setShiftOpen(true)}>
              <Banknote /> {t("pos.shift.open")}
            </Button>
          )}
          <span className="hidden items-center gap-1.5 text-xs text-muted-foreground xl:flex">
            <Kbd>F2</Kbd> {t("pos.kbd.search")} <Kbd>F4</Kbd> {t("pos.kbd.customer")} <Kbd>F8</Kbd>{" "}
            {t("pos.kbd.hold")} <Kbd>F9</Kbd> {t("pos.kbd.pay")}
          </span>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
        {/* Cart */}
        <Card className="flex min-h-[24rem] flex-col gap-0 py-0">
          <div className="border-b p-3">
            <ProductSearch ref={searchRef} branchId={branchId} onAdd={addProduct} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <CartLines
              lines={cart.lines}
              quoteLines={quote?.items}
              pricesLoading={false}
              canDiscount={canDiscount}
              onQuantity={(i, q) => update((c) => cartOps.setQuantity(c, i, q))}
              onPackaging={(i, pk) => update((c) => cartOps.setPackaging(c, i, pk))}
              onRemove={(i) => update((c) => cartOps.remove(c, i))}
              onDiscount={(i, d) => update((c) => cartOps.setLineDiscount(c, i, d))}
            />
          </div>
          {cart.lines.length > 0 && (
            <div className="flex items-center justify-between border-t px-4 py-2 text-sm text-muted-foreground">
              <span>
                {t(cart.lines.length === 1 ? "pos.cart.lineOne" : "pos.cart.lineMany", {
                  count: cart.lines.length,
                })}{" "}
                ·{" "}
                {t(itemCount === 1 ? "pos.cart.itemOne" : "pos.cart.itemMany", {
                  count: itemCount,
                })}
              </span>
              <Button variant="ghost" size="sm" onClick={() => setClearOpen(true)}>
                <Trash2 /> {t("pos.cart.clear")}
              </Button>
            </div>
          )}
        </Card>

        {/* Summary */}
        <Card className="flex flex-col gap-4">
          <CardHeader className="gap-2">
            <button
              type="button"
              onClick={() => setCustomerOpen(true)}
              className="flex w-full items-center gap-3 rounded-lg border border-dashed p-3 text-left text-sm hover:bg-accent"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <UserRound className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {cart.customer?.name ?? t("pos.customer.walkIn")}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {cart.customer ? cart.customer.code : t("pos.customer.addHint")}
                </span>
              </span>
              <Kbd>F4</Kbd>
            </button>
          </CardHeader>

          <CardContent className="flex-1 space-y-3">
            {pos.quoteError ? (
              <FormAlert
                title={t("pos.summary.cantPrice")}
                message={errorMessage(pos.quoteError)}
              />
            ) : null}
            <dl className="space-y-2 text-sm">
              <SummaryRow
                label={t("pos.summary.subtotal")}
                value={totals?.subtotal}
                loading={pos.quoteLoading && !totals}
              />
              {totals && Number(totals.discountTotal) > 0 && (
                <SummaryRow
                  label={t("pos.summary.discounts")}
                  value={`-${formatMoney(totals.discountTotal, { symbol: false })}`}
                  raw
                />
              )}
              <SummaryRow
                label={t(quote?.pricesIncludeTax ? "pos.summary.vatIncluded" : "pos.summary.vat")}
                value={totals?.taxTotal}
                loading={pos.quoteLoading && !totals}
              />
            </dl>

            {canDiscount && cart.lines.length > 0 && (
              <DiscountEditor
                title={t("pos.summary.orderDiscountTitle")}
                value={cart.orderDiscount}
                onChange={(d) => update((c) => ({ ...c, orderDiscount: d, checkoutKey: null }))}
              >
                <Button variant="ghost" size="sm" className="-ml-2 text-primary">
                  <Percent />
                  {describeDiscount(cart.orderDiscount, t) ?? t("pos.summary.addOrderDiscount")}
                </Button>
              </DiscountEditor>
            )}

            <Separator />
            <div className="flex items-end justify-between gap-2">
              <span className="text-sm font-medium text-muted-foreground">
                {t("pos.summary.total")}
              </span>
              <span
                className={cn(
                  "text-3xl font-bold tracking-tight tabular-nums transition-opacity",
                  pos.quoteLoading && "opacity-50",
                )}
                aria-live="polite"
              >
                {cart.lines.length === 0 ? (
                  formatMoney(0)
                ) : totals ? (
                  formatMoney(totals.grandTotal)
                ) : (
                  <Skeleton className="h-9 w-36" />
                )}
              </span>
            </div>
            {quote?.items.some((i) => !i.stock.sufficient) && (
              <p className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                {t("pos.summary.lowStock")}
              </p>
            )}
          </CardContent>

          <CardFooter className="flex-col gap-2">
            <Button
              size="lg"
              className="h-14 w-full text-lg"
              disabled={!canPay}
              onClick={startPayment}
            >
              {pos.quoteLoading && cart.lines.length > 0 ? (
                <Spinner aria-hidden="true" />
              ) : (
                <Banknote />
              )}
              {t("pos.pay")} {totals && cart.lines.length > 0 ? formatMoney(totals.grandTotal) : ""}
              <Kbd className="ml-auto bg-primary-foreground/20 text-primary-foreground">F9</Kbd>
            </Button>
            <div className="grid w-full grid-cols-2 gap-2">
              <Button
                variant="outline"
                disabled={cart.lines.length === 0 || offline}
                onClick={() => setHoldOpen(true)}
              >
                <PauseCircle /> {t("pos.hold")} <Kbd className="ml-auto">F8</Kbd>
              </Button>
              <Button variant="outline" disabled={offline} onClick={() => setHeldOpen(true)}>
                <ListRestart /> {t("pos.heldSales")}
              </Button>
            </div>
          </CardFooter>
        </Card>
      </div>

      {/* Dialogs */}
      {totals && (
        <PaymentDialog
          open={paying}
          onOpenChange={(o) => {
            setPaying(o);
            if (!o) focusSearch();
          }}
          total={totals.grandTotal}
          customer={cart.customer}
          submitting={checkout.isPending}
          error={payError}
          onSubmit={submitPayment}
          card={cardGateway}
          offline={offline}
        />
      )}

      <ReceiptDialog
        saleId={completed?.id ?? null}
        change={completed?.change}
        receipt={completed?.receipt}
        title={completed?.receipt ? "Sale saved offline" : undefined}
        autoPrint
        onClose={() => {
          setCompleted(null);
          setTimeout(focusSearch, 0);
        }}
      />

      <CustomerPicker
        branchId={branchId}
        open={customerOpen}
        onOpenChange={setCustomerOpen}
        current={cart.customer}
        onSelect={(customer) => update((c) => ({ ...c, customer, checkoutKey: null }))}
      />

      <HeldSalesSheet
        open={heldOpen}
        onOpenChange={setHeldOpen}
        branchId={branchId}
        resumingId={resumingId}
        onResume={(sale) => void resume(sale)}
      />

      <OpenShiftDialog open={shiftOpen} onOpenChange={setShiftOpen} branchId={branchId} />

      <Dialog open={holdOpen} onOpenChange={setHoldOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("pos.hold.title")}</DialogTitle>
            <DialogDescription>{t("pos.hold.hint")}</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              hold.mutate(holdLabel);
            }}
            className="space-y-4"
          >
            <Input
              value={holdLabel}
              onChange={(e) => setHoldLabel(e.target.value)}
              placeholder={cart.customer?.name ?? t("pos.hold.placeholder")}
              maxLength={100}
              aria-label={t("pos.hold.labelAria")}
              autoFocus
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setHoldOpen(false)}>
                {t("pos.cancel")}
              </Button>
              <Button type="submit" disabled={hold.isPending}>
                {hold.isPending && <Spinner aria-hidden="true" />}
                {t("pos.hold.submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("pos.clear.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("pos.clear.hint", { count: cart.lines.length })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("pos.clear.keep")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                pos.clear();
                focusSearch();
              }}
            >
              {t("pos.clear.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {cart.customer && (
        <Badge className="sr-only" aria-live="polite">
          {t("pos.customer.current", { name: cart.customer.name })}
        </Badge>
      )}
    </div>
  );
}

/** Packages the cashier may ring up for a product. */
function sellablePackagings(product: ProductSummary): CartPackaging[] {
  return (product.packagings ?? [])
    .filter((pk) => pk.canSell)
    .map((pk) => ({ id: pk.id, name: pk.name, factor: pk.factor }));
}

function SummaryRow({
  label,
  value,
  loading,
  raw,
}: {
  label: string;
  value: string | undefined;
  loading?: boolean;
  raw?: boolean;
}) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">
        {loading ? <Skeleton className="h-4 w-20" /> : raw ? value : formatMoney(value ?? "0")}
      </dd>
    </div>
  );
}
