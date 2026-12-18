// The IP allowlist's entries, checked in the browser before Kagi checks them again: a CIDR with a prefix not wider
// than the minimum, and whether the list still admits the editor's own address (ADR 32, point 5).

export const MIN_PREFIX = {v4: 8, v6: 32} as const;

interface Parsed {
  bits: bigint;
  width: number;
  prefix: number;
}

function parseIPv4(text: string): bigint | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    value = (value << 8n) | BigInt(Number(part));
  }
  return value;
}

function splitGroups(part: string): string[] {
  return part === "" ? [] : part.split(":");
}

function parseIPv6(text: string): bigint | null {
  if (!/^[0-9a-fA-F:.]+$/.test(text)) return null;
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = splitGroups(halves[0]);
  const tail = halves.length === 2 ? splitGroups(halves[1]) : [];
  const groups: string[] = [...head];
  const last = (halves.length === 2 ? tail : head).at(-1) ?? "";
  let v4: bigint | null = null;
  if (last.includes(".")) {
    v4 = parseIPv4(last);
    if (v4 === null) return null;
    (halves.length === 2 ? tail : groups).pop();
  }
  const needed = 8 - (v4 === null ? 0 : 2);
  const missing = needed - groups.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...groups, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  let value = 0n;
  for (const group of all) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    value = (value << 16n) | BigInt(parseInt(group, 16));
  }
  return v4 === null ? value : (value << 32n) | v4;
}

function parseAddress(text: string): {bits: bigint; width: number} | null {
  const v4 = parseIPv4(text);
  if (v4 !== null) return {bits: v4, width: 32};
  const v6 = parseIPv6(text);
  if (v6 === null) return null;
  const mapped = v6 >> 32n === 0xffffn;
  return mapped ? {bits: v6 & 0xffffffffn, width: 32} : {bits: v6, width: 128};
}

export function parseCIDR(text: string): Parsed | null {
  const [address, prefixText, ...rest] = text.trim().split("/");
  if (rest.length > 0 || prefixText === undefined || !/^\d{1,3}$/.test(prefixText)) return null;
  const parsed = parseAddress(address);
  if (!parsed) return null;
  const prefix = Number(prefixText);
  if (prefix > parsed.width) return null;
  return {...parsed, prefix};
}

export type CIDRProblem = "invalid" | "tooWide" | null;

export function checkCIDR(text: string): CIDRProblem {
  const parsed = parseCIDR(text);
  if (!parsed) return "invalid";
  return parsed.prefix < (parsed.width === 32 ? MIN_PREFIX.v4 : MIN_PREFIX.v6) ? "tooWide" : null;
}

function contains(cidr: Parsed, address: {bits: bigint; width: number}): boolean {
  if (cidr.width !== address.width) return false;
  const shift = BigInt(cidr.width - cidr.prefix);
  return cidr.bits >> shift === address.bits >> shift;
}

// admits says whether a list admits the address; an empty list admits everyone.
export function admits(cidrs: string[], address: string): boolean {
  if (cidrs.length === 0) return true;
  const parsed = parseAddress(address);
  if (!parsed) return false;
  return cidrs.some((text) => {
    const cidr = parseCIDR(text);
    return cidr !== null && contains(cidr, parsed);
  });
}

// buildOwnCIDR is the editor's own address as a single-address entry.
export function buildOwnCIDR(address: string): string {
  const parsed = parseAddress(address);
  if (!parsed) return "";
  return parsed.width === 32 && !address.includes(":") ? `${address}/32` : `${address}/${parsed.width}`;
}
