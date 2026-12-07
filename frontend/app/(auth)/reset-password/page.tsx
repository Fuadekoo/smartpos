import type { Metadata } from "next";
import { Suspense } from "react";
import { ResetPasswordForm } from "./reset-password-form";

export const metadata: Metadata = { title: "Choose a new password" };

export default function ResetPasswordPage() {
  return (
    // The reset token comes from ?token=, known only at request time.
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}
