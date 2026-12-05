// Keys the session-handoff plugin honours ONLY from the user config (~/.claude/session-handoff.json).
// Mirrors USER_ONLY_KEYS in the plugin's scripts/lib/config.ts (commit ef22dfe, plugin 0.2.1).
// Pure (no node imports) so the webview can use it too.

export const USER_ONLY_KEYS = ["mode", "remindAt", "autoAt", "contextWindow", "continue", "continueMode", "maxChain", "gitnexusIndex"] as const;

export const isUserOnlyKey = (k: string): boolean => (USER_ONLY_KEYS as readonly string[]).includes(k);
