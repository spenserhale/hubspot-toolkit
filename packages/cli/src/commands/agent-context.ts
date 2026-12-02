import { buildCommand } from "@stricli/core";

const CATALOG = {
  name: "hubspot",
  version: "0.2.0",
  description: "Agent-native CLI for HubSpot CRM objects (generic engine — contacts, companies, deals, tickets, and custom objects)",
  env: ["HUBSPOT_ACCESS_TOKEN", "HUBSPOT_BASE_URL?", "HUBSPOT_KEYCHAIN?"],
  auth: "HubSpot private app access token (Settings -> Integrations -> Private Apps), sent as a Bearer token. Preferred: store it in the OS keychain with `hubspot auth set hubspot` (hidden prompt) or `... | hubspot auth set hubspot --stdin` (service hubspot-toolkit, entry HUBSPOT_ACCESS_TOKEN). Otherwise put it in .env in the working folder (parent folders are not searched), or export it. Never pass it as an argument. When several are set, process env beats ./.env, which beats the keychain. HUBSPOT_BASE_URL from ./.env is used only when HUBSPOT_ACCESS_TOKEN comes from the same file; otherwise API commands exit 3 before sending anything, while config show and auth commands still run. HUBSPOT_KEYCHAIN=0 skips the keychain.",
  exitCodes: { network: 1, validation: 2, config: 3, notFound: 4, auth: 5, rateLimit: 6, dryRun: 0 },
  outputFormats: { default: "toon", flags: ["--toon", "--json", "--csv (list commands only)"] },
  objectTypes: "Any HubSpot object type slug works: contacts, companies, deals, tickets, or a custom object's fully-qualified name / typeId.",
  groups: {
    objects: [
      "list", "get", "create", "update", "delete", "search",
      "batch-create", "batch-read", "batch-update", "batch-delete",
    ],
    properties: ["list", "get"],
    associations: ["list", "create", "delete"],
    auth: ["set", "list", "delete", "migrate"],
    config: ["show"],
  },
  topLevel: ["agent-context", "upgrade"],
  notes: [
    "auth set reads the token from a hidden TTY prompt or --stdin only; without a TTY and without --stdin it exits 2. auth delete requires --yes. auth migrate copies a ./.env token into the keychain but never edits files.",
    "auth list and config show never print credential values; they report set/missing and the winning source (env, envfile:<path>, keychain, missing). config show also reports endpoint_error when the HUBSPOT_BASE_URL in use comes from ./.env but the token does not.",
    "delete/batch-delete archive (soft-delete) the object — HubSpot's DELETE endpoint does not permanently purge records.",
    "create/update/delete/batch-* mutation commands support --dry-run to validate and preview the payload without calling the API.",
    "associations create/delete use the default association type between the two object types; use the HubSpot UI for custom association type IDs.",
    "`hubspot upgrade` self-updates the standalone binary install (see install.sh); it's a no-op error when running via `bun run`/npm.",
  ],
} as const;

export const agentContextCommand = buildCommand({
  docs: { brief: "Print machine-readable command catalog (JSON)" },
  parameters: { flags: {} },
  async func(this: void) {
    console.log(JSON.stringify(CATALOG, null, 2));
  },
});
