import {http, HttpResponse} from "msw";
import {readSwitches} from "../data/kanri";
import {readPersona} from "../personas";
import {makeId} from "../seed";

function refuse(name: string) {
  return HttpResponse.json(
    {
      type: "https://kumi.dev/errors/KUMI-0018",
      title: "Extension disabled",
      status: 403,
      code: "KUMI-0018",
      trace_id: makeId(`trace:extension:${name}`).replaceAll("-", ""),
    },
    {status: 403, headers: {"Content-Type": "application/problem+json"}},
  );
}

// extensionHandlers refuse what an extension that is off refuses: everything of Nagare, and only the settings of
// Kiroku, whose trail still reads and exports (ADR 41).
export const extensionHandlers = [
  http.all("/api/nagare/*", () =>
    readPersona().key === "tenant" && !readSwitches().nagare.enabled ? refuse("nagare") : undefined,
  ),
  http.put("/api/kiroku/kiroku/v1/settings", () =>
    readPersona().key === "tenant" && !readSwitches().kiroku.enabled ? refuse("kiroku") : undefined,
  ),
];
