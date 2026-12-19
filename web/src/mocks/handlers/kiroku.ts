import type {HttpHandler} from "msw";
import {
  buildArchive,
  buildCheckpoints,
  checkpointKey,
  type Entry,
  entryStore,
  exportStore,
  type Export,
  readChainEntries,
  readFirstSeq,
  settingsStore,
  type StoredExport,
} from "../data/kiroku";
import {kirokuHttp} from "../http";
import {readPersona} from "../personas";
import {makeId, tenants} from "../seed";

const titles: Record<string, string> = {
  "KUMI-0005": "Not found",
  "KIROKU-0001": "Invalid settings",
  "KIROKU-0002": "Export not ready",
  "KIROKU-0003": "Export expired",
  "KIROKU-0004": "Exports unavailable",
};

function buildProblem<Code extends string>(
  status: number,
  code: Code,
  detail: string,
  errors?: {field: string; code: string; message: string}[],
) {
  return {
    type: `https://kumi.dev/errors/${code}`,
    title: titles[code] ?? code,
    status,
    code,
    detail,
    trace_id: makeId(`trace:kiroku:${code}:${detail}`).replaceAll("-", ""),
    ...(errors ? {errors} : {}),
  };
}

function readEntries(): Entry[] {
  return readPersona().tenantId === tenants.orla.id ? entryStore : [];
}

function readLimit(value: string | number | null, fallback: number, max: number): number {
  const limit = Number(value ?? fallback);
  return Number.isInteger(limit) && limit > 0 ? Math.min(limit, max) : fallback;
}

function encodeCursor(offset: number): string {
  return btoa(`offset:${offset}`);
}

function decodeCursor(cursor: string | null): number {
  if (!cursor) return 0;
  try {
    const offset = Number(atob(cursor).replace("offset:", ""));
    return Number.isInteger(offset) && offset >= 0 ? offset : 0;
  } catch {
    return 0;
  }
}

function paginate<T>(items: T[], limit: number, cursor: string | null) {
  const offset = decodeCursor(cursor);
  const data = items.slice(offset, offset + limit);
  const hasMore = offset + limit < items.length;
  return {data, page: hasMore ? {has_more: true, next_cursor: encodeCursor(offset + limit)} : {has_more: false}};
}

interface EntryFilter {
  from?: string | null;
  to?: string | null;
  source?: string | null;
  kind?: string | null;
  actor?: string | null;
  action?: string | null;
  target_type?: string | null;
  target_id?: string | null;
  result?: string | null;
}

function matchesActor(entry: Entry, actor: string): boolean {
  const wanted = actor.toLowerCase();
  return entry.actor.id === actor || (entry.actor.label ?? "").toLowerCase().includes(wanted);
}

function filterEntries(entries: Entry[], filter: EntryFilter): Entry[] {
  const from = filter.from ? new Date(filter.from).getTime() : -Infinity;
  const to = filter.to ? new Date(filter.to).getTime() : Infinity;
  return entries.filter((entry) => {
    const recorded = new Date(entry.recorded_at).getTime();
    return (
      recorded >= from &&
      recorded < to &&
      (!filter.source || entry.source === filter.source) &&
      (!filter.kind || entry.kind === filter.kind) &&
      (!filter.actor || matchesActor(entry, filter.actor)) &&
      (!filter.action || entry.action === filter.action || entry.action.startsWith(`${filter.action}.`)) &&
      (!filter.target_type || entry.target.type === filter.target_type) &&
      (!filter.target_id || entry.target.id === filter.target_id) &&
      (!filter.result || entry.result === filter.result)
    );
  });
}

function readExport(stored: StoredExport): Export {
  const time = Date.now();
  if (stored.body.status === "pending" && time >= stored.readyAt) {
    stored.body = {...stored.body, status: "ready", completed_at: new Date(stored.readyAt).toISOString()};
  }
  if (stored.body.status === "ready" && time >= new Date(stored.body.expires_at).getTime()) {
    stored.body = {...stored.body, status: "expired"};
  }
  return stored.body;
}

