import {Outlet} from "@tanstack/react-router";
import {Shell} from "@/components/layout/Shell";

// ConsoleLayout opens the console of the session's tenant.
export function ConsoleLayout() {
  return (
    <Shell>
      <Outlet />
    </Shell>
  );
}
