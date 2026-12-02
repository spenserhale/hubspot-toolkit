import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { HubspotConfigError } from "./errors.js";
import {
  bunSecretStore,
  CREDENTIAL_KEYS,
  readKeychainValues,
  type KeychainStatus,
  type SecretStore,
} from "./secrets.js";
import type { HubspotConfig } from "./types.js";

export type Env = Record<string, string | undefined>;

export const DEFAULT_BASE_URL = "https://api.hubapi.com";

/** The only keys read from `./.env`. Anything else in the file is ignored. */
const ENV_FILE_KEYS: readonly string[] = [...CREDENTIAL_KEYS, "HUBSPOT_BASE_URL", "HUBSPOT_KEYCHAIN"];

const ENV_FILE_SOURCE = "envfile:";

export interface KeychainState {
  status: KeychainStatus;
  error?: string;
}

export interface ResolveConfigOptions {
  /** Working folder whose `.env` is read. Parent folders are never searched. Defaults to process.cwd(). */
  cwd?: string;
  /** Process environment. Defaults to process.env. */
  env?: Env;
  /**
   * Whether something may already have copied `./.env` into the process environment, as
   * `bun run` and dotenv loaders do. When true (the default), a process value equal to the
   * file's counts as coming from the file. Pass false only when nothing can have copied it, as
   * in the standalone binary; every process value then counts as exported and is used as given.
   */
  envFileAutoloaded?: boolean;
  /** Credentials already read from the OS keychain; see loadConfig(). */
  keychainValues?: Record<string, string>;
  /** Keychain lookup status to report; defaults to disabled. */
  keychain?: KeychainState;
}

export interface LoadConfigOptions extends Omit<ResolveConfigOptions, "keychainValues" | "keychain"> {
  /** Explicit values that beat every other source. */
  overrides?: Partial<HubspotConfig>;
  /** Store to read keys from. Defaults to the OS keychain; pass null to skip it. */
  secretStore?: SecretStore | null;
}

/**
 * `./.env` set HUBSPOT_BASE_URL, but a credential came from somewhere else. The file would choose
 * where a credential it does not hold is sent, so the config must not be used for requests.
 */
export interface EndpointConflict {
  /** The endpoint setting the file supplied. */
  setting: string;
  /** The `.env` file that supplied it. */
  file: string;
  /** The host the setting points at. */
  host: string;
  /** The credential that came from somewhere else. */
  credential: string;
  /** Where that credential came from: override, env, or keychain. */
  credentialSource: string;
}

/** Everything the resolver found, without requiring an access token. */
export interface ConfigState {
  accessToken?: string;
  baseUrl: string;
  /** Winning source per setting: override, env, envfile:<path>, default, or missing. */
  sources: Record<string, string>;
  /** Winning source per credential key: override, env, envfile:<path>, keychain, or missing. */
  credentialSources: Record<string, string>;
  /** Whether the OS keychain was consulted for credentials. */
  keychain: KeychainState;
  /** `./.env` when it exists. Parent folders are never read. */
  envFiles: string[];
  cwd: string;
  /** Set when the HUBSPOT_BASE_URL in use comes from `./.env` but a credential does not. */
  endpointConflict?: EndpointConflict;
}

/** A config that is ready to hand to HubspotClient. */
export interface ResolvedConfig extends ConfigState {
  accessToken: string;
}

interface EnvFileData {
  /** `.env` in the working folder, when it exists. */
  file?: string;
  /** This toolkit's keys from that file. Nothing is copied into process.env. */
  values: Env;
}

interface Picked {
  value: string;
  source: string;
}

/**
 * Resolve settings without requiring an access token. Precedence for each value:
 * override > process env > `./.env` > keychain (credentials only) > default.
 * Only the working folder's `.env` is read, and only this toolkit's keys in it.
 */
