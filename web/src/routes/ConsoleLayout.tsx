import {Outlet} from "@tanstack/react-router";
import {AppShell} from "@/components/layout/AppShell";
import {AdminsNotice} from "@/routes/settings/AdminsNotice";
import {RecoveryNotice} from "@/routes/settings/RecoveryNotice";

// ConsoleLayout opens the console of the session's tenant.
export function ConsoleLayout() {
  return (
    <AppShell>
      <RecoveryNotice />
      <AdminsNotice />
      <Outlet />
    </AppShell>
  );
}
