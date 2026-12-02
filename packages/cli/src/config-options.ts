import type { LoadConfigOptions } from "@hubspot-toolkit/sdk";

/**
 * True for the entry path of a `bun build --compile` executable. Bun serves the bundled code
 * from its embedded file system: `/$bunfs/root/...` on macOS and Linux, `B:\~BUN\root\...` on
 * Windows.
 */
export function isStandaloneBinary(mainPath: string): boolean {
  return mainPath.startsWith("/$bunfs/") || /^[A-Za-z]:[\\/]~BUN[\\/]/.test(mainPath);
}

/**
 * Options every CLI config lookup shares, so API commands, `config show` and `auth` agree.
 *
 * The release binary is built with --no-compile-autoload-dotenv, so Bun copies nothing from
 * ./.env into its environment and exported values are used as given. Under `bun run`, Bun copies
 * ./.env into process.env first, so the SDK keeps counting a process value equal to the file's
 * as coming from the file. If detection fails, the SDK falls back to that stricter rule.
 */
export function cliConfigOptions(mainPath: string = currentMain()): Pick<LoadConfigOptions, "envFileAutoloaded"> {
  return { envFileAutoloaded: !isStandaloneBinary(mainPath) };
}

function currentMain(): string {
  return typeof Bun === "undefined" ? "" : Bun.main;
}
