import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate} from "@tanstack/react-router";
import {Controller, useForm, useWatch} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiGroupLine} from "@remixicon/react";
import {toast} from "sonner";
import {Badge} from "@/components/ui/badge";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {RadioGroup, RadioGroupItem} from "@/components/ui/radio-group";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge} from "@/components/data/StatusBadge";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {kagi} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ProfilePicker} from "./AccessPicker";
import {providersQuery} from "@/routes/settings/queries";
import {type User, usersQuery} from "./queries";
import {MetaLine, PersonAvatar, RowMenu} from "./RowParts";

type UserState = "enabled" | "disabled" | "locked";

export function readUserState(user: User): UserState {
  if (!user.enabled) return "disabled";
  if (user.locked) return "locked";
  return "enabled";
}

const stateTones = {enabled: "success", disabled: "neutral", locked: "danger"} as const;

// UserStatus says whether the person can sign in: active, disabled by an administrator or locked by failed sign-ins.
export function UserStatus({user}: {user: User}) {
  const {t} = useTranslation("org");
  const state = readUserState(user);
  return <StatusBadge tone={stateTones[state]}>{t(`team.${state}`)}</StatusBadge>;
}

// SecondFactorStatus says whether the person enrolled a second factor.
export function SecondFactorStatus({user}: {user: User}) {
  const {t} = useTranslation("org");
  return user.mfa_enrolled ? (
    <StatusBadge tone="success">{t("team.mfaEnrolled")}</StatusBadge>
  ) : (
    <StatusBadge tone="warning">{t("team.mfaMissing")}</StatusBadge>
  );
}

function ProfileBadges({profiles}: {profiles: string[]}) {
  const {t} = useTranslation("org");
  if (profiles.length === 0) return <span className="text-muted-foreground">{t("team.noProfiles")}</span>;
  const shown = profiles.slice(0, 2);
  const rest = profiles.length - shown.length;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {shown.map((profile) => (
        <Badge key={profile} variant="outline" className="font-mono">
          {profile}
        </Badge>
      ))}
      {rest > 0 && (
        <Badge variant="secondary" title={profiles.slice(2).join(", ")}>
          {t("team.moreProfiles", {count: rest})}
        </Badge>
      )}
    </span>
  );
}

