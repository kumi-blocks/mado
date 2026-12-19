import {zodResolver} from "@hookform/resolvers/zod";
import type {TFunction} from "i18next";
import {Controller, useForm, type UseFormReturn} from "react-hook-form";
import {useTranslation} from "react-i18next";
import {z} from "zod";
import {Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle} from "@/components/ui/field";
import {Input} from "@/components/ui/input";
import {EventTypePicker} from "./EventTypePicker";
import type {Subscription} from "./queries";

// isHttpsURL answers whether Nagare accepts the address: it delivers only over HTTPS.
export function isHttpsURL(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function buildSubscriptionSchema(t: TFunction<"events">) {
  return z.object({
    url: z.string().trim().refine(isHttpsURL, t("subscriptions.urlError")),
    description: z.string().trim(),
    event_types: z.array(z.string()).min(1, t("subscriptions.pickTypes")),
  });
}

export type SubscriptionValues = z.infer<ReturnType<typeof buildSubscriptionSchema>>;

// useSubscriptionForm holds a webhook's form, empty for a new one or with the webhook's values for an edit.
export function useSubscriptionForm(subscription?: Subscription): UseFormReturn<SubscriptionValues> {
  const {t} = useTranslation("events");
  return useForm<SubscriptionValues>({
    resolver: zodResolver(buildSubscriptionSchema(t)),
    defaultValues: {
      url: subscription?.url ?? "",
      description: subscription?.description ?? "",
      event_types: subscription?.event_types ?? [],
    },
  });
}

// SubscriptionFields are the fields of a webhook: its HTTPS address, a description and the event types it receives.
export function SubscriptionFields({form, idPrefix}: {form: UseFormReturn<SubscriptionValues>; idPrefix: string}) {
  const {t} = useTranslation("events");
  return (
    <FieldGroup className="gap-5">
      <Controller
        control={form.control}
        name="url"
        render={({field, fieldState}) => (
          <Field data-invalid={fieldState.invalid || undefined}>
            <FieldLabel htmlFor={`${idPrefix}-url`}>{t("subscriptions.url")}</FieldLabel>
            <Input
              {...field}
              id={`${idPrefix}-url`}
              type="url"
              autoComplete="off"
              className="font-mono text-[13px]"
              placeholder={t("subscriptions.urlPlaceholder")}
              aria-invalid={fieldState.invalid || undefined}
            />
            {fieldState.error ? (
              <FieldError errors={[fieldState.error]} />
            ) : (
              <FieldDescription>{t("subscriptions.urlHelp")}</FieldDescription>
            )}
          </Field>
        )}
      />
      <Controller
        control={form.control}
        name="description"
        render={({field}) => (
          <Field>
            <FieldLabel htmlFor={`${idPrefix}-description`}>
              {t("subscriptions.description")}
              <span className="font-normal text-muted-foreground">{t("form.optional")}</span>
            </FieldLabel>
            <Input {...field} id={`${idPrefix}-description`} autoComplete="off" />
            <FieldDescription>{t("subscriptions.descriptionHelp")}</FieldDescription>
          </Field>
        )}
      />
      <Controller
        control={form.control}
        name="event_types"
        render={({field, fieldState}) => (
          <Field>
            <FieldTitle>{t("subscriptions.eventTypes")}</FieldTitle>
            <EventTypePicker
              id={`${idPrefix}-types`}
              label={t("subscriptions.eventTypes")}
              value={field.value}
              onChange={field.onChange}
              invalid={fieldState.invalid}
            />
            {fieldState.error ? (
              <FieldError errors={[fieldState.error]} />
            ) : (
              <FieldDescription>{t("subscriptions.eventTypesHelp")}</FieldDescription>
            )}
          </Field>
        )}
      />
    </FieldGroup>
  );
}
