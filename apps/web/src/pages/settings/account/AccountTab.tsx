import React from "react";
import { useAuthStore } from "@/store/auth.store";
import { SecurityCredentialsForm } from "./components/SecurityCredentialsForm";
import { TwoFactorAuthForm } from "./components/TwoFactorAuthForm";
import { GlobalSshKeyForm } from "./components/GlobalSshKeyForm";
import { ActiveSessionsPanel } from "./components/ActiveSessionsPanel";

export function AccountTab() {
  const isAdmin = useAuthStore(
    (s) => s.user?.roles?.includes("admin") ?? false,
  );

  return (
    <div className="space-y-6 w-full">
      <SecurityCredentialsForm />
      <TwoFactorAuthForm />
      <ActiveSessionsPanel />
      {isAdmin && <GlobalSshKeyForm />}
    </div>
  );
}
