import type { Metadata } from "next";
import { RequirePermission } from "@/components/auth/require-permission";
import { PosView } from "./pos-view";

export const metadata: Metadata = { title: "Point of sale" };

export default function PosPage() {
  return (
    <RequirePermission anyOf={["pos:sell"]}>
      <PosView />
    </RequirePermission>
  );
}