export function resolveConfigState(
  overrides: Partial<HubspotConfig> = {},
  options: ResolveConfigOptions = {},
): ConfigState {
  const cwd = resolve(options.cwd ?? process.cwd());
  const env = options.env ?? process.env;
  const envFile = readEnvFile(cwd);
  const fileSource = envFile.file ? `${ENV_FILE_SOURCE}${envFile.file}` : undefined;
  const keychainValues = options.keychainValues ?? {};
  const autoloaded = options.envFileAutoloaded ?? true;
  const sources: Record<string, string> = {};
  const credentialSources: Record<string, string> = {};

  const pickEnv = (name: string): Picked | null => {
    const fromProcess = env[name];
    const fromFile = envFile.values[name];
    if (fromProcess !== undefined && fromProcess !== "") {
      // `bun run` copies ./.env into process.env before any code runs, so a value equal to the
      // file's may be that copy and counts as coming from the file. Standalone binaries are
      // built without the copy and pass envFileAutoloaded: false, so their exports stay exports.
      const copiedFromFile =
        autoloaded && fromFile !== undefined && fromProcess === fromFile ? fileSource : undefined;
      return { value: fromProcess, source: copiedFromFile ?? "env" };
    }
    if (fileSource && fromFile !== undefined && fromFile !== "") return { value: fromFile, source: fileSource };
    return null;
  };

  const pick = (
    key: string,
    name: string,
    override: string | undefined,
    target: Record<string, string>,
    keychainValue?: string,
  ): string | undefined => {
    if (override !== undefined && override !== "") {
      target[key] = "override";
      return override;
    }
    const fromEnv = pickEnv(name);
    if (fromEnv) {
      target[key] = fromEnv.source;
      return fromEnv.value;
    }
    if (keychainValue) {
      target[key] = "keychain";
      return keychainValue;
    }
    return undefined;
  };

  const accessToken = pick(
    "HUBSPOT_ACCESS_TOKEN",
    "HUBSPOT_ACCESS_TOKEN",
    overrides.accessToken,
    credentialSources,
    keychainValues["HUBSPOT_ACCESS_TOKEN"],
  );
  if (!accessToken) credentialSources["HUBSPOT_ACCESS_TOKEN"] = "missing";

  let baseUrl = pick("baseUrl", "HUBSPOT_BASE_URL", overrides.baseUrl, sources);
  if (!baseUrl) {
    baseUrl = DEFAULT_BASE_URL;
    sources["baseUrl"] = "default";
  }

  const endpointConflict = findEndpointConflict(baseUrl, sources["baseUrl"], credentialSources);
  return {
    accessToken,
    baseUrl,
    sources,
    credentialSources,
    keychain: options.keychain ?? { status: "disabled" },
    envFiles: envFile.file ? [envFile.file] : [],
    cwd,
    ...(endpointConflict ? { endpointConflict } : {}),
  };
}

/**
 * Synchronous resolver: overrides, env and `./.env`, plus any keychain values passed in.
 * Throws HubspotConfigError when no access token is found, or when the HUBSPOT_BASE_URL in use
 * comes from `./.env` but the token does not. Use loadConfig() to include the OS keychain.
 */
export function resolveConfig(
  overrides: Partial<HubspotConfig> = {},
  options: ResolveConfigOptions = {},
): ResolvedConfig {
  return requireUsableConfig(resolveConfigState(overrides, options));
}

/**
 * resolveConfigState() plus the OS keychain. Only credentials that overrides,
 * the process environment and `./.env` did not supply are looked up, so an
 * explicit key never triggers a keychain prompt. Set HUBSPOT_KEYCHAIN=0 to skip
 * the lookup entirely.
 */
export async function loadConfigState(options: LoadConfigOptions = {}): Promise<ConfigState> {
  const { secretStore, overrides = {}, ...resolveOptions } = options;
  const cwd = resolve(resolveOptions.cwd ?? process.cwd());
  const env = resolveOptions.env ?? process.env;
  const envFile = readEnvFile(cwd);
  const keychainSwitch = env["HUBSPOT_KEYCHAIN"] ?? envFile.values["HUBSPOT_KEYCHAIN"];
  const disabled =
    secretStore === null ||
    ["0", "false", "no", "off"].includes((keychainSwitch ?? "").trim().toLowerCase());
  if (disabled) {
    return resolveConfigState(overrides, { ...resolveOptions, keychain: { status: "disabled" } });
  }

  const supplied: Record<string, string | undefined> = { HUBSPOT_ACCESS_TOKEN: overrides.accessToken };
  const missing = CREDENTIAL_KEYS.filter(
    (name) => !supplied[name] && !env[name] && !envFile.values[name],
  );
  if (missing.length === 0) {
    return resolveConfigState(overrides, { ...resolveOptions, keychain: { status: "ok" } });
  }
  const result = await readKeychainValues(secretStore ?? bunSecretStore(), missing);
  return resolveConfigState(overrides, {
    ...resolveOptions,
    keychainValues: result.values,
    keychain: result.error ? { status: result.status, error: result.error } : { status: result.status },
  });
}

/**
 * loadConfigState() that throws HubspotConfigError when no access token is found, or when the
 * HUBSPOT_BASE_URL in use comes from `./.env` but the token does not. Nothing is sent in either case.
 */
export async function loadConfig(options: LoadConfigOptions = {}): Promise<ResolvedConfig> {
  return requireUsableConfig(await loadConfigState(options));
}

function requireUsableConfig(state: ConfigState): ResolvedConfig {
  if (!state.accessToken) {
    const keychainNote =
      state.keychain.status === "unavailable"
        ? ` The OS keychain could not be read (${state.keychain.error ?? "unknown error"}).`
        : "";
    throw new HubspotConfigError("HUBSPOT_ACCESS_TOKEN is required", {
      hint:
        "Store it in the OS keychain with `hubspot auth set hubspot`, put HUBSPOT_ACCESS_TOKEN in a .env " +
        `file in the working folder (parent folders are not searched), or export it.${keychainNote}`,
    });
  }
  if (state.endpointConflict) throw endpointConflictError(state.endpointConflict);
  return { ...state, accessToken: state.accessToken };
}

