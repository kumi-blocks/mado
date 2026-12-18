import {describe, expect, it} from "vitest";
import {admits, buildOwnCIDR, checkCIDR} from "./cidr";

describe("the IP allowlist entries", () => {
  it("takes CIDRs of IPv4 and IPv6 no wider than the minimum", () => {
    expect(checkCIDR("198.51.100.0/24")).toBeNull();
    expect(checkCIDR("2001:db8::/48")).toBeNull();
    expect(checkCIDR("10.0.0.0/4")).toBe("tooWide");
    expect(checkCIDR("2001:db8::/16")).toBe("tooWide");
    expect(checkCIDR("198.51.100.0")).toBe("invalid");
    expect(checkCIDR("300.1.1.1/32")).toBe("invalid");
    expect(checkCIDR("office")).toBe("invalid");
  });

  it("says whether the list still admits an address", () => {
    expect(admits([], "203.0.113.9")).toBe(true);
    expect(admits(["198.51.100.0/24"], "198.51.100.7")).toBe(true);
    expect(admits(["198.51.100.0/24"], "::ffff:198.51.100.7")).toBe(true);
    expect(admits(["198.51.100.0/24"], "203.0.113.9")).toBe(false);
    expect(admits(["2001:db8::/32"], "2001:db8::1")).toBe(true);
    expect(admits(["2001:db8::/32"], "2001:db9::1")).toBe(false);
  });

  it("writes the editor's own address as a single-address entry", () => {
    expect(buildOwnCIDR("198.51.100.7")).toBe("198.51.100.7/32");
    expect(buildOwnCIDR("2001:db8::1")).toBe("2001:db8::1/128");
    expect(buildOwnCIDR("nope")).toBe("");
  });
});
