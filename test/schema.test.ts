import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import { HANDOFF_DEFAULTS, validateIncoming } from "../src/extension/handoff/config";

// Cross-check: the plugin's JSON Schema (fixture, source in SOURCE.txt) and agentdeck's validator must agree.
const schema = JSON.parse(readFileSync(join(__dirname, "fixtures", "handoff", "session-handoff.config.schema.json"), "utf8"));
const Ctor = ((Ajv2020 as unknown as { default?: typeof Ajv2020 }).default ?? Ajv2020) as typeof Ajv2020;
const validate = new Ctor({ strict: false }).compile(schema);

// [key, value, valid] (same vectors as the plugin's own schema test; fixture at commit ef22dfe, plugin 0.2.1)
const CASES: [string, unknown, boolean][] = [
  ["mode", "off", true], ["mode", "remind", true], ["mode", "auto", true], ["mode", "bogus", false], ["mode", 1, false],
  ["remindAt", 50, true], ["remindAt", 100, true], ["remindAt", 0.5, true], ["remindAt", 0, false], ["remindAt", 101, false], ["remindAt", "70", false], ["remindAt", -1, false],
  ["autoAt", 85, true], ["autoAt", 100, true], ["autoAt", 0, false], ["autoAt", 150, false], ["autoAt", null, false],
  ["contextWindow", 200000, true], ["contextWindow", 1000, true], ["contextWindow", 999, false], ["contextWindow", "1000000", false],
  ["contextWindow", { default: 1000000, haiku: 200000 }, true], ["contextWindow", {}, false], ["contextWindow", { a: 5 }, false], ["contextWindow", { a: "x" }, false], ["contextWindow", [1000], false],
  ["maxChain", 1, true], ["maxChain", 20, true], ["maxChain", 0, false], ["maxChain", 21, false], ["maxChain", 2.5, false], ["maxChain", "3", false],
  ["continue", true, true], ["continue", false, true], ["continue", "yes", false], ["continue", 1, false],
  ["handoffDir", "docs/handoff", true], ["handoffDir", "~/.claude/session-handoff", true], ["handoffDir", "~", true], ["handoffDir", "C:\\data\\handoff\\x", true], ["handoffDir", "/opt/data/handoff", true],
  ["handoffDir", "", false], ["handoffDir", "   ", false], ["handoffDir", "../evil", false], ["handoffDir", "a/../b", false], ["handoffDir", "a\\..\\b", false], ["handoffDir", "~/..", false], ["handoffDir", 5, false], ["handoffDir", "a..b/c", true],
  ["continueMode", "headless", true], ["continueMode", "terminal", true], ["continueMode", "window", false], ["continueMode", true, false], ["continueMode", "", false],
  ["archiveAfterDays", 1, true], ["archiveAfterDays", 30, true], ["archiveAfterDays", 3650, true], ["archiveAfterDays", 0, false], ["archiveAfterDays", 3651, false], ["archiveAfterDays", 7.5, false], ["archiveAfterDays", "30", false],
  ["maxHandoffTokens", 500, true], ["maxHandoffTokens", 3000, true], ["maxHandoffTokens", 50000, true], ["maxHandoffTokens", 499, false], ["maxHandoffTokens", 50001, false], ["maxHandoffTokens", 1000.5, false], ["maxHandoffTokens", null, false],
  ["perSubmodule", true, true], ["perSubmodule", false, true], ["perSubmodule", "true", false],
  ["gitnexusIndex", "off", true], ["gitnexusIndex", "auto", true], ["gitnexusIndex", "on", false],
  ["language", "auto", true], ["language", "vi", true], ["language", "en", true], ["language", "fr", false],
];

describe("plugin schema vs agentdeck validator", () => {
  it("agree on every key/value case", () => {
    for (const [key, value, valid] of CASES) {
      const doc = { [key]: value };
      expect(validate(doc), `schema ${JSON.stringify(doc)}`).toBe(valid);
      const r = validateIncoming(doc);
      expect(r.errors.length === 0, `validator ${JSON.stringify(doc)}`).toBe(valid);
      expect(key in r.value, `kept only when valid ${JSON.stringify(doc)}`).toBe(valid);
    }
  });

  it("defaults equal the schema defaults and keys match exactly", () => {
    expect(Object.keys(schema.properties).sort()).toEqual(Object.keys(HANDOFF_DEFAULTS).sort());
    for (const [k, def] of Object.entries(HANDOFF_DEFAULTS)) expect(schema.properties[k].default, k).toEqual(def);
    expect(schema.additionalProperties).toBe(true);
  });

  it("schema examples are valid for both; unknown keys are allowed and never kept", () => {
    for (const ex of schema.examples) {
      expect(validate(ex)).toBe(true);
      expect(validateIncoming(ex).errors).toEqual([]);
    }
    const r = validateIncoming({ mode: "auto", futureKey: { x: 1 } });
    expect(r.errors).toEqual([]);
    expect(Object.keys(r.value)).toEqual(["mode"]);
  });

  it("validator-only rules (not expressible in the schema): system dirs rejected, normalization", () => {
    for (const d of ["/etc/handoff", "/usr", "/", "C:\\Windows\\x", "C:/", "/home", "C:\\Program Files\\x"]) {
      expect(validateIncoming({ handoffDir: d }).errors.map((e) => e.code), d).toEqual(["handoffDir"]);
    }
    expect(validateIncoming({ handoffDir: " ./docs\\handoff/ " }).value.handoffDir).toBe("docs/handoff");
    expect(validateIncoming({ handoffDir: "/opt/data/h/" }).value.handoffDir).toBe("/opt/data/h");
  });
});
