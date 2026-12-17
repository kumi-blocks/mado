import {Outlet, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Shell} from "@/components/layout/Shell";
import {useMe} from "@/api/session";
import {buildLoginURL, goTo, readCurrentPath} from "@/api/navigation";

// TenantLayout opens the console of the tenant in the URL; a session of another tenant does not see it.
export function TenantLayout() {
  const {t} = useTranslation();
  const me = useMe();
  const {tenant} = useParams({from: "/t/$tenant"});
  if (me.tenant_id !== tenant) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>{t("session.otherTenant")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm">
            <p>{t("session.otherTenantDetail", {tenant})}</p>
            <Button onClick={() => goTo(buildLoginURL(tenant, readCurrentPath()))}>{t("session.signInHere")}</Button>
          </CardContent>
        </Card>
      </div>
    );
  }
  return (
    <Shell>
      <Outlet />
    </Shell>
  );
}
