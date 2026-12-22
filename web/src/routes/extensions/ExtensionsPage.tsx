import {useEffect} from "react";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {
  RiFileHistoryLine,
  RiPuzzle2Line,
  RiTimeLine,
  RiWebhookLine,
  type RemixiconComponentType,
} from "@remixicon/react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {StatusBadge} from "@/components/data/StatusBadge";
import {PageHeader} from "@/components/layout/PageHeader";
import {ProblemAlert} from "@/components/ProblemAlert";
import {canCall, type Me, meQuery, useMe} from "@/api/session";
import {formatTime} from "@/lib/dates";
import {ExtensionLimits} from "./ExtensionLimits";
import {translateExtension} from "./names";
import {type Extension, ownTenantQuery} from "./queries";
import {SwitchExtensionDialog} from "./SwitchExtensionDialog";

const icons: Record<string, RemixiconComponentType | undefined> = {kiroku: RiFileHistoryLine, nagare: RiWebhookLine};

function sortByName<T extends {name: string}>(extensions: T[]): T[] {
  return extensions.toSorted((a, b) => a.name.localeCompare(b.name));
}

// ExtensionsPage is where the customer turns Kiroku and Nagare on and off (ADR 41). Where the customer runs its own
// installation there is nothing to turn: installed is on.
export function ExtensionsPage() {
  const {t} = useTranslation("extensions");
  const me = useMe();
  const byoc = me.own_installation || me.tenant_kind === "byoc";
  return (
    <>
      <PageHeader title={t("title")} subtitle={byoc ? t("subtitleOwn") : t("subtitle")} />
      {me.own_installation ? <InstalledExtensions me={me} /> : <ContractedExtensions me={me} />}
    </>
  );
}

function InstalledExtensions({me}: {me: Me}) {
  const {t} = useTranslation("extensions");
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {sortByName(me.extensions ?? []).map(({name, installed}) => (
        <ExtensionCard
          key={name}
          name={name}
          badge={
            <StatusBadge tone={installed ? "success" : "neutral"}>
              {installed ? t("installed") : t("notInstalled")}
            </StatusBadge>
          }
        />
      ))}
    </div>
  );
}

// useSettledSwitch reads the tenant and the session again when a switch on its way takes effect.
function useSettledSwitch(extensions: Extension[], readAt: number) {
  const queryClient = useQueryClient();
  const next = Math.min(
    ...extensions.flatMap((extension) => (extension.effective_at ? [new Date(extension.effective_at).getTime()] : [])),
  );
  useEffect(() => {
    if (!Number.isFinite(next)) return undefined;
    const wait = Math.max(next - readAt, 0) + 2_000;
    const timer = window.setTimeout(() => {
      void queryClient.invalidateQueries({queryKey: ownTenantQuery.queryKey});
      void queryClient.invalidateQueries({queryKey: meQuery.queryKey});
    }, wait);
    return () => window.clearTimeout(timer);
  }, [next, readAt, queryClient]);
}

function ContractedExtensions({me}: {me: Me}) {
  const {t} = useTranslation("extensions");
  const {data: tenant, error, isPending, refetch, dataUpdatedAt} = useQuery(ownTenantQuery);
  const extensions = sortByName(Object.values(tenant?.extensions ?? {}));
  useSettledSwitch(extensions, dataUpdatedAt);
  if (isPending) {
    return (
      <div className="grid gap-4 lg:grid-cols-2" aria-busy>
        <Skeleton className="h-52 w-full" />
        <Skeleton className="h-52 w-full" />
      </div>
    );
  }
  if (error) return <ProblemAlert error={error} onRetry={() => void refetch()} />;
  const switchable = canCall(me, "kanri.switchExtension") && tenant.kind === "saas" && tenant.status === "active";
  return (
    <div className="grid gap-4">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {extensions.map((extension) => (
          <ExtensionCard
            key={extension.name}
            name={extension.name}
            badge={<ExtensionState extension={extension} />}
            extension={extension}
            switchable={switchable && !extension.always_on}
          />
        ))}
      </div>
      {!switchable && tenant.kind === "saas" && (
        <p className="text-sm text-muted-foreground">
          {tenant.status === "active" ? t("readOnly") : t("tenantNotActive")}
        </p>
      )}
    </div>
  );
}

export function ExtensionState({extension}: {extension: Extension}) {
  const {t} = useTranslation("extensions");
  if (extension.always_on) return <StatusBadge tone="success">{t("alwaysOn")}</StatusBadge>;
  return (
    <StatusBadge tone={extension.enabled ? "success" : "neutral"}>{extension.enabled ? t("on") : t("off")}</StatusBadge>
  );
}

interface ExtensionCardProps {
  name: string;
  badge: React.ReactNode;
  extension?: Extension;
  switchable?: boolean;
}

function ExtensionCard({name, badge, extension, switchable}: ExtensionCardProps) {
  const {t} = useTranslation("extensions");
  const Icon = icons[name] ?? RiPuzzle2Line;
  const off = extension && !extension.enabled && !extension.effective_at;
  const offState = off ? t(`offState.${name}`, {defaultValue: ""}) : "";
  const limits = Object.keys(extension?.resource_limits ?? {}).length > 0;
  return (
    <Card data-testid={`extension-${name}`}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base font-semibold">
          <Icon aria-hidden className="size-4 text-muted-foreground" />
          {translateExtension(t, name)}
        </CardTitle>
        <CardDescription>{t(`what.${name}`, {defaultValue: ""})}</CardDescription>
        <CardAction>{badge}</CardAction>
      </CardHeader>
      {extension && (limits || extension.effective_at || offState) && (
        <CardContent className="grid gap-4">
          {offState && <p className="text-sm">{offState}</p>}
          {limits && <ExtensionLimits limits={extension.resource_limits} />}
          {extension.effective_at && (
            <Alert>
              <RiTimeLine />
              <AlertDescription>
                {t(extension.desired ? "turnsOnAt" : "turnsOffAt", {time: formatTime(extension.effective_at)})}
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      )}
      {extension && switchable && (
        <CardFooter>
          <SwitchExtensionDialog key={String(extension.desired)} name={extension.name} enable={!extension.desired} />
        </CardFooter>
      )}
    </Card>
  );
}
