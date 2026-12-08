// Settings that steer the updater or point at local paths must never come from a workspace
// (.vscode/settings.json is attacker-controlled in a cloned repo). package.json marks them
// "scope": "machine"; this helper is the second layer: it reads only user-level (global) values.

/** Subset of vscode.WorkspaceConfiguration.inspect() result that we rely on. */
export interface InspectLike<T> {
  defaultValue?: T;
  globalValue?: T;
  workspaceValue?: T;
  workspaceFolderValue?: T;
}

export interface InspectableConfig {
  inspect<T>(section: string): InspectLike<T> | undefined;
}

/** globalValue, else defaultValue; workspaceValue / workspaceFolderValue are never consulted. */
export function readMachineSetting<T>(cfg: InspectableConfig, key: string): T | undefined {
  const i = cfg.inspect<T>(key);
  return i?.globalValue ?? i?.defaultValue;
}

/** Keys (full names) that must stay machine-scoped and restricted in untrusted workspaces. */
export const MACHINE_SCOPED_SETTINGS = [
  "agentdeck.update.mode",
  "agentdeck.update.repo",
  "agentdeck.update.intervalHours",
  "agentdeck.claudeDir",
  "agentdeck.capacityPath",
  "agentdeck.repos",
  "agentdeck.resourceWarning.enabled",
  "agentdeck.resourceWarning.ramPercent",
  "agentdeck.resourceWarning.diskPercent",
  "agentdeck.resourceWarning.criticalPercent",
  "agentdeck.resourceWarning.cooldownMinutes",
  "agentdeck.resourceWarning.excludeDrives",
] as const;
