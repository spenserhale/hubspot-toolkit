import { describe, expect, it } from "bun:test";
import { cliConfigOptions, isStandaloneBinary } from "../src/config-options.js";

describe("cliConfigOptions", () => {
  it("treats process values as exported inside a compiled binary", () => {
    expect(isStandaloneBinary("/$bunfs/root/hubspot-linux-x64")).toBe(true);
    expect(isStandaloneBinary("B:\\~BUN\\root\\hubspot-windows-x64.exe")).toBe(true);
    expect(isStandaloneBinary("B:/~BUN/root/hubspot-windows-x64.exe")).toBe(true);
    expect(cliConfigOptions("/$bunfs/root/hubspot")).toEqual({ envFileAutoloaded: false });
  });

  it("keeps the stricter rule when running from source or under Node", () => {
    expect(isStandaloneBinary("/home/me/hubspot-toolkit/packages/cli/src/bin.ts")).toBe(false);
    expect(isStandaloneBinary("C:\\Users\\me\\hubspot-toolkit\\packages\\cli\\src\\bin.ts")).toBe(false);
    expect(isStandaloneBinary("")).toBe(false);
    expect(cliConfigOptions("/home/me/hubspot-toolkit/packages/cli/dist/bin.js")).toEqual({
      envFileAutoloaded: true,
    });
    // This test runs from source with `bun test`.
    expect(cliConfigOptions()).toEqual({ envFileAutoloaded: true });
  });
});
