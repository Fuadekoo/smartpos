import { describe, expect, it } from "vitest";
import { fuzzyFilter, fuzzyMatch } from "@/lib/fuzzy";
import { mediaUrl } from "@/lib/media";

describe("fuzzyMatch", () => {
  it("matches substrings and everything for an empty query", () => {
    expect(fuzzyMatch("", "Products")).toBe(true);
    expect(fuzzyMatch("prod", "products.view", "View products")).toBe(true);
  });

  it("tolerates typos and partly typed words", () => {
    expect(fuzzyMatch("suger", "Sugar (per kg)")).toBe(true);
    expect(fuzzyMatch("invntory", "inventory.adjust")).toBe(true);
    expect(fuzzyMatch("awsh", "Awash Beverages")).toBe(true);
    expect(fuzzyMatch("stock ajd", "Stock adjustments")).toBe(true);
  });

  it("rejects unrelated text and needs every word", () => {
    expect(fuzzyMatch("xyz", "Sugar")).toBe(false);
    expect(fuzzyMatch("sugar milk", "Sugar (per kg)")).toBe(false);
  });
});

describe("mediaUrl", () => {
  it("resolves uploaded images to the API and keeps full addresses", () => {
    expect(mediaUrl("/uploads/products/a.webp")).toBe("/api/v1/uploads/products/a.webp");
    expect(mediaUrl("https://cdn.example.com/x.jpg")).toBe("https://cdn.example.com/x.jpg");
    expect(mediaUrl(null)).toBeNull();
  });
});

describe("fuzzyFilter", () => {
  const names = ["Fresh Milk 1L", "Silk Scarf", "Sugar (per kg)"];
  const run = (q: string) => fuzzyFilter(names, q, (n) => [n]);

  it("returns exact matches only when there are any", () => {
    expect(run("milk")).toEqual(["Fresh Milk 1L"]);
  });

  it("falls back to typo matches", () => {
    expect(run("suger")).toEqual(["Sugar (per kg)"]);
    expect(run("milkk")).toEqual(["Fresh Milk 1L"]);
  });
});
