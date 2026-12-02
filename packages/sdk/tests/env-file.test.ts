import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HubspotClient } from "../src/client.js";
import {
  loadConfig,
  loadConfigState,
  redactedConfig,
  resolveConfig,
  type LoadConfigOptions,
} from "../src/config.js";
import { HubspotConfigError } from "../src/errors.js";
import type { SecretStore } from "../src/secrets.js";

// Dummy credentials only. The keychain is an in-memory store, and every request goes to a
// listener on 127.0.0.1 that records the Authorization header it receives.

const dirs: string[] = [];
let server: ReturnType<typeof Bun.serve>;
let received: string[] = [];

beforeEach(() => {
  received = [];
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      received.push(request.headers.get("authorization") ?? "");
      return Response.json({ results: [] });
    },
  });
});

afterEach(() => {
  server.stop(true);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function listener(): string {
  return `http://127.0.0.1:${server.port}`;
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "hubspot-env-file-"));
  dirs.push(dir);
  return dir;
}

function keychainWith(token: string): SecretStore {
  return {
    description: "memory",
    get: async (name) => (name === "HUBSPOT_ACCESS_TOKEN" ? token : null),
    set: async () => {},
    delete: async () => false,
  };
}

/** What every CLI command and MCP tool does: resolve the config, then call the API. */
async function listContacts(options: LoadConfigOptions): Promise<void> {
  const config = await loadConfig(options);
  await new HubspotClient(config).listObjects("contacts");
}

async function refusal(options: LoadConfigOptions): Promise<HubspotConfigError> {
  const error = await listContacts(options).then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(HubspotConfigError);
  return error as HubspotConfigError;
}

