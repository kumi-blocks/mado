import {useState} from "react";
import {useTranslation} from "react-i18next";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {Field} from "@/components/Field";
import {buildLoginURL, goTo} from "@/api/navigation";

export const LAST_TENANT_COOKIE = "mado_last_tenant";

export function readLastTenant(cookies: string): string {
  for (const part of cookies.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === LAST_TENANT_COOKIE) {
      return decodeURIComponent(value.join("="));
    }
  }
  return "";
}

// LandingPage is the console's root: there is no tenant in the URL yet, so it asks which one to sign in to.
export function LandingPage() {
  const {t} = useTranslation();
  const last = readLastTenant(document.cookie);
  const [tenant, setTenant] = useState("");
  const loginError = new URLSearchParams(window.location.search).get("login_error");

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{t("landing.title")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          {loginError && (
            <Alert variant="destructive">
              <AlertDescription>{t("landing.loginError")}</AlertDescription>
            </Alert>
          )}
          {last && (
            <Button className="h-auto flex-col items-start gap-0.5 py-2" onClick={() => goTo(buildLoginURL(last))}>
              <span>{t("landing.last")}</span>
              <span className="max-w-full truncate font-mono text-xs font-normal opacity-80">{last}</span>
            </Button>
          )}
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (tenant.trim()) goTo(buildLoginURL(tenant.trim()));
            }}
          >
            <Field id="tenant" label={t("landing.tenant")}>
              <Input
                id="tenant"
                value={tenant}
                placeholder={t("landing.tenantHint")}
                onChange={(e) => setTenant(e.target.value)}
              />
            </Field>
            <Button type="submit" variant={last ? "outline" : "default"} disabled={!tenant.trim()}>
              {t("landing.continue")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
