import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ImportProductsDialog } from "@/components/products/import-products-dialog";
import { flattenCategories } from "@/hooks/use-catalog-options";
import { barcodeProblem, gtinCheckDigit } from "@/lib/barcode";
import { EMPTY_PRODUCT, productSchema, valuesToInput } from "@/lib/validation/product";
import { renderWithProviders, signIn } from "./helpers/render";

describe("barcodes (same rule as the API)", () => {
  it("checks GTIN check digits", () => {
    expect(gtinCheckDigit("629104150021")).toBe(3);
    expect(barcodeProblem("6291041500213")).toBeNull();
    expect(barcodeProblem("6291041500214")).toMatch(/check digit/);
    expect(barcodeProblem("96385074")).toBeNull(); // EAN-8
  });

  it("accepts supplier codes that aren't EAN/UPC", () => {
    expect(barcodeProblem("SUP-4471-A")).toBeNull();
    expect(barcodeProblem("12345")).toBeNull(); // not a GTIN length
    expect(barcodeProblem("abc")).toMatch(/4–64/);
    expect(barcodeProblem("has space")).toMatch(/4–64/);
  });
});

describe("category tree", () => {
  it("flattens in display order with paths and depth", () => {
    const flat = flattenCategories([
      {
        id: "a",
        name: "Beverages",
        slug: "beverages",
        isActive: true,
        sortOrder: 0,
        children: [
          {
            id: "b",
            name: "Soft drinks",
            slug: "soft",
            isActive: true,
            sortOrder: 0,
            children: [],
          },
        ],
      },
      { id: "c", name: "Dairy", slug: "dairy", isActive: false, sortOrder: 1, children: [] },
    ]);
    expect(flat.map((c) => [c.id, c.path, c.depth])).toEqual([
      ["a", "Beverages", 0],
      ["b", "Beverages › Soft drinks", 1],
      ["c", "Dairy", 0],
    ]);
  });
});

describe("product form rules", () => {
  const valid = {
    ...EMPTY_PRODUCT,
    name: "Milk 1L",
    categoryId: "cat",
    unitId: "unit",
    sellingPrice: "65",
  };

  it("requires the essentials and pairs wholesale fields", () => {
    const r = productSchema.safeParse(EMPTY_PRODUCT);
    const paths = r.error?.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["name", "categoryId", "unitId", "sellingPrice"]));

    const half = productSchema.safeParse({ ...valid, wholesalePrice: "50" });
    expect(half.error?.issues[0]).toMatchObject({ path: ["wholesaleMinQty"] });
    expect(
      productSchema.safeParse({ ...valid, wholesalePrice: "50", wholesaleMinQty: "12" }).success,
    ).toBe(true);
  });

  it("builds a lean create body", () => {
    expect(valuesToInput({ ...valid, generateBarcode: true })).toEqual({
      name: "Milk 1L",
      generateBarcode: true,
      categoryId: "cat",
      unitId: "unit",
      sellingPrice: "65",
      trackExpiry: false,
      trackBatches: false,
      isActive: true,
    });
    expect(valuesToInput({ ...valid, taxCategoryId: "none" })).not.toHaveProperty("taxCategoryId"); // null dropped on create
  });

  it("sends only changed fields on update, keeping wholesale fields together", () => {
    const values = { ...valid, wholesalePrice: "", wholesaleMinQty: "", taxCategoryId: "none" };
    expect(valuesToInput(values, new Set(["wholesalePrice"]))).toEqual({
      wholesalePrice: null,
      wholesaleMinQty: null,
    });
    expect(valuesToInput(values, new Set(["taxCategoryId"]))).toEqual({ taxCategoryId: null });
    expect(valuesToInput({ ...valid, brandId: "none" }, new Set(["brandId", "name"]))).toEqual({
      brandId: null,
      name: "Milk 1L",
    });
  });
});

describe("CSV import dialog", () => {
  it("checks the file first, lists row errors, then imports", async () => {
    signIn(["products:import"]);
    const calls: Array<{ url: URL; body: string; type: string }> = [];
    let attempt = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init: RequestInit) => {
        const url = new URL(input, "http://localhost");
        calls.push({
          url,
          body: String(init.body),
          type: (init.headers as Record<string, string>)["Content-Type"],
        });
        attempt += 1;
        const json = (status: number, body: unknown) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { "content-type": "application/json" },
          });
        if (attempt === 1) {
          return json(422, {
            success: false,
            error: {
              code: "IMPORT_VALIDATION_FAILED",
              message: "Import has 1 error(s); nothing was saved",
              details: {
                errors: [{ row: 2, field: "sellingPrice", message: "Amount must be a number" }],
              },
            },
          });
        }
        const dryRun = url.searchParams.get("dryRun") === "true";
        return json(dryRun ? 200 : 201, {
          success: true,
          message: "OK",
          data: {
            dryRun,
            totalRows: 1,
            created: 1,
            updated: 0,
            categoriesCreated: ["Bakery"],
            brandsCreated: [],
          },
        });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<ImportProductsDialog open onOpenChange={() => {}} />);

    const file = new File(["sku,name,sellingPrice\nB1,Bread,abc"], "products.csv", {
      type: "text/csv",
    });
    await user.upload(screen.getByLabelText(/choose a csv file/i), file);
    await screen.findByText("products.csv");
    await user.click(screen.getByRole("button", { name: /check file/i }));

    // Row errors are listed by row and column.
    expect(await screen.findByText("Amount must be a number")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: /problems found/i })).toHaveTextContent(
      "sellingPrice",
    );
    expect(calls[0].type).toBe("text/csv");
    expect(calls[0].url.searchParams.get("dryRun")).toBe("true");

    // Fixed file: check passes, then the real import runs.
    await user.click(screen.getByRole("button", { name: /check file/i }));
    expect(await screen.findByText(/nothing has been saved yet/i)).toBeInTheDocument();
    expect(screen.getByText(/new categories: Bakery/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /import 1 products/i }));
    await waitFor(() => expect(calls.at(-1)!.url.searchParams.get("dryRun")).toBe("false"));
    expect(calls.at(-1)!.url.searchParams.get("createMissing")).toBe("true");
  });
});