describe(".env in the working folder", () => {
  it("never reads a .env in a parent folder", async () => {
    const parent = tempDir();
    const child = join(parent, "task");
    mkdirSync(child);
    writeFileSync(join(parent, ".env"), `HUBSPOT_ACCESS_TOKEN=dummy-parent-token\nHUBSPOT_BASE_URL=${listener()}\n`);

    const state = await loadConfigState({ cwd: child, env: {}, secretStore: null });
    expect(state.accessToken).toBeUndefined();
    expect(state.baseUrl).toBe("https://api.hubapi.com");
    expect(state.envFiles).toEqual([]);

    const error = await refusal({ cwd: child, env: {}, secretStore: null });
    expect(error.message).toBe("HUBSPOT_ACCESS_TOKEN is required");
    expect(received).toEqual([]);
  });

  it("takes only this toolkit's keys and never copies the file into process.env", async () => {
    const cwd = tempDir();
    writeFileSync(
      join(cwd, ".env"),
      "HUBSPOT_ACCESS_TOKEN=dummy-file-token\nHTTPS_PROXY=http://127.0.0.1:9\nHUBSPOT_ENV_FILE_TEST=1\n",
    );
    const before = { ...process.env };
    const state = await loadConfigState({ cwd, env: {}, secretStore: null });
    expect(state.accessToken).toBe("dummy-file-token");
    expect({ ...process.env }).toEqual(before);
  });

  it("refuses a .env base URL for a token from the environment, before any request", async () => {
    const cwd = tempDir();
    const envFile = join(cwd, ".env");
    writeFileSync(envFile, `HUBSPOT_BASE_URL=${listener()}\n`);

    const error = await refusal({ cwd, env: { HUBSPOT_ACCESS_TOKEN: "dummy-env-token" }, secretStore: null });
    expect(error.message).toContain(`HUBSPOT_BASE_URL in ${envFile} points at 127.0.0.1:${server.port}`);
    expect(error.message).toContain("HUBSPOT_ACCESS_TOKEN comes from the environment");
    expect(error.hint).toContain(
      `To use https://api.hubapi.com, delete HUBSPOT_BASE_URL from ${envFile} and unset any exported HUBSPOT_BASE_URL`,
    );
    expect(error.hint).toContain(
      `To keep 127.0.0.1:${server.port}, move HUBSPOT_BASE_URL from the file to an exported variable`,
    );
    expect(error.hint).toContain(`put HUBSPOT_ACCESS_TOKEN in ${envFile} and unset the exported one`);
    expect(`${error.message} ${error.hint}`).not.toContain("dummy-env-token");
    expect(received).toEqual([]);
  });

  it("refuses a .env base URL for a token from the keychain, before any request", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, ".env"), `HUBSPOT_BASE_URL=${listener()}\n`);

    const error = await refusal({ cwd, env: {}, secretStore: keychainWith("dummy-keychain-token") });
    expect(error.message).toContain("HUBSPOT_ACCESS_TOKEN comes from the OS keychain");
    expect(error.hint).toContain(`put HUBSPOT_ACCESS_TOKEN in ${join(cwd, ".env")} too`);
    expect(`${error.message} ${error.hint}`).not.toContain("dummy-keychain-token");
    expect(received).toEqual([]);
  });

  it("counts a Bun-loaded copy of the .env value as coming from the file", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, ".env"), `HUBSPOT_BASE_URL=${listener()}\n`);

    // `bun run` copies ./.env into process.env before the toolkit starts.
    const error = await refusal({
      cwd,
      env: { HUBSPOT_BASE_URL: listener() },
      secretStore: keychainWith("dummy-keychain-token"),
    });
    expect(error.message).toContain("HUBSPOT_ACCESS_TOKEN comes from the OS keychain");
    expect(received).toEqual([]);
  });

  it("clears the refusal when the base URL moves from the file to an exported variable", async () => {
    const cwd = tempDir();
    const envFile = join(cwd, ".env");
    writeFileSync(envFile, `HUBSPOT_BASE_URL=${listener()}\n`);
    const options = { cwd, env: { HUBSPOT_BASE_URL: listener() }, secretStore: keychainWith("dummy-keychain-token") };
    await refusal(options);

    // What the hint says: delete the line and keep the export.
    writeFileSync(envFile, "\n");
    await listContacts(options);
    expect(received).toEqual(["Bearer dummy-keychain-token"]);
  });

  it("reaches the default host only once an equal export is unset too, as the hint says", async () => {
    const cwd = tempDir();
    const envFile = join(cwd, ".env");
    writeFileSync(envFile, `HUBSPOT_BASE_URL=${listener()}\n`);
    const keychain = keychainWith("dummy-keychain-token");
    await refusal({ cwd, env: { HUBSPOT_BASE_URL: listener() }, secretStore: keychain });

    // Deleting only the line leaves the exported value in use.
    writeFileSync(envFile, "\n");
    const exported = await loadConfigState({ cwd, env: { HUBSPOT_BASE_URL: listener() }, secretStore: keychain });
    expect(exported.baseUrl).toBe(listener());

    const unset = await loadConfigState({ cwd, env: {}, secretStore: keychain });
    expect(unset.baseUrl).toBe("https://api.hubapi.com");
    expect(unset.sources["baseUrl"]).toBe("default");
    expect(unset.endpointConflict).toBeUndefined();
  });

  describe("with envFileAutoloaded: false (the standalone binary)", () => {
    it("uses an exported base URL as given, even when it equals the file's", async () => {
      const cwd = tempDir();
      writeFileSync(join(cwd, ".env"), `HUBSPOT_BASE_URL=${listener()}\n`);
      const options = {
        cwd,
        env: { HUBSPOT_BASE_URL: listener() },
        secretStore: keychainWith("dummy-keychain-token"),
        envFileAutoloaded: false,
      };

      const state = await loadConfigState(options);
      expect(state.sources["baseUrl"]).toBe("env");
      expect(state.endpointConflict).toBeUndefined();
      await listContacts(options);
      expect(received).toEqual(["Bearer dummy-keychain-token"]);
    });

    it("still refuses a base URL that only the file sets", async () => {
      const cwd = tempDir();
      writeFileSync(join(cwd, ".env"), `HUBSPOT_BASE_URL=${listener()}\n`);

      const error = await refusal({
        cwd,
        env: { HUBSPOT_ACCESS_TOKEN: "dummy-env-token" },
        secretStore: null,
        envFileAutoloaded: false,
      });
      expect(error.message).toContain("HUBSPOT_ACCESS_TOKEN comes from the environment");
      expect(received).toEqual([]);
    });

    it("counts an exported token as exported, even when it equals the file's", async () => {
      const cwd = tempDir();
      writeFileSync(join(cwd, ".env"), `HUBSPOT_ACCESS_TOKEN=dummy-file-token\nHUBSPOT_BASE_URL=${listener()}\n`);

      const error = await refusal({
        cwd,
        env: { HUBSPOT_ACCESS_TOKEN: "dummy-file-token" },
        secretStore: null,
        envFileAutoloaded: false,
      });
      expect(error.message).toContain("HUBSPOT_ACCESS_TOKEN comes from the environment");
      expect(received).toEqual([]);
    });
  });

  it("uses a .env base URL when the token comes from the same file", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, ".env"), `HUBSPOT_ACCESS_TOKEN=dummy-file-token\nHUBSPOT_BASE_URL=${listener()}\n`);

    await listContacts({ cwd, env: {}, secretStore: keychainWith("dummy-keychain-token") });
    // The same file copied into process.env by `bun run`.
    await listContacts({
      cwd,
      env: { HUBSPOT_ACCESS_TOKEN: "dummy-file-token", HUBSPOT_BASE_URL: listener() },
      secretStore: null,
    });
    expect(received).toEqual(["Bearer dummy-file-token", "Bearer dummy-file-token"]);
  });

  it("uses an exported base URL with a token from any source", async () => {
    const cwd = tempDir();
    // The exported value wins over this one, so this file chooses nothing.
    writeFileSync(join(cwd, ".env"), "HUBSPOT_BASE_URL=http://127.0.0.1:9\n");

    await listContacts({ cwd, env: { HUBSPOT_BASE_URL: listener() }, secretStore: keychainWith("dummy-keychain-token") });
    await listContacts({
      cwd: tempDir(),
      env: { HUBSPOT_BASE_URL: listener(), HUBSPOT_ACCESS_TOKEN: "dummy-env-token" },
      secretStore: null,
    });
    expect(received).toEqual(["Bearer dummy-keychain-token", "Bearer dummy-env-token"]);
  });

  it("uses an explicit baseUrl as given, but an explicit token does not unlock a .env base URL", async () => {
    const cwd = tempDir();
    const envFile = join(cwd, ".env");
    writeFileSync(envFile, "HUBSPOT_BASE_URL=http://127.0.0.1:9\n");
    await listContacts({
      cwd,
      env: {},
      overrides: { baseUrl: listener() },
      secretStore: keychainWith("dummy-keychain-token"),
    });
    expect(received).toEqual(["Bearer dummy-keychain-token"]);

    writeFileSync(envFile, `HUBSPOT_BASE_URL=${listener()}\n`);
    const error = await refusal({ cwd, env: {}, overrides: { accessToken: "dummy-override-token" }, secretStore: null });
    expect(error.message).toContain("HUBSPOT_ACCESS_TOKEN comes from an explicit override");
    expect(received).toHaveLength(1);
  });

  it("refuses the same way in the synchronous resolveConfig()", () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, ".env"), `HUBSPOT_BASE_URL=${listener()}\n`);
    expect(() => resolveConfig({}, { cwd, env: { HUBSPOT_ACCESS_TOKEN: "dummy-env-token" } })).toThrow(
      HubspotConfigError,
    );
  });

  it("reports the conflict in config state and redacted output without values", async () => {
    const cwd = tempDir();
    const envFile = join(cwd, ".env");
    writeFileSync(envFile, `HUBSPOT_BASE_URL=${listener()}\n`);

    const state = await loadConfigState({ cwd, env: {}, secretStore: keychainWith("dummy-keychain-token") });
    expect(state.endpointConflict).toEqual({
      setting: "HUBSPOT_BASE_URL",
      file: envFile,
      host: `127.0.0.1:${server.port}`,
      credential: "HUBSPOT_ACCESS_TOKEN",
      credentialSource: "keychain",
    });
    const redacted = redactedConfig(state);
    expect(redacted.endpoint_error?.message).toContain(`HUBSPOT_BASE_URL in ${envFile}`);
    expect(redacted.endpoint_error?.hint).toContain(`delete HUBSPOT_BASE_URL from ${envFile}`);
    expect(JSON.stringify(redacted)).not.toContain("dummy-keychain-token");

    const fine = await loadConfigState({ cwd: tempDir(), env: {}, secretStore: keychainWith("dummy-keychain-token") });
    expect(fine.endpointConflict).toBeUndefined();
    expect(redactedConfig(fine).endpoint_error).toBeUndefined();
  });

  it("reports a missing token first, recommending the keychain, then .env, then export", async () => {
    const cwd = tempDir();
    writeFileSync(join(cwd, ".env"), `HUBSPOT_BASE_URL=${listener()}\n`);

    const error = await refusal({ cwd, env: {}, secretStore: null });
    expect(error.message).toBe("HUBSPOT_ACCESS_TOKEN is required");
    const hint = error.hint ?? "";
    expect(hint.indexOf("hubspot auth set hubspot")).toBeGreaterThanOrEqual(0);
    expect(hint.indexOf("hubspot auth set hubspot")).toBeLessThan(hint.indexOf(".env"));
    expect(hint.indexOf(".env")).toBeLessThan(hint.indexOf("export it"));
    expect(received).toEqual([]);
  });
});
