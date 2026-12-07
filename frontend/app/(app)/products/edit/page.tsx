import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/auth/require-permission";
import { FullPageLoader } from "@/components/layout/full-page-loader";
import { ProductEditor } from "./product-editor";

export const metadata: Metadata = { title: "Product" };

export default function ProductEditPage() {
  return (
    <RequirePermission anyOf={["products:view"]}>
      <Suspense fallback={<FullPageLoader />}>
        <ProductEditor />
      </Suspense>
    </RequirePermission>
  );
}
