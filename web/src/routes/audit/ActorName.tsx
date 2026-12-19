import {RiApps2Line, RiRobot2Line} from "@remixicon/react";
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
// (ADR 24, section 13.7), beside an avatar.
export function ActorName({actor, className}: {actor: Actor; className?: string}) {
  const me = useMe();
  const name = usePersonName(me, actor.label ? "" : actor.id);
  const shown = actor.label || name;
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)} title={actor.id}>
      <ActorAvatar type={actor.type} name={shown} />
      {shown ? (
        <span className="truncate">{shown}</span>
      ) : (
        <span className="truncate font-mono text-xs">{actor.id}</span>
      )}
    </span>
  );
}
