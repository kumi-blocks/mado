import {useMe} from "@/api/session";
import {usePersonName} from "@/lib/people";

interface Actor {
  id: string;
  type: string;
  label?: string;
}

// ActorName shows who acted: the name the entry carries, else the name Kagi has for the person, else the ID
// (ADR 24, section 13.7).
export function ActorName({actor}: {actor: Actor}) {
  const me = useMe();
  const name = usePersonName(me, actor.label ? "" : actor.id);
  const shown = actor.label || name;
  if (!shown) return <span className="font-mono text-xs">{actor.id}</span>;
  return <span title={actor.id}>{shown}</span>;
}
