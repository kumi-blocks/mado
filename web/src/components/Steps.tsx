import type {ReactNode} from "react";

export interface Step {
  title: string;
  content?: ReactNode;
}

// Steps is a short procedure in order, each step with what it needs under its title.
export function Steps({steps}: {steps: Step[]}) {
  return (
    <ol className="grid gap-4">
      {steps.map((step, index) => (
        <li key={step.title} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
          <span
            aria-hidden
            className="flex size-6 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground tabular-nums"
          >
            {index + 1}
          </span>
          <div className="grid gap-2 pt-0.5">
            <p className="text-sm font-medium">{step.title}</p>
            {step.content}
          </div>
        </li>
      ))}
    </ol>
  );
}
