/**
 * "Pay by card (phone tap)": the web POS asks a phone to charge the card and
 * polls until the phone reports. Never two payments for one request: the
 * Idempotency-Key is kept when the request may have reached the server.
 */
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TapCheckout } from "@/components/payments/tap-checkout";
import type { CardPayment } from "@/lib/api/card-payments";
import { renderWithProviders, signIn } from "./helpers/render";

interface Call {
  method: string;
  path: string;
  body: unknown;
  key: string | undefined;
}

function payment(patch: Partial<CardPayment>): CardPayment {
  return {
    id: "pay-1",
    saleId: "order-1",
    invoiceNumber: null,
    saleStatus: "HELD",
    amount: "25.00",
    refundedAmount: "0.00",
    currency: "USD",
    status: "PENDING",
    outcome: "processing",
    provider: "tap-to-phone",
    environment: "SANDBOX",
    providerTxnId: null,
    authCode: null,
    maskedPan: null,
    last4: null,
    cardBrand: null,
    errorCode: null,
    errorMessage: null,
    initiatedBy: { id: "u1", name: "Web Cashier" },
    claimedBy: null,
    claimedDeviceId: null,
    claimedAt: null,
    verifiedBy: null,
    verifiedAt: null,
    approvedAt: null,
    createdAt: "2026-12-08T08:00:00.000Z",
    updatedAt: "2026-12-08T08:00:00.000Z",
    ...patch,
  };
}

const json = (data: unknown, status = 200) =>
  new Response(
    JSON.stringify(
      status < 400
        ? { success: true, message: "OK", data }
        : { success: false, error: { code: "ERR", message: String(data) } },
    ),
    { status, headers: { "content-type": "application/json" } },
  );

/** `pay` answers POST /orders/:id/pay-card; `polls` are the GET /payments/:id answers, in order. */
function mockApi(opts: { pay: Array<() => Response | Promise<Response>>; polls: CardPayment[] }) {
  const calls: Call[] = [];
  let payIndex = 0;
  let pollIndex = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input, "http://localhost");
      const path = url.pathname.replace(/^\/api\/v1/, "");
      const method = init.method ?? "GET";
      calls.push({
        method,
        path,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        key: (init.headers as Record<string, string> | undefined)?.["Idempotency-Key"],
      });
      if (path === "/pos/carts" && method === "POST") return json({ id: "order-1" }, 201);
      if (path === "/orders/order-1/pay-card") {
        const answer = opts.pay[Math.min(payIndex, opts.pay.length - 1)]!;
        payIndex += 1;
        return answer();
      }
      if (path === "/payments/pay-1" && method === "GET") {
        const next = opts.polls[Math.min(pollIndex, opts.polls.length - 1)]!;
        pollIndex += 1;
        return json(next);
      }
      if (path === "/pos/carts/order-1" && method === "DELETE") return json(null);
      throw new Error(`Unmocked ${method} ${path}`);
    }),
  );
  return calls;
}

function renderTap() {
  const onPaid = vi.fn();
  renderWithProviders(
    <TapCheckout
      amount="25.00"
      otherTenders={[]}
      saleContext={() => ({ branchId: "branch-1", items: [], note: null }) as never}
      onPaid={onPaid}
      onBack={() => undefined}
      onBusyChange={() => undefined}
    />,
  );
  return onPaid;
}

describe("Pay by card (phone tap)", () => {
  beforeEach(() => {
    signIn(["pos:sell"]);
  });

  it("sends the order to the phone, shows the phone taking it and finishes when paid", async () => {
    const calls = mockApi({
      pay: [() => json(payment({}), 201)],
      polls: [
        payment({ claimedBy: { id: "u2", name: "Phone User" }, claimedDeviceId: "phone-1" }),
        payment({ status: "APPROVED", outcome: "paid", saleStatus: "COMPLETED" }),
      ],
    });
    const user = userEvent.setup();
    const onPaid = renderTap();

    await user.click(screen.getByRole("button", { name: /send .*25\.00.* to the phone/i }));
    expect(
      await screen.findByText(/tap their card on the phone/i, {}, { timeout: 4000 }),
    ).toBeInTheDocument();
    await waitFor(() => expect(onPaid).toHaveBeenCalledWith("order-1"), { timeout: 6000 });

    const pay = calls.find((c) => c.path === "/orders/order-1/pay-card")!;
    expect(pay.key).toMatch(/[0-9a-f-]{36}/);
    expect(pay.body).toMatchObject({ amount: "25.00", otherTenders: [] });
  }, 15_000);

  it("after a decline, trying again is a new payment (new key)", async () => {
    const calls = mockApi({
      pay: [
        () =>
          json(
            payment({ status: "DECLINED", outcome: "declined", errorMessage: "Do not honor" }),
            201,
          ),
        () => json(payment({ status: "APPROVED", outcome: "paid", saleStatus: "COMPLETED" }), 201),
      ],
      polls: [],
    });
    const user = userEvent.setup();
    const onPaid = renderTap();

    await user.click(screen.getByRole("button", { name: /to the phone/i }));
    expect(await screen.findByText(/card declined on the phone/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(onPaid).toHaveBeenCalled());

    const keys = calls.filter((c) => c.path === "/orders/order-1/pay-card").map((c) => c.key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
    // The order was created once and reused.
    expect(calls.filter((c) => c.path === "/pos/carts")).toHaveLength(1);
  });

  it("after a network error, asking again reuses the key (never two payments)", async () => {
    const calls = mockApi({
      pay: [
        () => Promise.reject(new TypeError("Failed to fetch")),
        () => json(payment({ status: "APPROVED", outcome: "paid", saleStatus: "COMPLETED" }), 200),
      ],
      polls: [],
    });
    const user = userEvent.setup();
    const onPaid = renderTap();

    await user.click(screen.getByRole("button", { name: /to the phone/i }));
    await user.click(await screen.findByRole("button", { name: /try again/i }));
    await waitFor(() => expect(onPaid).toHaveBeenCalled());

    const keys = calls.filter((c) => c.path === "/orders/order-1/pay-card").map((c) => c.key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("an expired request says nothing was charged", async () => {
    mockApi({
      pay: [
        () => json(payment({ status: "FAILED", outcome: "failed", errorCode: "EXPIRED" }), 201),
      ],
      polls: [],
    });
    const user = userEvent.setup();
    renderTap();
    await user.click(screen.getByRole("button", { name: /to the phone/i }));
    expect(await screen.findByText(/no phone picked up the payment/i)).toBeInTheDocument();
  });
});
