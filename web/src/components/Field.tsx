import {type ReactNode} from "react";
import {RiErrorWarningLine} from "@remixicon/react";
import {Label} from "@/components/ui/label";

interface FieldProps {
  id: string;
  label: string;
  error?: string;
  hint?: ReactNode;
  optional?: string;
  children: ReactNode;
}

// Field is a label above its control, the help under it, and the error in place of the help.
export function Field({id, label, error, hint, optional, children}: FieldProps) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-1.5" data-invalid={error ? true : undefined}>
      <Label htmlFor={id} className="text-[13px]">
        {label}
        {optional && <span className="font-normal text-muted-foreground">{optional}</span>}
      </Label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="flex items-center gap-1 text-xs text-destructive">
          <RiErrorWarningLine className="size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}

export {formatDate} from "@/lib/dates";
