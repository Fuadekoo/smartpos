"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { posApi, type SaleContext } from "@/lib/api/pos";
import { useAuthStore } from "@/stores/auth-store";
import { type Cart, cartKey, EMPTY_CART, usePosStore } from "@/stores/pos-store";

/** Waits until `value` stops changing for `ms` (avoids a quote per keystroke). */
function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function toSaleContext(cart: Cart, branchId: string): SaleContext {
  return {
    branchId,
    customerId: cart.customer?.id ?? null,
    orderDiscount: cart.orderDiscount,
    items: cart.lines.map((l) => ({
      productId: l.productId,
      // A package line's quantity counts packages; the server converts to base units.
      ...(l.packaging ? { packagingId: l.packaging.id } : {}),
      quantity: l.quantity,
      discount: l.discount,
    })),
  };
}

/**
 * The cart for this cashier and branch, plus the server's quote for it.
 * Prices, tax, discounts and stock checks always come from the quote.
 */
export function usePosCart(branchId: string) {
  const userId = useAuthStore((s) => s.user?.id ?? "anonymous");
  const key = cartKey(userId, branchId);
  const cart = usePosStore((s) => s.carts[key]) ?? EMPTY_CART;
  const updateStore = usePosStore((s) => s.update);
  const clearStore = usePosStore((s) => s.clear);

  const update = useCallback((fn: (c: Cart) => Cart) => updateStore(key, fn), [key, updateStore]);
  const clear = useCallback(() => clearStore(key), [key, clearStore]);

  const context = useMemo(() => toSaleContext(cart, branchId), [cart, branchId]);
  const debounced = useDebounced(context, 200);
  const settled = debounced === context;

  const quote = useQuery({
    queryKey: ["pos", "quote", debounced],
    queryFn: ({ signal }) => posApi.quote(debounced, signal),
    enabled: debounced.items.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    retry: false,
    meta: { silent: true },
  });

  const hasLines = cart.lines.length > 0;
  // The quote matches the cart only once it was computed for the current lines.
  const quoteIsCurrent =
    hasLines && settled && !quote.isFetching && !quote.isPlaceholderData && quote.isSuccess;

  return {
    key,
    cart,
    update,
    clear,
    context,
    quote: hasLines ? quote.data : undefined,
    quoteError: hasLines ? quote.error : null,
    quoteIsCurrent,
    quoteLoading: hasLines && (!settled || quote.isFetching),
    refetchQuote: quote.refetch,
  };
}
