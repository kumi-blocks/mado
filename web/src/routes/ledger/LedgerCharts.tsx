import {useTranslation} from "react-i18next";
import {Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis} from "recharts";
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent} from "@/components/ui/chart";
import {formatDay} from "@/lib/dates";
import {formatAmount} from "@/lib/money";
import type {StatementEntry, Transaction} from "./queries";

const compact = new Intl.NumberFormat("en", {notation: "compact", maximumFractionDigits: 1});

function readDayLabel(label: unknown): string {
  return typeof label === "string" ? formatDay(label) : "";
}

function readTick(value: string): string {
  return new Intl.DateTimeFormat("en", {month: "short", day: "numeric"}).format(new Date(value));
}

// BalanceChart draws the balance after each loaded statement entry, oldest first.
export function BalanceChart({entries, scale, asset}: {entries: StatementEntry[]; scale: number; asset: string}) {
  const {t} = useTranslation("ledger");
  const points = entries
    .toSorted((a, b) => a.created_at.localeCompare(b.created_at))
    .map((entry) => ({at: entry.created_at, balance: Number(entry.balance_after) / 10 ** scale}));
  if (points.length < 2) return null;
  const config = {balance: {label: t("charts.balance"), color: "var(--primary)"}} satisfies ChartConfig;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("charts.balanceTitle")}</CardTitle>
        <CardDescription>{t("charts.balanceHint", {count: points.length})}</CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer config={config} className="aspect-auto h-48 w-full">
          <AreaChart data={points} margin={{left: 4, right: 4, top: 4}}>
            <defs>
              <linearGradient id="balance-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--color-balance)" stopOpacity={0.25} />
                <stop offset="95%" stopColor="var(--color-balance)" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="at"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={40}
              tickFormatter={readTick}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={48}
              tickFormatter={(value: number) => compact.format(value)}
            />
            <ChartTooltip
              cursor={false}
              content={
                <ChartTooltipContent
                  indicator="line"
                  labelFormatter={readDayLabel}
                  formatter={(value) =>
                    typeof value === "number" ? formatAmount(String(Math.round(value * 10 ** scale)), scale, asset) : ""
                  }
                />
              }
            />
            <Area
              dataKey="balance"
              type="stepAfter"
              stroke="var(--color-balance)"
              strokeWidth={2}
              fill="url(#balance-fill)"
            />
          </AreaChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

function readDayKey(value: string): string {
  const date = new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).toISOString();
}

// VolumeChart counts the loaded transactions of a ledger per day.
export function VolumeChart({transactions}: {transactions: Transaction[]}) {
  const {t} = useTranslation("ledger");
  const counts = new Map<string, number>();
  for (const transaction of transactions) {
    const day = readDayKey(transaction.created_at);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const days = [...counts.keys()].toSorted();
  if (days.length < 2) return null;
  const points: {day: string; count: number}[] = [];
  for (let day = new Date(days[0]); day <= new Date(days.at(-1) ?? days[0]); day.setDate(day.getDate() + 1)) {
    const key = day.toISOString();
    points.push({day: key, count: counts.get(key) ?? 0});
  }
  const config = {count: {label: t("charts.transactions"), color: "var(--primary)"}} satisfies ChartConfig;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("charts.volumeTitle")}</CardTitle>
        <CardDescription>{t("charts.volumeHint", {count: transactions.length})}</CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer config={config} className="aspect-auto h-40 w-full">
          <BarChart data={points} margin={{left: 4, right: 4, top: 4}}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="day"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={32}
              tickFormatter={readTick}
            />
            <YAxis tickLine={false} axisLine={false} width={28} allowDecimals={false} />
            <ChartTooltip cursor={false} content={<ChartTooltipContent labelFormatter={readDayLabel} />} />
            <Bar dataKey="count" fill="var(--color-count)" radius={3} />
          </BarChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}
