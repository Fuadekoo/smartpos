import { CircleAlert, CircleCheck } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** Form-level message (not tied to one field). */
export function FormAlert({
  message,
  title,
  variant = "error",
}: {
  message?: string | null;
  title?: string;
  variant?: "error" | "success";
}) {
  if (!message) return null;
  return (
    <Alert variant={variant === "error" ? "destructive" : "default"} role="alert">
      {variant === "error" ? <CircleAlert /> : <CircleCheck />}
      {title && <AlertTitle>{title}</AlertTitle>}
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
