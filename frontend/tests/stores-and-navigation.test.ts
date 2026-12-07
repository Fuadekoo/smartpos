import { beforeEach, describe, expect, it } from "vitest";
import type { BranchRef, Profile } from "@/lib/api/types";
import {
  findNavItem,
  homePathFor,
  normalizePath,
  safeNextPath,
  visibleNavGroups,
} from "@/lib/navigation";
import { hasAnyPermission, hasPermissions, useAuthStore } from "@/stores/auth-store";
import { resolveActiveBranch } from "@/stores/branch-store";

const profile = (permissions: string[]) => ({ id: "u1", permissions }) as unknown as Profile;

describe("auth store", () => {
  beforeEach(() => useAuthStore.getState().clearSession());

  it("stores the session and indexes permissions", () => {
    useAuthStore.getState().setSession("tok", profile(["pos:sell"]));
    const s = useAuthStore.getState();
    expect(s.status).toBe("authenticated");
    expect(s.permissions.has("pos:sell")).toBe(true);
  });

  it("clears everything on sign-out and remembers why", () => {
    useAuthStore.getState().setSession("tok", profile(["pos:sell"]));
    useAuthStore.getState().clearSession("logout");
    expect(useAuthStore.getState()).toMatchObject({
      accessToken: null,
      user: null,
      status: "unauthenticated",
      signOutReason: "logout",
    });
    expect(useAuthStore.getState().permissions.size).toBe(0);
  });

  it("checks all-of and any-of permissions", () => {
    const set = new Set(["a", "b"]);
    expect(hasPermissions(set, ["a", "b"])).toBe(true);
    expect(hasPermissions(set, ["a", "c"])).toBe(false);
    expect(hasPermissions(set)).toBe(true);
    expect(hasAnyPermission(set, ["c", "b"])).toBe(true);
    expect(hasAnyPermission(set, ["c"])).toBe(false);
  });
});

describe("resolveActiveBranch", () => {
  const branches: BranchRef[] = [
    { id: "b1", code: "MAIN", name: "Main" },
    { id: "b2", code: "BOLE", name: "Bole" },
  ];

  it("keeps a stored branch the user still has", () => {
    expect(resolveActiveBranch("b2", branches, "b1", false)).toBe("b2");
  });
  it("falls back to the default, then the first branch, when access was removed", () => {
    expect(resolveActiveBranch("gone", branches, "b1", false)).toBe("b1");
    expect(resolveActiveBranch("gone", branches, null, false)).toBe("b1");
  });
  it("allows 'all branches' only for all-access users", () => {
    expect(resolveActiveBranch(null, branches, "b2", true)).toBeNull();
    expect(resolveActiveBranch(null, branches, "b2", false)).toBe("b2");
  });
  it("returns null when the user has no branches", () => {
    expect(resolveActiveBranch(undefined, [], null, false)).toBeNull();
  });
});

describe("navigation", () => {
  it("shows only permitted items and drops empty groups", () => {
    const groups = visibleNavGroups(new Set(["pos:sell", "sales:view"]));
    expect(groups.map((g) => g.label)).toEqual(["Selling"]);
    expect(groups[0].items.map((i) => i.href)).toEqual(["/pos", "/sales"]);
  });

  it("matches nested paths to their section", () => {
    expect(findNavItem("/products/123/edit")?.href).toBe("/products");
    expect(findNavItem("/productsx")).toBeUndefined();
    // Static export URLs end with a slash.
    expect(findNavItem("/products/")?.href).toBe("/products");
    expect(findNavItem("/products/123/")?.href).toBe("/products");
    expect(normalizePath("/")).toBe("/");
  });

  it("lands each role on a page it can open", () => {
    expect(homePathFor(new Set(["dashboard:view", "pos:sell"]))).toBe("/dashboard");
    expect(homePathFor(new Set(["pos:sell"]))).toBe("/pos");
    expect(homePathFor(new Set(["inventory:view"]))).toBe("/inventory");
    expect(homePathFor(new Set())).toBe("/account");
  });

  it("rejects open redirects in ?next=", () => {
    expect(safeNextPath("/sales?page=2")).toBe("/sales?page=2");
    expect(safeNextPath("https://evil.example")).toBeNull();
    expect(safeNextPath("//evil.example")).toBeNull();
    expect(safeNextPath("/\\evil.example")).toBeNull();
    expect(safeNextPath("/login")).toBeNull();
    expect(safeNextPath(null)).toBeNull();
  });
});
