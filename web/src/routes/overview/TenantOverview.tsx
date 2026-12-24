import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {Bar, BarChart, CartesianGrid, XAxis, YAxis} from "recharts";
import {RiArrowLeftRightLine, RiExchangeDollarLine, RiHourglassLine, RiTeamLine, RiWebhookLine} from "@remixicon/react";
import {ChartContainer, ChartTooltip, type ChartConfig} from "@/components/ui/chart";
import {Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle} from "@/components/ui/item";
import {Amount} from "@/components/data/Amount";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {canCall, isExtensionOff, useMe} from "@/api/session";
import {readTimeZone} from "@/lib/dates";
import {formatAmount} from "@/lib/money";
import {translateAction} from "@/lib/actions";
import {readActorText} from "@/routes/audit/queries";
import {OwnLicenseNotice} from "./LicenseNotices";
import {Panel, PanelBody, StatCard} from "./OverviewParts";
import {
  type OverviewTransaction,
  overviewAssetsQuery,
  overviewEntriesQuery,
  overviewSubscriptionsQuery,
  overviewUsersQuery,
  pendingHoldsQuery,
  readMainAsset,
  readVolume,
  recentTransactionsQuery,
} from "./queries";

const windowDays = 30;
const dayMs = 86_400_000;

interface DayPoint {
  day: string;
  label: string;
  volume: number;
  minor: string;
  count: number;
}

function readDayKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {timeZone, year: "numeric", month: "2-digit", day: "2-digit"}).format(date);
}

// buildDays answers the volume and count of each of the last days, in the tenant's zone, oldest first.
function buildDays(transactions: OverviewTransaction[], asset: string, scale: number, now: Date): DayPoint[] {
  const timeZone = readTimeZone();
  const label = new Intl.DateTimeFormat("en", {timeZone, month: "short", day: "numeric"});
  const days = new Map<string, {label: string; minor: bigint; count: number}>();
  for (let offset = windowDays - 1; offset >= 0; offset--) {
    const date = new Date(now.getTime() - offset * dayMs);
    days.set(readDayKey(date, timeZone), {label: label.format(date), minor: 0n, count: 0});
  }
  for (const transaction of transactions) {
    const day = days.get(readDayKey(new Date(transaction.created_at), timeZone));
    if (!day) continue;
    day.minor += readVolume(transaction, asset);
    day.count += 1;
  }
  return [...days.entries()].map(([day, point]) => ({
    day,
    label: point.label,
    minor: point.minor.toString(),
    volume: Number(point.minor) / 10 ** scale,
    count: point.count,
  }));
}

const subscriptionTones: Record<string, Tone> = {active: "success", paused: "warning", disabled: "danger"};

