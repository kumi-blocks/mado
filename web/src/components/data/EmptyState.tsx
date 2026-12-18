import type {ReactNode} from "react";
import type {LucideIcon} from "lucide-react";
import {Inbox} from "lucide-react";
import {Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle} from "@/components/ui/empty";

interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
  className?: string;
}

// EmptyState says what belongs here, why there is none yet and how to start (DESIGN.md, part 3).
export function EmptyState({title, description, icon: Icon = Inbox, action, className}: EmptyStateProps) {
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
