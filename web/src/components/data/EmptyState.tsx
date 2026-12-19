import type {ReactNode} from "react";
import type {RemixiconComponentType} from "@remixicon/react";
import {RiInboxLine} from "@remixicon/react";
import {Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle} from "@/components/ui/empty";

interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  icon?: RemixiconComponentType;
  action?: ReactNode;
  className?: string;
}

// EmptyState says what belongs here, why there is none yet and how to start.
export function EmptyState({title, description, icon: Icon = RiInboxLine, action, className}: EmptyStateProps) {
  return (
    <Empty className={className ?? "py-10"}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon aria-hidden />
        </EmptyMedia>
        <EmptyTitle className="text-sm font-semibold">{title}</EmptyTitle>
        {description && <EmptyDescription className="text-sm">{description}</EmptyDescription>}
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}
