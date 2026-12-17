import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {ShieldCheckIcon} from "lucide-react";
import {toast} from "sonner";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Switch} from "@/components/ui/switch";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {Tabs, TabsContent, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {PageHeader} from "@/components/layout/Shell";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {EmptyRow, LoadMore} from "@/components/LoadMore";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kura} from "@/api/client";
import {buildStepUpURL, goTo, readCurrentPath} from "@/api/navigation";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {accountsQuery, ledgerQuery, transactionsQuery} from "./queries";
import {TransactionDialog} from "./TransactionDialog";
import {showCreated} from "@/lib/projection";

export function LedgerPage() {
  const {t} = useTranslation("ledger");
  const {ledgerId} = useParams({from: "/t/$tenant/ledger/$ledgerId"});
  const {data: ledger, error, isPending} = useQuery(ledgerQuery(ledgerId));
  if (isPending) return <Skeleton className="h-64 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  return (
    <>
      <PageHeader title={ledger.name} subtitle={ledger.timezone} />
      <Tabs defaultValue="accounts">
        <TabsList>
          <TabsTrigger value="accounts">{t("accounts.title")}</TabsTrigger>
          <TabsTrigger value="transactions">{t("transactions.title")}</TabsTrigger>
        </TabsList>
        <TabsContent value="accounts">
          <AccountsTab ledgerId={ledgerId} />
        </TabsContent>
        <TabsContent value="transactions">
          <TransactionsTab ledgerId={ledgerId} />
        </TabsContent>
      </Tabs>
    </>
  );
}

function AccountsTab({ledgerId}: {ledgerId: string}) {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const {tenant} = useParams({from: "/t/$tenant"});
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    accountsQuery(ledgerId),
  );
  const accounts = data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <div className="grid gap-4 pt-2">
      <div className="flex justify-end">
        {canCall(me, "kura.createAccount") && <CreateAccountDialog ledgerId={ledgerId} />}
      </div>
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("accounts.name")}</TableHead>
              <TableHead>{t("accounts.alias")}</TableHead>
              <TableHead>{t("accounts.normalSide")}</TableHead>
              <TableHead>{t("accounts.status")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.map((account) => (
              <TableRow key={account.id}>
                <TableCell>
                  <Link
                    to="/t/$tenant/ledger/accounts/$accountId"
                    params={{tenant, accountId: account.id}}
                    className="font-medium hover:underline"
                  >
                    {account.name}
                  </Link>
                </TableCell>
                <TableCell className="font-mono text-xs">{account.alias}</TableCell>
                <TableCell>{t(`accounts.${account.normal_side}`)}</TableCell>
                <TableCell>
                  <Badge variant={account.status === "active" ? "secondary" : "outline"}>
                    {t(`accounts.${account.status}`)}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
            {accounts.length === 0 && <EmptyRow columns={4} />}
          </TableBody>
        </Table>
      )}
      <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
    </div>
  );
}

function CreateAccountDialog({ledgerId}: {ledgerId: string}) {
  const {t} = useTranslation("ledger");
  const {t: tv} = useTranslation("org");
  const {t: tc} = useTranslation();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [name, setName] = useState("");
  const [alias, setAlias] = useState("");
  const [normalSide, setNormalSide] = useState<"debit" | "credit">("debit");
  const [allowOverdraft, setAllowOverdraft] = useState(false);
  const [missing, setMissing] = useState(false);
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: () =>
      readData(
        kura.POST("/kura/v1/accounts", {
          params: {header: {"Idempotency-Key": key}},
          body: {
            ledger_id: ledgerId,
            name: name.trim(),
            alias: alias.trim(),
            normal_side: normalSide,
            allow_overdraft: allowOverdraft,
          },
        }),
      ),
    onSuccess: (account) => {
      toast.success(t("accounts.created", {name: account.name}));
      setOpen(false);
      setName("");
      setAlias("");
      renewKey();
      showCreated(queryClient, ["kura", "accounts", {ledgerId}], account, ["kura", "accounts", account.id]);
    },
    onError: (error) => notifyProblem(error, tc),
  });

  return (
    <FormDialog
      label={t("accounts.new")}
      open={open}
      onOpenChange={setOpen}
      pending={create.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        const empty = !name.trim() || !alias.trim();
        setMissing(empty);
        if (!empty) create.mutate();
      }}
    >
      <Field
        id="account-name"
        label={t("accounts.name")}
        error={missing && !name.trim() ? tv("validation.required") : undefined}
      >
        <Input id="account-name" value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field
        id="account-alias"
        label={t("accounts.alias")}
        error={missing && !alias.trim() ? tv("validation.required") : undefined}
      >
        <Input
          id="account-alias"
          placeholder={t("accounts.aliasHint")}
          value={alias}
          onChange={(event) => setAlias(event.target.value)}
        />
      </Field>
      <Field id="account-side" label={t("accounts.normalSide")}>
        <Select value={normalSide} onValueChange={(side) => setNormalSide(side === "credit" ? "credit" : "debit")}>
          <SelectTrigger id="account-side" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="debit">{t("accounts.debit")}</SelectItem>
            <SelectItem value="credit">{t("accounts.credit")}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <div className="flex items-center gap-2">
        <Switch id="account-overdraft" checked={allowOverdraft} onCheckedChange={setAllowOverdraft} />
        <Label htmlFor="account-overdraft">{t("accounts.allowOverdraft")}</Label>
      </div>
    </FormDialog>
  );
}

function TransactionsTab({ledgerId}: {ledgerId: string}) {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const {tenant} = useParams({from: "/t/$tenant"});
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    transactionsQuery(ledgerId),
  );
  const transactions = data?.pages.flatMap((page) => page.data) ?? [];
  let action = null;
  if (canCall(me, "kura.createTransaction")) {
    action = <TransactionDialog ledgerId={ledgerId} />;
  } else if (!me.mfa) {
    action = (
      <Button variant="outline" onClick={() => goTo(buildStepUpURL(readCurrentPath()))}>
        <ShieldCheckIcon />
        {t("transactions.stepUp")}
      </Button>
    );
  }
  return (
    <div className="grid gap-4 pt-2">
      <div className="flex justify-end">{action}</div>
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("transactions.createdAt")}</TableHead>
              <TableHead>{t("transactions.type")}</TableHead>
              <TableHead>{t("transactions.description")}</TableHead>
              <TableHead>{t("transactions.entries")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {transactions.map((transaction) => (
              <TableRow key={transaction.id}>
                <TableCell>
                  <Link
                    to="/t/$tenant/ledger/transactions/$transactionId"
                    params={{tenant, transactionId: transaction.id}}
                    className="font-medium hover:underline"
                  >
                    {formatDate(transaction.created_at)}
                  </Link>
                </TableCell>
                <TableCell>{t(`transactions.${transaction.type}`)}</TableCell>
                <TableCell>{transaction.description}</TableCell>
                <TableCell>{transaction.entries.length}</TableCell>
              </TableRow>
            ))}
            {transactions.length === 0 && <EmptyRow columns={4} />}
          </TableBody>
        </Table>
      )}
      <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
    </div>
  );
}