const csvColumns = ["id", "occurred_at", "recorded_at", "kind", "source", "action", "actor_type", "actor_id"] as const;

function escapeCSV(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function buildCSV(entries: Entry[]): string {
  const header = [...csvColumns, "actor_label", "target_type", "target_id", "result", "error_code", "seq"].join(",");
  const rows = entries.map((entry) =>
    [
      entry.id,
      entry.occurred_at,
      entry.recorded_at,
      entry.kind,
      entry.source,
      entry.action,
      entry.actor.type,
      entry.actor.id,
      entry.actor.label ?? "",
      entry.target.type,
      entry.target.id,
      entry.result,
      entry.error_code ?? "",
      String(entry.integrity.seq),
    ]
      .map(escapeCSV)
      .join(","),
  );
  return `${[header, ...rows].join("\n")}\n`;
}

function buildNDJSON(entries: Entry[]): string {
  return entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n";
}

function readChain(value: string): "change" | "access" {
  return value === "access" ? "access" : "change";
}

const settingRanges = [
  {field: "change_hot_days", min: 30, max: 3_650},
  {field: "access_hot_days", min: 1, max: 395},
  {field: "archive_years", min: 1, max: 10},
] as const;

export const kirokuHandlers: HttpHandler[] = [
  kirokuHttp.get("/kiroku/v1/checkpoints", ({query, response}) => {
    const chain = query.get("chain");
    const checkpoints = chain
      ? buildCheckpoints(chain)
      : [...buildCheckpoints("change"), ...buildCheckpoints("access")].toSorted((a, b) => b.at.localeCompare(a.at));
    return response(200).json(paginate(checkpoints, readLimit(query.get("limit"), 50, 200), query.get("cursor")));
  }),
  kirokuHttp.get("/kiroku/v1/checkpoints/keys", ({response}) => response(200).json({keys: [checkpointKey]})),
  kirokuHttp.get("/kiroku/v1/entries", ({query, response}) => {
    const entries = filterEntries(readEntries(), {
      from: query.get("from"),
      to: query.get("to"),
      source: query.get("source"),
      kind: query.get("kind"),
      actor: query.get("actor"),
      action: query.get("action"),
      target_type: query.get("target_type"),
      target_id: query.get("target_id"),
      result: query.get("result"),
    });
    return response(200).json(paginate(entries, readLimit(query.get("limit"), 50, 200), query.get("cursor")));
  }),
  kirokuHttp.get("/kiroku/v1/entries/{entry_id}", ({params, response}) => {
    const entry = readEntries().find((item) => item.id === params.entry_id);
    if (!entry) return response(404).json(buildProblem(404, "KUMI-0005", `Entry ${params.entry_id} not found`));
    return response(200).json(entry);
  }),
  kirokuHttp.get("/kiroku/v1/entries/{entry_id}/verify", ({params, response}) => {
    const entry = readEntries().find((item) => item.id === params.entry_id);
    if (!entry) return response(404).json(buildProblem(404, "KUMI-0005", `Entry ${params.entry_id} not found`));
    return response(200).json({
      entry_id: entry.id,
      chain: readChain(entry.chain),
      seq: entry.integrity.seq,
      ok: true,
      anchor: "archive",
    });
  }),
  kirokuHttp.post("/kiroku/v1/exports", async ({request, response}) => {
    if (readPersona().tenantId !== tenants.orla.id) {
      return response(409).json(buildProblem(409, "KIROKU-0004", "Exports are not available for this tenant"));
    }
    const body = await request.json();
    const entries = filterEntries(readEntries(), body);
    const created = new Date();
    const content = body.format === "csv" ? buildCSV(entries) : buildNDJSON(entries);
    const id = makeId(`export:${created.toISOString()}:${body.format}`);
    const stored: StoredExport = {
      entries,
      readyAt: created.getTime() + 3_000,
      body: {
        id,
        format: body.format,
        status: "pending",
        entry_count: entries.length,
        size_bytes: new TextEncoder().encode(content).length,
        created_at: created.toISOString(),
        expires_at: new Date(created.getTime() + 7 * 86_400_000).toISOString(),
      },
    };
    exportStore.set(id, stored);
    return response(202).json(stored.body);
  }),
  kirokuHttp.get("/kiroku/v1/exports/{export_id}", ({params, response}) => {
    const stored = exportStore.get(params.export_id);
    if (!stored) return response(404).json(buildProblem(404, "KUMI-0005", `Export ${params.export_id} not found`));
    return response(200).json(readExport(stored));
  }),
  kirokuHttp.get("/kiroku/v1/exports/{export_id}/content", ({params, response}) => {
    const stored = exportStore.get(params.export_id);
    if (!stored) return response(404).json(buildProblem(404, "KUMI-0005", `Export ${params.export_id} not found`));
    const body = readExport(stored);
    if (body.status === "pending") {
      return response(409).json(buildProblem(409, "KIROKU-0002", "The export is still being written"));
    }
    if (body.status === "expired") {
      return response(410).json(buildProblem(410, "KIROKU-0003", "The export expired; create a new one"));
    }
    const filename = `audit-${body.created_at.slice(0, 10)}.${body.format}`;
    const headers = {"Content-Disposition": `attachment; filename="${filename}"`};
    if (body.format === "csv") {
      return response(200).text(buildCSV(stored.entries), {headers: {...headers, "Content-Type": "text/csv"}});
    }
    return response(200).text(buildNDJSON(stored.entries), {
      headers: {...headers, "Content-Type": "application/x-ndjson"},
    });
  }),
  kirokuHttp.get("/kiroku/v1/settings", ({response}) => response(200).json(settingsStore)),
  kirokuHttp.put("/kiroku/v1/settings", async ({request, response}) => {
    const body = await request.json();
    const errors = settingRanges.flatMap(({field, min, max}) => {
      const value = body[field];
      if (value === undefined || (Number.isInteger(value) && value >= min && value <= max)) return [];
      return [{field, code: "range", message: `must be between ${min} and ${max}`}];
    });
    if (errors.length > 0) {
      return response(422).json(buildProblem(422, "KIROKU-0001", "The settings are out of range", errors));
    }
    if (body.change_hot_days !== undefined) settingsStore.change_hot_days = body.change_hot_days;
    if (body.access_hot_days !== undefined) settingsStore.access_hot_days = body.access_hot_days;
    if (body.archive_years !== undefined) settingsStore.archive_years = body.archive_years;
    if (body.access_reads !== undefined) settingsStore.access_reads = body.access_reads;
    if (body.stream_kinds !== undefined) settingsStore.stream_kinds = body.stream_kinds;
    settingsStore.version += 1;
    settingsStore.updated_at = new Date().toISOString();
    return response(200).json(settingsStore);
  }),
  kirokuHttp.post("/kiroku/v1/verify", async ({request, response}) => {
    const body = await request.json();
    const entries = readPersona().tenantId === tenants.orla.id ? readChainEntries(body.chain) : [];
    const head = entries.at(-1)?.integrity.seq ?? 0;
    const first = readFirstSeq(body.chain);
    const fromSeq = body.from_seq ?? 1;
    const toSeq = Math.min(body.to_seq ?? head, head);
    const checked = entries.filter((entry) => entry.integrity.seq >= fromSeq && entry.integrity.seq <= toSeq);
    const checkpoint = buildCheckpoints(body.chain).find((item) => item.seq >= toSeq);
    const anchor = fromSeq <= 1 ? "genesis" : fromSeq <= first ? "archive" : "entry";
    return response(200).json({
      chain: body.chain,
      ok: true,
      anchor,
      from_seq: fromSeq,
      to_seq: toSeq,
      checked: anchor === "genesis" ? toSeq : checked.length,
      ...(anchor === "archive" || anchor === "genesis" ? {archive: buildArchive(body.chain)} : {}),
      ...(checkpoint ? {checkpoint} : {}),
    });
  }),
];
