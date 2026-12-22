import {useState} from "react";
import {useInfiniteQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiGroupLine} from "@remixicon/react";
import {canCall, useMe} from "@/api/session";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {usersQuery} from "@/routes/org/queries";

const SEEN_KEY = "mado.admins-seen";

function readSeen(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

// AdminsNotice shows an administrator, on their first access, who else administers the organization (ADR 42 section 5).
// This browser keeps that they saw it.
export function AdminsNotice() {
  const {t} = useTranslation("settings");
  const me = useMe();
  const [seen, setSeen] = useState(() => readSeen().includes(me.user.subject));
  const offered =
    !seen && me.area === "tenant" && canCall(me, "kagi.saveRecoveryContact") && canCall(me, "kagi.listUsers");
  const {data} = useInfiniteQuery({...usersQuery, enabled: offered});
  if (!offered) return null;
  const others = (data?.pages.flatMap((page) => page.data ?? []) ?? []).filter(
    (user) => user.enabled && user.user_id !== me.user.subject && user.profiles?.includes("tenant-admin"),
  );
  if (others.length === 0) return null;
  const dismiss = () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...readSeen(), me.user.subject].slice(-20)));
    setSeen(true);
  };
  return (
    <Alert className="mb-6" data-testid="admins-notice">
      <RiGroupLine />
      <AlertTitle>{t("recovery.adminsTitle")}</AlertTitle>
      <AlertDescription className="grid gap-3">
        <p>{t("recovery.admins", {names: others.map((user) => user.display_name || user.username).join(", ")})}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={dismiss}>
            {t("recovery.adminsSeen")}
          </Button>
          <Button variant="ghost" nativeButton={false} render={<Link to="/org/users" />}>
            {t("recovery.adminsReview")}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
