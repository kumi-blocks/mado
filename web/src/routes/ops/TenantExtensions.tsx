import {useTranslation} from "react-i18next";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {Section} from "@/components/data/Section";
import {formatTime} from "@/lib/dates";
import {ExtensionState} from "@/routes/extensions/ExtensionsPage";
import {translateExtension} from "@/routes/extensions/names";
import type {Tenant} from "./queries";

// TenantExtensions shows the operator what the customer turned on. The operator never turns one: Kumi could otherwise
// switch off a customer's audit trail (ADR 41).
export function TenantExtensions({tenant}: {tenant: Tenant}) {
  const {t} = useTranslation("ops");
  const {t: te} = useTranslation("extensions");
  const extensions = Object.values(tenant.extensions).toSorted((a, b) => a.name.localeCompare(b.name));
  if (extensions.length === 0) return null;
  return (
    <Section
      title={t("tenants.extensions")}
      description={tenant.kind === "saas" ? t("tenants.extensionsHint") : t("tenants.extensionsOwnHint")}
    >
      <div className="overflow-hidden rounded-lg border bg-card">
        <Table aria-label={t("tenants.extensions")}>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="pl-4">{t("tenants.extension")}</TableHead>
              <TableHead>{t("plans.limits")}</TableHead>
              <TableHead className="pr-4 text-right">{t("licenses.state")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {extensions.map((extension) => (
              <TableRow key={extension.name}>
                <TableCell className="pl-4 font-medium">{translateExtension(te, extension.name)}</TableCell>
                <TableCell className="text-muted-foreground">
                  {Object.entries(extension.resource_limits)
                    .map(([name, value]) => `${value.toLocaleString("en")} ${name.replaceAll("_", " ")}`)
                    .join(", ") || t("plans.none")}
                </TableCell>
                <TableCell className="pr-4 text-right">
                  <span className="inline-flex flex-wrap items-center justify-end gap-2">
                    {extension.effective_at && (
                      <span className="text-xs text-muted-foreground">
                        {t(extension.desired ? "tenants.extensionOnAt" : "tenants.extensionOffAt", {
                          time: formatTime(extension.effective_at),
                        })}
                      </span>
                    )}
                    <ExtensionState extension={extension} />
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Section>
  );
}