// TenantOverview is the organization's day at a glance: the money that moved, what waits, who acted and whether the
// webhooks deliver, each block only when the session may read it.
export function TenantOverview() {
  const {t} = useTranslation();
  const me = useMe();
  const readsLedger = canCall(me, "kura.listTransactions") && canCall(me, "kura.listAssets");
  const readsHolds = canCall(me, "kura.listHolds") && canCall(me, "kura.listAssets");
  const readsUsers = canCall(me, "kagi.listUsers");
  const readsTrail = canCall(me, "kiroku.listEntries");
  const readsWebhooks = canCall(me, "nagare.listSubscriptions") && !isExtensionOff(me, "nagare");

  const transactions = useQuery({...recentTransactionsQuery, enabled: readsLedger});
  const assets = useQuery({...overviewAssetsQuery, enabled: readsLedger || readsHolds});
  const holds = useQuery({...pendingHoldsQuery, enabled: readsHolds});
  const users = useQuery({...overviewUsersQuery, enabled: readsUsers});

  const [now] = useState(() => new Date());
  const loaded = transactions.data?.data ?? [];
  const asset = readMainAsset(loaded) ?? assets.data?.data[0]?.code ?? "BRL";
  const scale = assets.data?.data.find((candidate) => candidate.code === asset)?.scale ?? 2;
  const days = buildDays(loaded, asset, scale, now);
  const since = now.getTime() - windowDays * dayMs;
  const inWindow = loaded.filter((transaction) => new Date(transaction.created_at).getTime() >= since);
  const volume = inWindow.reduce((sum, transaction) => sum + readVolume(transaction, asset), 0n);
  const partial = Boolean(transactions.data?.page.has_more);
  const today = days.at(-1)?.count ?? 0;

  const pending = holds.data?.data ?? [];
  const held = pending
    .filter((hold) => hold.asset === asset)
    .reduce((sum, hold) => sum + BigInt(hold.amount) - BigInt(hold.committed_amount ?? "0"), 0n);

  const people = users.data?.data ?? [];
  const withoutMfa = people.filter((person) => person.enabled && !person.mfa_enrolled).length;

  const showStats = readsLedger || readsHolds || readsUsers;

  return (
    <div className="grid gap-6">
      <OwnLicenseNotice />
      {showStats && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {readsLedger && (
            <StatCard
              label={t("overview.stats.volume", {days: windowDays})}
              icon={RiExchangeDollarLine}
              pending={transactions.isPending || assets.isPending}
              error={transactions.error ?? assets.error}
              value={formatAmount(volume.toString(), scale, asset)}
              hint={partial ? t("overview.stats.volumePartial", {count: loaded.length}) : asset}
            />
          )}
          {readsLedger && (
            <StatCard
              label={t("overview.stats.transactions", {days: windowDays})}
              icon={RiArrowLeftRightLine}
              pending={transactions.isPending}
              error={transactions.error}
              value={inWindow.length.toLocaleString("en")}
              hint={t("overview.stats.today", {count: today})}
            />
          )}
          {readsHolds && (
            <StatCard
              label={t("overview.stats.holds")}
              icon={RiHourglassLine}
              pending={holds.isPending || assets.isPending}
              error={holds.error ?? assets.error}
              value={pending.length.toLocaleString("en")}
              hint={t("overview.stats.held", {amount: formatAmount(held.toString(), scale, asset)})}
            />
          )}
          {readsUsers && (
            <StatCard
              label={t("overview.stats.people")}
              icon={RiTeamLine}
              pending={users.isPending}
              error={users.error}
              value={people.filter((person) => person.enabled).length.toLocaleString("en")}
              hint={withoutMfa > 0 ? t("overview.stats.withoutMfa", {count: withoutMfa}) : t("overview.stats.allMfa")}
            />
          )}
        </div>
      )}
      {(readsLedger || readsTrail) && (
        <div className="grid gap-4 lg:grid-cols-3">
          {readsLedger && (
            <Panel
              title={t("overview.volumeChart")}
              description={t("overview.volumeChartHint", {asset, days: windowDays})}
              className="lg:col-span-2"
              link={{label: t("overview.openLedgers"), to: "/ledger"}}
            >
              <PanelBody
                pending={transactions.isPending || assets.isPending}
                error={transactions.error ?? assets.error}
                onRetry={() => void transactions.refetch()}
                rows={5}
              >
                <VolumeChart days={days} asset={asset} scale={scale} />
              </PanelBody>
            </Panel>
          )}
          {readsTrail && <RecentActivity className={readsLedger ? undefined : "lg:col-span-3"} />}
        </div>
      )}
      {(readsLedger || readsWebhooks) && (
        <div className="grid gap-4 lg:grid-cols-3">
          {readsLedger && (
            <Panel
              title={t("overview.recentTransactions")}
              className="lg:col-span-2"
              link={{label: t("overview.openLedgers"), to: "/ledger"}}
            >
              <PanelBody
                pending={transactions.isPending}
                error={transactions.error}
                onRetry={() => void transactions.refetch()}
              >
                <RecentTransactions transactions={loaded.slice(0, 6)} asset={asset} scale={scale} />
              </PanelBody>
            </Panel>
          )}
          {readsWebhooks && <Webhooks className={readsLedger ? undefined : "lg:col-span-3"} />}
        </div>
      )}
    </div>
  );
}

function VolumeChart({days, asset, scale}: {days: DayPoint[]; asset: string; scale: number}) {
  const {t} = useTranslation();
  const config = {volume: {label: t("overview.volume"), color: "var(--primary)"}} satisfies ChartConfig;
  const compact = new Intl.NumberFormat("en", {notation: "compact", maximumFractionDigits: 1});
  if (days.every((day) => day.count === 0)) {
    return (
      <EmptyState
        icon={RiExchangeDollarLine}
        title={t("overview.noTransactions")}
        description={t("overview.noTransactionsHint")}
      />
    );
  }
  return (
    <ChartContainer
      config={config}
      className="aspect-auto h-full min-h-64 w-full flex-1"
      aria-label={t("overview.volumeChart")}
    >
      <BarChart data={days} margin={{left: 4, right: 4, top: 8}}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
        <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={(value: number) => compact.format(value)} />
        <ChartTooltip cursor={false} content={<VolumeTooltip scale={scale} asset={asset} />} />
        <Bar dataKey="volume" fill="var(--color-volume)" radius={[4, 4, 0, 0]} fillOpacity={0.9} />
      </BarChart>
    </ChartContainer>
  );
}

function isDayPoint(value: unknown): value is DayPoint {
  return typeof value === "object" && value !== null && "minor" in value && "count" in value && "label" in value;
}

// VolumeTooltip is the day under the pointer: its money in the asset's currency and how many transactions moved it.
function VolumeTooltip({
  active,
  payload,
  scale,
  asset,
}: {
  active?: boolean;
  payload?: readonly {payload?: unknown}[];
  scale: number;
  asset: string;
}) {
  const {t} = useTranslation();
  const point = payload?.[0]?.payload;
  if (!active || !isDayPoint(point)) return null;
  return (
    <div className="grid min-w-44 gap-1.5 rounded-lg border bg-background px-2.5 py-1.5 text-xs shadow-xl">
      <span className="font-medium">{point.label}</span>
      <span className="flex justify-between gap-4">
        <span className="text-muted-foreground">{t("overview.volume")}</span>
        <span className="font-mono tabular-nums">{formatAmount(point.minor, scale, asset)}</span>
      </span>
      <span className="flex justify-between gap-4">
        <span className="text-muted-foreground">{t("overview.transactionsLabel")}</span>
        <span className="font-mono tabular-nums">{point.count}</span>
      </span>
    </div>
  );
}

