import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {Copy, Plus} from "lucide-react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {PendingButton} from "@/components/PendingButton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/Shell";
import {Field, formatDate} from "@/components/Field";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ScopePicker} from "./AccessPicker";
import {appsQuery} from "./queries";

export function AppsPage() {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const me = useMe();
  const {tenant} = useParams({strict: false});
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(appsQuery);
  const apps = data?.pages.flatMap((page) => page.data ?? []) ?? [];

  return (
    <>
      <PageHeader
        title={t("apps.title")}
        subtitle={t("apps.subtitle")}
        actions={canCall(me, "kagi.createApp") ? <CreateAppDialog /> : undefined}
      />
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("apps.name")}</TableHead>
              <TableHead>{t("apps.clientId")}</TableHead>
              <TableHead>{t("apps.scopes")}</TableHead>
              <TableHead>{t("apps.createdAt")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {apps.map((app) => (
              <TableRow key={app.app_id}>
                <TableCell>
                  <Link
                    to="/t/$tenant/org/apps/$appId"
                    params={{tenant: tenant ?? me.tenant_id, appId: app.app_id}}
                    className="font-medium hover:underline"
                  >
                    {app.name}
                  </Link>
                </TableCell>
                <TableCell className="font-mono text-xs">{app.client_id}</TableCell>
                <TableCell className="text-xs">{(app.scopes ?? []).length}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{formatDate(app.created_at)}</TableCell>
              </TableRow>
            ))}
            {apps.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="text-center text-muted-foreground">
                  {tc("states.empty")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      )}
      {hasNextPage && (
        <div className="mt-4 flex justify-center">
          <PendingButton variant="outline" pending={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {tc("actions.loadMore")}
          </PendingButton>
        </div>
      )}
    </>
  );
}

function buildAppSchema(t: TFunction<"org">) {
  return z.object({
    name: z.string().trim().min(1, t("validation.required")),
    scopes: z.array(z.string()),
  });
}

type AppForm = z.infer<ReturnType<typeof buildAppSchema>>;

function CreateAppDialog() {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState("");
  const queryClient = useQueryClient();
  const form = useForm<AppForm>({resolver: zodResolver(buildAppSchema(t)), defaultValues: {name: "", scopes: []}});
  const create = useMutation({
    mutationFn: (body: AppForm) => readData(kagi.POST("/v1/apps", {body})),
    onSuccess: async (created) => {
      setSecret(created.client_secret);
      form.reset();
      await queryClient.invalidateQueries({queryKey: ["kagi", "apps"]});
    },
    onError: (error) => notifyProblem(error, tc),
  });
  const close = (next: boolean) => {
    setOpen(next);
    if (!next) setSecret("");
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogTrigger asChild>
        <Button>
          <Plus />
          {t("apps.new")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        {secret ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("apps.secretTitle")}</DialogTitle>
              <DialogDescription>{t("apps.secretOnce")}</DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <Input readOnly value={secret} className="font-mono text-xs" aria-label={t("apps.secretTitle")} />
              <Button
                variant="outline"
                aria-label={tc("actions.copy")}
                onClick={() =>
                  void navigator.clipboard.writeText(secret).then(() => toast.success(tc("actions.copied")))
                }
              >
                <Copy />
              </Button>
            </div>
            <DialogFooter>
              <Button onClick={() => close(false)}>{tc("actions.back")}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t("apps.new")}</DialogTitle>
            </DialogHeader>
            <form
              className="grid gap-4"
              onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
              noValidate
            >
              <Field id="name" label={t("apps.name")} error={form.formState.errors.name?.message}>
                <Input id="name" {...form.register("name")} />
              </Field>
              <Field id="scopes" label={t("apps.scopes")}>
                <Controller
                  control={form.control}
                  name="scopes"
                  render={({field}) => <ScopePicker value={field.value} onChange={field.onChange} />}
                />
              </Field>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => close(false)}>
                  {tc("actions.cancel")}
                </Button>
                <PendingButton type="submit" pending={create.isPending}>
                  {tc("actions.create")}
                </PendingButton>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