function buildUserColumns(t: TFunction<"org">, open: (user: User) => void): ColumnDef<User>[] {
  return [
    {
      accessorKey: "username",
      header: t("team.person"),
      enableSorting: true,
      cell: ({row}) => {
        const user = row.original;
        return (
          <span className="flex items-center gap-3">
            <PersonAvatar name={user.display_name || user.username} />
            <span className="min-w-0">
              <Link to="/org/users/$userId" params={{userId: user.user_id}} className="link font-medium">
                {user.username}
              </Link>
              {user.display_name && <MetaLine>{user.display_name}</MetaLine>}
            </span>
          </span>
        );
      },
    },
    {
      id: "email",
      accessorFn: (user) => user.email ?? "",
      header: t("team.email"),
      enableSorting: true,
      meta: {className: "text-muted-foreground"},
    },
    {
      id: "profiles",
      accessorFn: (user) => (user.profiles ?? []).join(", "),
      header: t("team.profiles"),
      cell: ({row}) => <ProfileBadges profiles={row.original.profiles ?? []} />,
    },
    {
      id: "mfa",
      accessorFn: (user) => (user.mfa_enrolled ? "enrolled" : "missing"),
      header: t("team.mfa"),
      enableSorting: true,
      cell: ({row}) => <SecondFactorStatus user={row.original} />,
    },
    {
      id: "status",
      accessorFn: readUserState,
      header: t("team.status"),
      enableSorting: true,
      cell: ({row}) => <UserStatus user={row.original} />,
    },
    {
      accessorKey: "created_at",
      header: t("team.createdAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => <DateTime value={row.original.created_at} format="day" />,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">{t("rowActions.open")}</span>,
      meta: {align: "right", className: "w-10"},
      cell: ({row}) => (
        <RowMenu
          name={row.original.username}
          onOpen={() => open(row.original)}
          copies={[
            ...(row.original.email ? [{label: t("rowActions.copyEmail"), value: row.original.email}] : []),
            {label: t("rowActions.copyId"), value: row.original.user_id},
          ]}
        />
      ),
    },
  ];
}

// UsersPage lists the people of the organization, with their profiles, second factor and state.
export function UsersPage() {
  const {t} = useTranslation("org");
  const me = useMe();
  const query = useInfiniteQuery(usersQuery);
  const users = query.data?.pages.flatMap((page) => page.data ?? []) ?? [];
  const navigate = useNavigate();
  const columns = buildUserColumns(
    t,
    (user) => void navigate({to: "/org/users/$userId", params: {userId: user.user_id}}),
  );

  return (
    <>
      <PageHeader
        title={t("team.title")}
        subtitle={t("team.subtitle")}
        actions={canCall(me, "kagi.createUser") ? <CreateUserDialog /> : undefined}
      />
      <DataTable
        label={t("team.list")}
        columns={columns}
        data={users}
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        getRowId={(user) => user.user_id}
        initialSort={[{id: "username", desc: false}]}
        search={{
          placeholder: t("team.search"),
          searchText: (user) => [user.username, user.display_name, user.email].join(" "),
        }}
        filters={[
          {
            columnId: "status",
            label: t("team.status"),
            options: (["enabled", "disabled", "locked"] as const).map((state) => ({
              value: state,
              label: t(`team.${state}`),
            })),
          },
          {
            columnId: "mfa",
            label: t("team.mfa"),
            options: [
              {value: "enrolled", label: t("team.mfaEnrolled")},
              {value: "missing", label: t("team.mfaMissing")},
            ],
          },
        ]}
        hasNextPage={query.hasNextPage}
        isFetchingNextPage={query.isFetchingNextPage}
        fetchNextPage={query.fetchNextPage}
        empty={<EmptyState icon={RiGroupLine} title={t("team.empty")} description={t("team.emptyHint")} />}
      />
    </>
  );
}

function buildUserSchema(t: TFunction<"org">) {
  return z
    .object({
      username: z
        .string()
        .min(1, t("validation.required"))
        .regex(/^[A-Za-z0-9._-]+$/, t("validation.usernameFormat")),
      display_name: z.string(),
      email: z.email(t("validation.email")),
      credential: z.enum(["password", "sso"]),
      password: z.string(),
      profiles: z.array(z.string()),
    })
    .refine((user) => user.credential === "sso" || user.password.length >= 12, {
      path: ["password"],
      message: t("validation.passwordLength"),
    });
}

type UserForm = z.infer<ReturnType<typeof buildUserSchema>>;

const emptyUser: UserForm = {
  username: "",
  display_name: "",
  email: "",
  credential: "password",
  password: "",
  profiles: [],
};

// buildUserBody sends a password or, for single sign-on, initial_credential sso, which leaves the person without one.
function buildUserBody({credential, password, ...user}: UserForm) {
  const display_name = user.display_name || undefined;
  return credential === "sso"
    ? {...user, display_name, initial_credential: "sso" as const}
    : {...user, display_name, password};
}

function CreateUserDialog() {
  const {t} = useTranslation("org");
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const me = useMe();
  const providers = useQuery({...providersQuery, enabled: canCall(me, "kagi.listIdentityProviders")});
  const hasSSO = (providers.data?.data?.length ?? 0) > 0;
  const form = useForm<UserForm>({resolver: zodResolver(buildUserSchema(t)), defaultValues: emptyUser});
  const credential = useWatch({control: form.control, name: "credential"});
  const create = useMutation({
    mutationFn: (body: UserForm) => readData(kagi.POST("/v1/users", {body: buildUserBody(body)})),
    onSuccess: async (user) => {
      toast.success(t("team.created", {username: user.username}));
      setOpen(false);
      form.reset(emptyUser);
      await queryClient.invalidateQueries({queryKey: usersQuery.queryKey});
    },
  });
  const errors = form.formState.errors;

  return (
    <FormDialog
      label={t("team.new")}
      description={t("team.newHint")}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) create.reset();
      }}
      pending={create.isPending}
      error={create.error}
      onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
    >
      <Field id="username" label={t("team.username")} error={errors.username?.message}>
        <Input id="username" autoComplete="off" {...form.register("username")} />
      </Field>
      <Field id="display_name" label={t("team.displayName")}>
        <Input id="display_name" autoComplete="off" {...form.register("display_name")} />
      </Field>
      <Field id="email" label={t("team.email")} error={errors.email?.message}>
        <Input id="email" type="email" autoComplete="off" {...form.register("email")} />
      </Field>
      {hasSSO && (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-[13px] font-medium">{t("team.credential")}</legend>
          <Controller
            control={form.control}
            name="credential"
            render={({field}) => (
              <RadioGroup value={field.value} onValueChange={field.onChange} className="gap-3">
                {(["password", "sso"] as const).map((value) => (
                  <Label key={value} htmlFor={`credential-${value}`} className="items-start gap-2.5 font-normal">
                    <RadioGroupItem id={`credential-${value}`} value={value} className="mt-0.5" />
                    <span className="grid gap-0.5">
                      <span className="font-medium">
                        {t(value === "sso" ? "team.credentialSSO" : "team.credentialPassword")}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t(value === "sso" ? "team.credentialSSOHint" : "team.credentialPasswordHint")}
                      </span>
                    </span>
                  </Label>
                ))}
              </RadioGroup>
            )}
          />
        </fieldset>
      )}
      {(!hasSSO || credential === "password") && (
        <Field id="password" label={t("team.password")} hint={t("team.passwordHint")} error={errors.password?.message}>
          <Input id="password" type="password" autoComplete="new-password" {...form.register("password")} />
        </Field>
      )}
      <Field id="profiles" label={t("team.profiles")} hint={t("team.profilesHint")}>
        <Controller
          control={form.control}
          name="profiles"
          render={({field}) => <ProfilePicker value={field.value} onChange={field.onChange} />}
        />
      </Field>
    </FormDialog>
  );
}