function RecentTransactions({
  transactions,
  asset,
  scale,
}: {
  transactions: OverviewTransaction[];
  asset: string;
  scale: number;
}) {
  const {t} = useTranslation();
  if (transactions.length === 0) {
    return <EmptyState icon={RiArrowLeftRightLine} title={t("overview.noTransactions")} />;
  }
  return (
    <ItemGroup className="-mx-2 gap-0">
      {transactions.map((transaction) => {
        const moved = readVolume(transaction, asset);
        const shown = moved > 0n ? moved : 0n;
        return (
          <Item
            key={transaction.id}
            size="xs"
            render={<Link to="/ledger/transactions/$transactionId" params={{transactionId: transaction.id}} />}
          >
            <ItemContent className="min-w-0">
              <ItemTitle className="block w-full truncate">
                {transaction.description || t("overview.untitledTransaction")}
              </ItemTitle>
              <ItemDescription className="flex items-center gap-1.5 text-xs">
                {transaction.route_code && <code className="font-mono">{transaction.route_code}</code>}
                {transaction.route_code && <span aria-hidden>·</span>}
                <DateTime value={transaction.created_at} format="relative" />
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              {shown > 0n ? (
                <Amount minor={shown.toString()} scale={scale} asset={asset} />
              ) : (
                <span className="text-xs text-muted-foreground">{t(`overview.types.${transaction.type}`)}</span>
              )}
            </ItemActions>
          </Item>
        );
      })}
    </ItemGroup>
  );
}

function RecentActivity({className}: {className?: string}) {
  const {t} = useTranslation();
  const {t: ta} = useTranslation("audit");
  const me = useMe();
  const entries = useQuery(overviewEntriesQuery);
  const list = entries.data?.data ?? [];
  return (
    <Panel
      title={t("overview.recentActivity")}
      description={
        isExtensionOff(me, "kiroku") && (
          <>
            {t("overview.trailOff")}{" "}
            {canCall(me, "kanri.getOwnTenant") && (
              <Link to="/extensions" className="link">
                {t("overview.openExtensions")}
              </Link>
            )}
          </>
        )
      }
      className={className}
      link={{label: t("overview.openTrail"), to: "/audit"}}
    >
      <PanelBody pending={entries.isPending} error={entries.error} onRetry={() => void entries.refetch()} rows={6}>
        {list.length === 0 ? (
          <EmptyState title={t("overview.noActivity")} />
        ) : (
          <ItemGroup className="-mx-2 gap-0">
            {list.map((entry) => (
              <Item
                key={entry.id}
                size="xs"
                render={<Link to="/audit/entries/$entryId" params={{entryId: entry.id}} />}
              >
                <span
                  aria-hidden
                  className={
                    entry.result === "failure"
                      ? "size-1.5 shrink-0 rounded-full bg-destructive"
                      : "size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
                  }
                />
                <ItemContent className="min-w-0">
                  <ItemTitle className="block w-full truncate">{translateAction(ta, entry.action)}</ItemTitle>
                  <ItemDescription className="truncate text-xs">{readActorText(ta, entry)}</ItemDescription>
                </ItemContent>
                <ItemActions className="text-xs text-muted-foreground">
                  <DateTime value={entry.occurred_at} format="relative" />
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </PanelBody>
    </Panel>
  );
}

function Webhooks({className}: {className?: string}) {
  const {t} = useTranslation();
  const subscriptions = useQuery(overviewSubscriptionsQuery);
  const list = subscriptions.data?.data ?? [];
  const active = list.filter((subscription) => subscription.status === "active").length;
  return (
    <Panel
      title={t("overview.webhooks")}
      description={list.length > 0 ? t("overview.webhooksActive", {active, total: list.length}) : undefined}
      className={className}
      link={{label: t("overview.openWebhooks"), to: "/events/subscriptions"}}
    >
      <PanelBody
        pending={subscriptions.isPending}
        error={subscriptions.error}
        onRetry={() => void subscriptions.refetch()}
      >
        {list.length === 0 ? (
          <EmptyState icon={RiWebhookLine} title={t("overview.noWebhooks")} />
        ) : (
          <ItemGroup className="-mx-2 gap-0">
            {list.slice(0, 6).map((subscription) => (
              <Item
                key={subscription.id}
                size="xs"
                render={<Link to="/events/subscriptions/$subscriptionId" params={{subscriptionId: subscription.id}} />}
              >
                <ItemContent className="min-w-0">
                  <ItemTitle className="block w-full truncate">
                    {subscription.description || readHost(subscription.url)}
                  </ItemTitle>
                  <ItemDescription className="truncate font-mono text-xs">{readHost(subscription.url)}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <StatusBadge tone={subscriptionTones[subscription.status] ?? "neutral"}>
                    {t(`overview.subscriptionStatus.${subscription.status}`)}
                  </StatusBadge>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </PanelBody>
    </Panel>
  );
}

function readHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
