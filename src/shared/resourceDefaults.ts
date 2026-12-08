import type { ResourceSettings } from "./protocol";

/** Defaults of agentdeck.resourceWarning.* (also used by the Settings page "Reset" button). */
export const RESOURCE_DEFAULTS: ResourceSettings = {
  enabled: true,
  ramPercent: 75,
  diskPercent: 75,
  criticalPercent: 90,
  cooldownMinutes: 30,
  excludeDrives: [],
};
