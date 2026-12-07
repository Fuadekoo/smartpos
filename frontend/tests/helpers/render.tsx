import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Profile } from "@/lib/api/types";
import { useAuthStore } from "@/stores/auth-store";

/** Signs in a fake user with the given permissions (no network). */
export function signIn(permissions: string[], overrides: Partial<Profile> = {}) {
  const user = {
    id: "user-1",
    firstName: "Abebe",
    lastName: "Kebede",
    fullName: "Abebe Kebede",
    email: "abebe@example.com",
    username: "abebe",
    phone: null,
    isActive: true,
    hasAllBranchAccess: false,
    defaultBranchId: "branch-1",
    mustChangePassword: false,
    lastLoginAt: null,
    role: { id: "role-1", name: "manager", displayName: "Manager" },
    branches: [{ id: "branch-1", code: "MAIN", name: "Main Branch" }],
    permissions,
    ...overrides,
  } satisfies Profile;
  useAuthStore.getState().setSession("test-token", user);
  return user;
}

/**
 * Routes fetch calls to canned API data by path (`/dashboard/summary` …).
 * Unknown paths fail the test loudly.
 */
export function mockApi(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    const path = url.pathname.replace(/^\/api\/v1/, "");
    calls.push(`${path}${url.search}`);
    if (!(path in routes)) throw new Error(`Unmocked API call: ${path}`);
    return new Response(JSON.stringify({ success: true, message: "OK", data: routes[path] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

export function renderWithProviders(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>{ui}</TooltipProvider>
    </QueryClientProvider>,
  );
}
