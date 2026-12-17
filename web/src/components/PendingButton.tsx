import type {ComponentProps} from "react";
import {Loader2Icon} from "lucide-react";
import {Button} from "@/components/ui/button";

// PendingButton is a Button that shows a spinner and refuses clicks while its action runs.
export function PendingButton({
  pending,
  disabled,
  children,
  ...props
}: ComponentProps<typeof Button> & {pending: boolean}) {
  return (
    <Button disabled={pending || disabled} aria-busy={pending} {...props}>
      {pending && <Loader2Icon className="animate-spin" />}
      {children}
    </Button>
  );
}
