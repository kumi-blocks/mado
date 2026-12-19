import type {ComponentProps} from "react";
import {RiLoader4Line} from "@remixicon/react";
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
      {pending && <RiLoader4Line className="animate-spin" />}
      {children}
    </Button>
  );
}
