import {type ReactNode, useId} from "react";
import {cn} from "cn";

interface SectionProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  framed?: boolean;
  className?: string;
  children: ReactNode;
}

// Section is a titled part of a detail page or of a settings section. Framed, it sits on a card: use it for a
// table or a form; plain, for text and lists that read on the page.
export function Section({title, description, actions, framed, className, children}: SectionProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("grid gap-3", className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 id={id} className="text-[15px] leading-6 font-semibold">
            {title}
          </h2>
          {description && <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {framed ? <div className="rounded-lg border bg-card p-4">{children}</div> : children}
    </section>
  );
}
