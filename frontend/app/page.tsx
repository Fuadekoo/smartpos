import { AuthGate } from "@/components/auth/auth-gate";
import { HomeRedirect } from "@/components/auth/home-redirect";

export default function Home() {
  return (
    <AuthGate>
      <HomeRedirect />
    </AuthGate>
  );
}
