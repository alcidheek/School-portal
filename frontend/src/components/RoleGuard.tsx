
import { useEffect, useState } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { resultRequest } from "../services/resultService.ts";

type UserRole = "ADMIN" | "TEACHER" | "STUDENT";
type GuardState = "loading" | "allowed" | "forbidden";

type RoleGuardProps = {
  role: UserRole;
};

export default function RoleGuard({ role }: RoleGuardProps) {
  const [state, setState] = useState<GuardState>("loading");

  useEffect(() => {
    let active = true;

    // Verify the authenticated user's role from the backend.
    async function verifyAccount() {
      setState("loading");

      try {
        const account = await resultRequest<{ role: string }>("me");

        if (!active) return;

        if (account.role === role) {
          setState("allowed");
        } else {
          setState("forbidden");
        }
      } catch {
        if (!active) return;

        setState("forbidden");
      }
    }

    void verifyAccount();

    return () => {
      active = false;
    };
  }, [role]);

  if (state === "loading") {
    return (
      <p role="status">
        Checking your account…
      </p>
    );
  }

  if (state === "forbidden") {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}
