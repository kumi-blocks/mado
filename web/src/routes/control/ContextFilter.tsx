import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {useTranslation} from "react-i18next";
import {Input} from "@/components/ui/input";
import {canCall, useMe} from "@/api/session";
import {contextsQuery} from "./queries";

const contextPattern = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;

// readContext keeps the context of the address when Mamori takes it.
export function readContext(value: unknown): string | undefined {
  return typeof value === "string" && contextPattern.test(value) ? value : undefined;
}

// ContextFilter takes the whole name of a context, as Mamori does, and suggests the known ones to who may read them.
export function ContextFilter({value, onApply}: {value: string; onApply: (context: string) => void}) {
  const {t} = useTranslation("control");
  const me = useMe();
  const [typed, setTyped] = useState(value);
  const contexts = useQuery({...contextsQuery, enabled: canCall(me, "mamori.listContexts")});
  const context = typed.trim();
  const valid = context === "" || contextPattern.test(context);
  const apply = () => {
    if (valid && context !== value) onApply(context);
  };
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <Input
        type="search"
        list="known-contexts"
        aria-label={t("contexts.name")}
        aria-invalid={!valid}
        title={valid ? undefined : t("errors.context")}
        placeholder={t("decisions.everyContext")}
        className="w-52 font-mono text-[13px]"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={apply}
      />
      <datalist id="known-contexts">
        {(contexts.data ?? []).map((item) => (
          <option key={item.context} value={item.context}>
            {item.context}
          </option>
        ))}
      </datalist>
    </form>
  );
}
