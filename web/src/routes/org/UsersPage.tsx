import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {Plus} from "lucide-react";
import {toast} from "sonner";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {PendingButton} from "@/components/PendingButton";
import {Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger} from "@/components/ui/dialog";
import {Input} from "@/components/ui/input";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/Shell";
import {Field, formatDate} from "@/components/Field";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ProfilePicker} from "./AccessPicker";
import {type User, usersQuery} from "./queries";

export function UserStatus({user}: {user: User}) {
  const {t} = useTranslation("org");
  if (!user.enabled) return <Badge variant="secondary">{t("team.disabled")}</Badge>;
  if (user.locked) return <Badge variant="destructive">{t("team.locked")}</Badge>;
  return <Badge variant="secondary">{t("team.enabled")}</Badge>;
}

export function UsersPage() {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const me = useMe();
  const {tenant} = useParams({strict: false});
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(usersQuery);
  const users = data?.pages.flatMap((page) => page.data ?? []) ?? [];

  return (
    <>
      <PageHeader
        title={t("team.title")}
        subtitle={t("team.subtitle")}
        actions={canCall(me, "kagi.createUser") ? <CreateUserDialog /> : undefined}
      />
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("team.username")}</TableHead>
              <TableHead>{t("team.displayName")}</TableHead>
              <TableHead>{t("team.profiles")}</TableHead>
              <TableHead>{t("team.mfa")}</TableHead>
              <TableHead>{t("team.status")}</TableHead>
              <TableHead>{t("team.createdAt")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((user) => (
              <TableRow key={user.user_id}>
                <TableCell>
                  <Link
                    to="/t/$tenant/org/users/$userId"
                    params={{tenant: tenant ?? me.tenant_id, userId: user.user_id}}
                    className="font-medium hover:underline"
                  >
                    {user.username}
                  </Link>
                </TableCell>
                <TableCell>{user.display_name}</TableCell>
                <TableCell className="text-xs">{(user.profiles ?? []).join(", ")}</TableCell>
                <TableCell>{user.mfa_enrolled ? t("team.mfaEnrolled") : t("team.mfaMissing")}</TableCell>
                <TableCell>
                  <UserStatus user={user} />
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">{formatDate(user.created_at)}</TableCell>
              </TableRow>
            ))}
            {users.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-muted-foreground">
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

function buildUserSchema(t: TFunction<"org">) {
  return z.object({
    username: z
      .string()
      .min(1, t("validation.required"))
      .regex(/^[A-Za-z0-9._-]+$/, t("validation.usernameFormat")),
    display_name: z.string(),
    email: z.union([z.literal(""), z.email(t("validation.email"))]),
    password: z.string().min(12, t("validation.passwordLength")),
    profiles: z.array(z.string()),
  });
}

type UserForm = z.infer<ReturnType<typeof buildUserSchema>>;

function CreateUserDialog() {
  const {t} = useTranslation("org");
  const {t: tc} = useTranslation();
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const form = useForm<UserForm>({
    resolver: zodResolver(buildUserSchema(t)),
    defaultValues: {username: "", display_name: "", email: "", password: "", profiles: []},
  });
  const create = useMutation({
    mutationFn: (body: UserForm) =>
      readData(
        kagi.POST("/v1/users", {
          body: {...body, email: body.email || undefined, display_name: body.display_name || undefined},
        }),
      ),
    onSuccess: async (user) => {
      toast.success(t("team.created", {username: user.username}));
      setOpen(false);
      form.reset();
      await queryClient.invalidateQueries({queryKey: ["kagi", "users"]});
    },
    onError: (error) => notifyProblem(error, tc),
  });
  const errors = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus />
          {t("team.new")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("team.new")}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
          noValidate
        >
          <Field id="username" label={t("team.username")} error={errors.username?.message}>
            <Input id="username" autoComplete="off" {...form.register("username")} />
          </Field>
          <Field id="display_name" label={t("team.displayName")}>
            <Input id="display_name" {...form.register("display_name")} />
          </Field>
          <Field id="email" label={t("team.email")} error={errors.email?.message}>
            <Input id="email" type="email" {...form.register("email")} />
          </Field>
          <Field id="password" label={t("team.password")} error={errors.password?.message}>
            <Input id="password" type="password" autoComplete="new-password" {...form.register("password")} />
          </Field>
          <Field id="profiles" label={t("team.profiles")}>
            <Controller
              control={form.control}
              name="profiles"
              render={({field}) => <ProfilePicker value={field.value} onChange={field.onChange} />}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {tc("actions.cancel")}
            </Button>
            <PendingButton type="submit" pending={create.isPending}>
              {tc("actions.create")}
            </PendingButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
