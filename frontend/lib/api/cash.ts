/** Cash registers and shifts (open, X/Z reports, cash in/out, close). */
import { api } from "@/lib/api/client";
import type { CashRegister, ShiftReport } from "@/lib/api/pos";
import type { SupervisorAuth } from "@/lib/api/sales";

type Money = string;

export interface ShiftSummary {
  id: string;
  shiftNumber: string;
  status: "OPEN" | "CLOSED";
  register: { id: string; code: string; name: string };
  branch: { id: string; code: string; name?: string };
  cashier: { id: string; name: string };
  openingBalance: Money;
  expectedCash: Money | null;
  actualCash: Money | null;
  difference: Money | null;
  openedAt: string;
  closedAt: string | null;
}

export interface ShiftsQuery {
  page?: number;
  branchId?: string | null;
  status?: "OPEN" | "CLOSED";
  from?: string;
  to?: string;
}

export const cashApi = {
  shifts: (q: ShiftsQuery) =>
    api.list<ShiftSummary>("/cash-shifts", { ...q, branchId: q.branchId ?? undefined, limit: 20 }),
  report: (id: string) => api.get<ShiftReport>(`/cash-shifts/${id}`, { includeTransactions: true }),
  movement: (
    id: string,
    body: {
      type: "CASH_IN" | "CASH_OUT";
      amount: string;
      reason: string;
      authorization?: SupervisorAuth;
    },
  ) => api.post<ShiftReport>(`/cash-shifts/${id}/cash-movements`, body),
  close: (id: string, body: { actualCash: string; note?: string | null }) =>
    api.post<ShiftReport>(`/cash-shifts/${id}/close`, body),

  registers: (branchId?: string | null) =>
    api.list<CashRegister>("/cash-registers", { branchId: branchId ?? undefined }),
  createRegister: (body: {
    branchId: string;
    code: string;
    name: string;
    description?: string | null;
  }) => api.post<CashRegister>("/cash-registers", body),
  updateRegister: (
    id: string,
    body: { name?: string; description?: string | null; isActive?: boolean },
  ) => api.patch<CashRegister>(`/cash-registers/${id}`, body),
};
