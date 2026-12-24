import {RiApps2Line, RiRobot2Line} from "@remixicon/react";
import {useTranslation} from "react-i18next";
import {cn} from "cn";
import {Avatar, AvatarFallback} from "@/components/ui/avatar";
import {useMe} from "@/api/session";
import {usePersonName} from "@/lib/people";

interface Actor {
  id: string;
  type: string;
  label?: string;
}

function readInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0][0], words.at(-1)?.[0]] : [words[0]?.slice(0, 2)];
  return letters.join("").toUpperCase();
}

// ActorAvatar marks who acted: a person by their initials, an app or a service by an icon.
export function ActorAvatar({type, name}: {type: string; name: string}) {
  const Icon = type === "app" ? RiApps2Line : type === "user" ? undefined : RiRobot2Line;
  return (
    <Avatar size="sm" aria-hidden>
      <AvatarFallback className={cn("text-[10px] font-medium", Icon && "text-muted-foreground")}>
        {Icon ? <Icon className="size-3.5" /> : readInitials(name || "?")}
      </AvatarFallback>
    </Avatar>
  );
}

// ActorName shows who acted: the name the entry carries, else the name Kagi has for the person, else the ID
// (ADR 24, section 13.7), beside an avatar. A customer never gets the name of a Kumi operator, only the ID, and Kagi has
// nobody by it in the tenant of the customer (ADR 27).
export function ActorName({actor, isOperator, className}: {actor: Actor; isOperator?: boolean; className?: string}) {
  const {t} = useTranslation("audit");
  const me = useMe();
  const isUnnamed = !actor.label;
  const name = usePersonName(me, isUnnamed && !isOperator ? actor.id : "");
  const shown = actor.label || (isOperator ? t("trail.kumiOperator") : name);
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)} title={actor.id}>
      <ActorAvatar type={actor.type} name={shown} />
      {shown ? (
        <span className={cn("truncate", isOperator && isUnnamed && "shrink-0")}>{shown}</span>
      ) : (
        <span className="truncate font-mono text-xs">{actor.id}</span>
      )}
      {isOperator && isUnnamed && <span className="truncate font-mono text-xs text-muted-foreground">{actor.id}</span>}
    </span>
  );
}
