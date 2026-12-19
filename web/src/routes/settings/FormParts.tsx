import type {ReactNode} from "react";
import {useTranslation} from "react-i18next";
import {cn} from "cn";
import {Button} from "@/components/ui/button";
import {Field, FieldContent, FieldDescription, FieldError, FieldLabel} from "@/components/ui/field";
import {Separator} from "@/components/ui/separator";
import {PendingButton} from "@/components/PendingButton";
import {StepUpNotice} from "@/components/StepUpNotice";

interface FormFieldProps {
  id: string;
  label: ReactNode;
  optional?: boolean;
  hideLabel?: boolean;
  description?: ReactNode;
  error?: string;
  className?: string;
  children: ReactNode;
}

// FormField is a label over its control and the help under it, or the error in place of the help.
export function FormField({id, label, optional, hideLabel, description, error, className, children}: FormFieldProps) {
  const {t} = useTranslation("settings");
  return (
    <Field data-invalid={error ? true : undefined} className={cn("gap-2", className)}>
      <FieldLabel htmlFor={id} className={hideLabel ? "sr-only" : undefined}>
        {label}
        {optional && <span className="font-normal text-muted-foreground">{t("form.optional")}</span>}
      </FieldLabel>
      {children}
      {error ? (
        <FieldError id={`${id}-error`}>{error}</FieldError>
      ) : (
        description && <FieldDescription id={`${id}-description`}>{description}</FieldDescription>
      )}
    </Field>
  );
}

interface SwitchFieldProps {
  id: string;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  children: ReactNode;
}

// SwitchField is a settings row: the label and its help on the left, the switch on the right.
export function SwitchField({id, label, description, disabled, children}: SwitchFieldProps) {
  return (
    <Field orientation="horizontal" data-disabled={disabled ? true : undefined}>
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {description && <FieldDescription>{description}</FieldDescription>}
      </FieldContent>
      {children}
    </Field>
  );
}

interface FormFooterProps {
  operation: string;
  dirty: boolean;
  pending: boolean;
  onDiscard: () => void;
  saveLabel?: string;
  children?: ReactNode;
}

// FormFooter closes a settings form: the step-up notice, Save while something changed, and Discard to go back.
export function FormFooter({operation, dirty, pending, onDiscard, saveLabel, children}: FormFooterProps) {
  const {t} = useTranslation("settings");
  const {t: tc} = useTranslation();
  return (
    <>
      <Separator />
      <div className="flex flex-col gap-3">
        <StepUpNotice operation={operation} />
        <div className="flex flex-wrap items-center gap-2">
          <PendingButton type="submit" pending={pending} disabled={!dirty}>
            {saveLabel ?? tc("actions.save")}
          </PendingButton>
          {dirty && (
            <Button type="button" variant="ghost" onClick={onDiscard}>
              {t("form.discard")}
            </Button>
          )}
          {children && <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>}
        </div>
      </div>
    </>
  );
}
