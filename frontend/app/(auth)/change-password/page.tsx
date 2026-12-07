import type { Metadata } from "next";
import { AuthGate } from "@/components/auth/auth-gate";
import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = { title: "Change password" };

export default function ChangePasswordPage() {
  return (
    <AuthGate allowPasswordChange>
      <ChangePasswordForm />
    </AuthGate>
  );
}
