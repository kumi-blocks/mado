import type {ReactNode} from "react";
import {Link, type LinkProps} from "@tanstack/react-router";
import {RiArrowLeftSLine} from "@remixicon/react";

interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  back?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
}

// PageHeader opens every page: where it comes from, what it is, its state and its actions.
export function PageHeader({title, subtitle, back, badges, actions}: PageHeaderProps) {
  return (
    <header className="mb-6 flex flex-col gap-3">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl leading-7 font-semibold tracking-tight">{title}</h1>
            {badges}
          </div>
          {subtitle && <div className="mt-1 max-w-3xl text-sm text-muted-foreground">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

// BackLink goes up one level, to the list a record belongs to.
export function BackLink({label, ...link}: Pick<LinkProps, "to" | "params" | "search"> & {label: string}) {
  return (
    <Link
      {...link}
      className="-ml-1 inline-flex w-fit items-center gap-1 rounded-md px-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <RiArrowLeftSLine className="size-4" aria-hidden />
      {label}
    </Link>
  );
}
