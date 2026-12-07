/** Operating expenses and their categories. */
import { api, request } from "@/lib/api/client";
import type { PaginationMeta } from "@/lib/api/types";

type Money = string;

export const EXPENSE_METHODS = [
  "CASH",
  "BANK_TRANSFER",
  "MOBILE_MONEY",
  "CARD",
  "CHEQUE",
  "OTHER",
] as const;
export type ExpenseMethod = (typeof EXPENSE_METHODS)[number];

export interface Expense {
  id: string;
  expenseNumber: string;
  branch: { id: string; code: string };
  category: { id: string; name: string };
  amount: Money;
  taxAmount: Money;
  paymentMethod: ExpenseMethod;
  reference: string | null;
  payee: string | null;
  description: string;
  /** Business date, "YYYY-MM-DD". */
  expenseDate: string;
  receiptUrl: string | null;
  paidFromCashDrawer: boolean;
  isVoided: boolean;
  voidedAt: string | null;
  voidReason: string | null;
  createdBy: { id: string; name: string };
  createdAt: string;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  expenseCount: number;
}

export interface ExpensesQuery {
  page?: number;
  search?: string;
  branchId?: string | null;
  categoryId?: string;
  paymentMethod?: ExpenseMethod;
  from?: string;
  to?: string;
  includeVoided?: boolean;
}

export interface ExpenseList {
  items: Expense[];
  pagination: PaginationMeta;
  summary: { totalAmount: Money; totalTax: Money };
}

export interface CreateExpenseInput {
  branchId?: string;
  categoryId: string;
  amount: Money;
  taxAmount?: Money;
  paymentMethod: ExpenseMethod;
  reference?: string;
  payee?: string | null;
  description: string;
  expenseDate: string;
  receiptUrl?: string;
  paidFromCashDrawer?: boolean;
}

/** Amount and payment method are fixed once recorded; void and re-enter to change them. */
export interface UpdateExpenseInput {
  categoryId?: string;
  reference?: string | null;
  payee?: string | null;
  description?: string;
  expenseDate?: string;
  receiptUrl?: string | null;
}

export interface ExpenseCategoryInput {
  name?: string;
  description?: string | null;
  isActive?: boolean;
}

export const expensesApi = {
  async list(q: ExpensesQuery): Promise<ExpenseList> {
    const res = await request<Expense[]>("GET", "/expenses", {
      query: { ...q, branchId: q.branchId ?? undefined, limit: 20 },
    });
    const meta = res.meta as
      { pagination?: PaginationMeta; summary?: ExpenseList["summary"] } | undefined;
    return {
      items: res.data,
      pagination: meta?.pagination ?? {
        page: 1,
        limit: res.data.length,
        total: res.data.length,
        totalPages: 1,
        hasNextPage: false,
        hasPrevPage: false,
      },
      summary: meta?.summary ?? { totalAmount: "0.00", totalTax: "0.00" },
    };
  },
  get: (id: string) => api.get<Expense>(`/expenses/${id}`),
  create: (body: CreateExpenseInput) => api.post<Expense>("/expenses", body),
  update: (id: string, body: UpdateExpenseInput) => api.patch<Expense>(`/expenses/${id}`, body),
  void: (id: string, reason: string) => api.post<Expense>(`/expenses/${id}/void`, { reason }),

  categories: (isActive?: boolean) =>
    api.get<ExpenseCategory[]>("/expense-categories", { isActive }),
  createCategory: (body: ExpenseCategoryInput) =>
    api.post<ExpenseCategory>("/expense-categories", body),
  updateCategory: (id: string, body: ExpenseCategoryInput) =>
    api.patch<ExpenseCategory>(`/expense-categories/${id}`, body),
  deleteCategory: (id: string) => api.delete<null>(`/expense-categories/${id}`),
};
