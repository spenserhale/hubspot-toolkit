import { buildCommand } from "@stricli/core";
import { loadConfigState, redactedConfig } from "@hubspot-toolkit/sdk";
import { cliConfigOptions } from "../../config-options.js";
import { handleError } from "../../handle-error.js";
import { formatOutput, outputFlags, type OutputFlags } from "../../output.js";

export const showConfigCommand = buildCommand({
  docs: {
    brief: "Show resolved config with secrets redacted",
    fullDescription:
      "Prints each setting with the source that won (env, envfile:<path>, keychain, default, or " +
      "missing) and the OS keychain status (ok, disabled, or unavailable). Credential values are " +
      "shown only as set or missing. Only .env in the working folder is read. When the HUBSPOT_BASE_URL in " +
      "use comes from that file but the token does not, endpoint_error says why API commands refuse to run.",
  },
  parameters: { flags: { ...outputFlags } },
  async func(this: void, flags: OutputFlags) {
    try {
      console.log(formatOutput(redactedConfig(await loadConfigState(cliConfigOptions())), flags));
    } catch (err) {
      handleError(err);
    }
  },
});
