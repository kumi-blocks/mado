import {Outlet} from "@tanstack/react-router";
import {AppShell} from "@/components/layout/AppShell";

// ConsoleLayout opens the console of the session's tenant.
export function ConsoleLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
