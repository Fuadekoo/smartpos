import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, api, buildUrl, refreshAccessToken } from "@/lib/api/client";
import type { Profile } from "@/lib/api/types";
import { useAuthStore } from "@/stores/auth-store";

const user = { id: "u1", permissions: ["dashboard:view"] } as unknown as Profile;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
const ok = (data: unknown, meta?: unknown) =>
  json(200, { success: true, message: "OK", data, meta });
const fail = (status: number, code: string, message = code, details?: unknown) =>
  json(status, { success: false, error: { code, message, details, requestId: "req-1" } });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  useAuthStore.getState().clearSession();
});
afterEach(() => vi.unstubAllGlobals());

describe("buildUrl", () => {
  it("prefixes the API base and drops empty query values", () => {
    expect(
      buildUrl("/products", { q: "milk", page: 2, empty: "", none: undefined, nil: null }),
    ).toBe("/api/v1/products?q=milk&page=2");
  });
  it("repeats array values", () => {
    expect(buildUrl("x", { id: ["a", "b"] })).toBe("/api/v1/x?id=a&id=b");
  });
});

describe("api requests", () => {
  it("unwraps data and sends the bearer token", async () => {
    useAuthStore.getState().setSession("tok", user);
    fetchMock.mockResolvedValueOnce(ok({ hello: "world" }));
    await expect(api.get("/thing")).resolves.toEqual({ hello: "world" });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(init.credentials).toBe("include");
  });

  it("sends JSON bodies and the idempotency key", async () => {
    fetchMock.mockResolvedValueOnce(ok(null));
    await api.post("/pos/checkout", { a: 1 }, { idempotencyKey: "key-1" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/pos/checkout");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"a":1}');
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.headers["Idempotency-Key"]).toBe("key-1");
  });

  it("sends raw text bodies such as CSV uploads", async () => {
    fetchMock.mockResolvedValueOnce(ok({ created: 1 }));
    const csv = ["sku,name", "A,Apple"].join("\n");
    await api.post("/products/import", csv, { contentType: "text/csv" });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers["Content-Type"]).toBe("text/csv");
    expect(init.body).toBe(csv);
  });

  it("returns items and pagination for lists", async () => {
    const pagination = {
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    };
    fetchMock.mockResolvedValueOnce(ok([{ id: 1 }], { pagination }));
    await expect(api.list("/products")).resolves.toEqual({ items: [{ id: 1 }], pagination });
  });

  it("throws ApiError with code, details and field errors", async () => {
    fetchMock.mockResolvedValueOnce(
      fail(422, "VALIDATION_ERROR", "Request validation failed", [
        { location: "body", path: "name", message: "Required" },
        { location: "body", path: "lines.0.quantity", message: "Too small" },
      ]),
    );
    const error = await api.post("/products", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 422, code: "VALIDATION_ERROR", requestId: "req-1" });
    expect((error as ApiError).fieldErrors).toEqual({
      name: "Required",
      "lines.0.quantity": "Too small",
    });
  });

  it("treats 204 No Content as success with no data", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(api.delete("/pos/carts/1")).resolves.toBeNull();
  });

  it("reports network failures as status 0", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(api.get("/x")).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
  });

  it("gives a friendly message when the proxy can't reach the API", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Bad gateway", { status: 502 }));
    await expect(api.get("/x")).rejects.toMatchObject({ status: 502, code: "HTTP_502" });
  });
});

describe("token refresh", () => {
  it("refreshes once on 401 and retries with the new token", async () => {
    useAuthStore.getState().setSession("old", user);
    fetchMock
      .mockResolvedValueOnce(fail(401, "TOKEN_EXPIRED"))
      .mockResolvedValueOnce(
        ok({ accessToken: "new", accessTokenExpiresIn: 900, tokenType: "Bearer" }),
      )
      .mockResolvedValueOnce(ok({ fine: true }));

    await expect(api.get("/thing")).resolves.toEqual({ fine: true });
    expect(fetchMock.mock.calls[1][0]).toBe("/api/v1/auth/refresh");
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe("Bearer new");
    expect(useAuthStore.getState().accessToken).toBe("new");
  });

  it("shares one refresh between parallel requests (refresh tokens are single-use)", async () => {
    useAuthStore.getState().setSession("old", user);
    let refreshCalls = 0;
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith("/auth/refresh")) {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 10));
        return ok({ accessToken: "new", accessTokenExpiresIn: 900, tokenType: "Bearer" });
      }
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === "Bearer new" ? ok("done") : fail(401, "TOKEN_EXPIRED");
    });

    await expect(Promise.all([api.get("/a"), api.get("/b"), api.get("/c")])).resolves.toEqual([
      "done",
      "done",
      "done",
    ]);
    expect(refreshCalls).toBe(1);
  });

  it("signs out when the refresh fails", async () => {
    useAuthStore.getState().setSession("old", user);
    fetchMock
      .mockResolvedValueOnce(fail(401, "TOKEN_EXPIRED"))
      .mockResolvedValueOnce(fail(401, "INVALID_REFRESH_TOKEN"));

    await expect(api.get("/thing")).rejects.toMatchObject({ status: 401 });
    expect(useAuthStore.getState()).toMatchObject({
      status: "unauthenticated",
      accessToken: null,
      signOutReason: "expired",
    });
  });

  it("does not try to refresh for signed-out requests such as login", async () => {
    fetchMock.mockResolvedValueOnce(fail(401, "INVALID_CREDENTIALS", "Invalid credentials"));
    await expect(api.post("/auth/login", {}, { skipAuthRetry: true })).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns null when the refresh endpoint is unreachable", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await expect(refreshAccessToken()).resolves.toBeNull();
  });
});