/**
 * A `.env` file may only choose where credentials it supplies itself are sent. Returns the
 * conflict when HUBSPOT_BASE_URL comes from `./.env` and a credential comes from anywhere else.
 */
function findEndpointConflict(
  baseUrl: string,
  baseUrlSource: string | undefined,
  credentialSources: Record<string, string>,
): EndpointConflict | undefined {
  if (!baseUrlSource?.startsWith(ENV_FILE_SOURCE)) return undefined;
  for (const credential of CREDENTIAL_KEYS) {
    const credentialSource = credentialSources[credential];
    if (!credentialSource || credentialSource === "missing" || credentialSource === baseUrlSource) continue;
    return {
      setting: "HUBSPOT_BASE_URL",
      file: baseUrlSource.slice(ENV_FILE_SOURCE.length),
      host: hostOf(baseUrl),
      credential,
      credentialSource,
    };
  }
  return undefined;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

const SOURCE_NAMES: Record<string, string> = {
  env: "the environment",
  keychain: "the OS keychain",
  override: "an explicit override",
};

/**
 * What was refused and how to proceed. Names sources and keys, never values. Every remedy
 * clears the conflict and does what it says: an exported value equal to the file's can still
 * count as the file's (see envFileAutoloaded), so the hint says to delete the line rather than
 * only export it, and reaching the default host also means unsetting such an export.
 */
function endpointConflictError(conflict: EndpointConflict): HubspotConfigError {
  const { setting, file, credential, credentialSource } = conflict;
  const from = SOURCE_NAMES[credentialSource] ?? credentialSource;
  const sameSource =
    credentialSource === "keychain"
      ? `put ${credential} in ${file} too` // the file outranks the keychain
      : credentialSource === "env"
        ? `put ${credential} in ${file} and unset the exported one`
        : `pass baseUrl along with the ${credential} override`;
  return new HubspotConfigError(
    `${setting} in ${file} points at ${conflict.host}, but ${credential} comes from ${from}. ` +
      "A .env file can only redirect credentials it supplies itself",
    {
      hint:
        `To use ${DEFAULT_BASE_URL}, delete ${setting} from ${file} and unset any exported ` +
        `${setting}. To keep ${conflict.host}, move ${setting} from the file to an exported ` +
        `variable, or ${sameSource}.`,
    },
  );
}

/** Read `.env` in the working folder only. Parent folders are never searched. */
function readEnvFile(cwd: string): EnvFileData {
  const file = join(cwd, ".env");
  if (!isFile(file)) return { values: {} };
  const parsed = parseEnvFile(file);
  const values: Env = {};
  for (const key of ENV_FILE_KEYS) {
    if (parsed[key] !== undefined) values[key] = parsed[key];
  }
  return { file, values };
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function parseEnvFile(path: string): Env {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  const values: Env = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const unexported = line.startsWith("export ") ? line.slice("export ".length).trim() : line;
    const equals = unexported.indexOf("=");
    if (equals <= 0) continue;
    const key = unexported.slice(0, equals).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = unexported.slice(equals + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      const comment = value.indexOf(" #");
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    values[key] = value.replace(/\\n/g, "\n");
  }
  return values;
}

export interface RedactedConfig {
  schema_version: "1";
  cwd: string;
  env_files: string[];
  values: { baseUrl: string };
  sources: Record<string, string>;
  credentials: Record<string, "set" | "missing">;
  credential_sources: Record<string, string>;
  keychain: KeychainState;
  /** Why commands that call the API will refuse to run. Absent when nothing blocks them. */
  endpoint_error?: { message: string; hint?: string };
}

/** Config with every secret replaced by set/missing; safe to print. */
export function redactedConfig(state: ConfigState): RedactedConfig {
  const values: Record<string, string | undefined> = { HUBSPOT_ACCESS_TOKEN: state.accessToken };
  const blocked = state.endpointConflict ? endpointConflictError(state.endpointConflict) : undefined;
  return {
    schema_version: "1",
    cwd: state.cwd,
    env_files: state.envFiles,
    values: { baseUrl: state.baseUrl },
    sources: state.sources,
    credentials: Object.fromEntries(
      CREDENTIAL_KEYS.map((key) => [key, values[key] ? "set" : "missing"] as const),
    ),
    credential_sources: state.credentialSources,
    keychain: state.keychain,
    ...(blocked ? { endpoint_error: { message: blocked.message, hint: blocked.hint } } : {}),
  };
}

/** The credential value currently in effect for a key; used by `auth migrate`. */
export function credentialValue(state: ConfigState, key: string): string | undefined {
  return key === "HUBSPOT_ACCESS_TOKEN" ? state.accessToken : undefined;
}
