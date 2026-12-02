// Single source of UI strings (webview + extension host). Add a key to BOTH dictionaries;
// test/i18n.test.ts fails when the key sets differ. Placeholders use {name}.

export type Lang = "vi" | "en";
export type LangSetting = "auto" | Lang;

const en = {
  // webview
  "app.loading": "Loading...",
  "app.refresh": "Refresh",
  "app.skipped": "{n} unreadable lines skipped.",
  "overview.totalCost": "Total cost",
  "overview.outputTokens": "Output tokens",
  "overview.cacheRead": "Cache read",
  "overview.runningSessions": "Running sessions",
  "repos.title": "By repo",
  "repos.empty": "No usage found.",
  "repos.repo": "Repo",
  "repos.today": "Today",
  "repos.total": "Total",
  "repos.cost": "Cost",
  "repos.sessionsTip": "{n} sessions",
  "repos.partialTip": "Some model costs are unknown",
  "sessions.title": "Sessions",
  "sessions.hint": "Context advice at {compact}% (compact) / {warn}% (warn). Defaults are unverified; set in settings.",
  "sessions.empty": "No sessions.",
  "sessions.context": "Context",
  "sessions.contextTip": "{used} / {window} tokens",
  "advice.warn": "Context nearly full: /compact or /clear now",
  "advice.compact": "Consider /compact",
  "agents.title": "Subagents",
  "agents.fallback": "agent",
  "hardware.title": "Machine",
  "hardware.cpuHistory": "CPU history",
  "capacity.title": "Capacity",
  "capacity.schema": "schema",
  "capacity.noGpu": "no GPU",
  "capacity.ctx": "ctx",
  "capacity.parallel": "Parallel agents",
  "capacity.safe": "safe",
  "capacity.max": "max",
  "capacity.availableRam": "available RAM",
  "capacity.perAgent": "per agent",
  "capacity.model": "Model",
  "capacity.genTps": "gen t/s",
  "capacity.ttft": "TTFT",
  "capacity.peakRss": "Peak RSS",
  "capacity.recommended": "Recommended models",
  "ago.s": "{n}s ago",
  "ago.m": "{n}m ago",
  "ago.h": "{n}h ago",
  "ago.d": "{n}d ago",
  // extension host
  "ext.panelTitle": "AgentDeck",
  "ext.status.running": "running",
  "ext.status.ended": "ended",
  "ext.capacity.within": "{running} running, within the safe limit ({safe}, max {max}).",
  "ext.capacity.over": "{running} running exceeds the maximum ({max}): swap/OOM risk.",
  "ext.capacity.warn": "{running} running exceeds the safe limit ({safe}); maximum is {max}.",
  "ext.update.available": "AgentDeck {version} is available.",
  "ext.update.btnUpdate": "Update",
  "ext.update.btnSkip": "Skip this version",
  "ext.update.installed": "AgentDeck {version} installed. Reload to apply.",
  "ext.update.btnReload": "Reload",
  "ext.update.failed": "AgentDeck update failed: {reason}",
  "ext.token.prompt": "GitHub token for AgentDeck updates (stored in VS Code SecretStorage; empty = remove)",
  "ext.token.saved": "GitHub token saved.",
  "ext.token.cleared": "GitHub token removed.",
  "update.noToken": "Updates: no GitHub token (run \"AgentDeck: Set GitHub Token\")",
  "update.upToDate": "Updates: up to date",
  "update.available": "Update {version} available",
  "update.installed": "{version} installed: reload VS Code to apply",
  "update.error": "Update check failed, will retry later",
  "ext.auto.enabled": "Auto-update enabled. You are on the latest version.",
  "ext.auto.available": "Auto-update enabled. Version {version} found, installing.",
  "ext.auto.noToken": "Auto-update not enabled: no GitHub token.",
  "ext.auto.error": "Auto-update enabled, but the check failed. It will retry later.",
  "ext.auto.disabled": "Auto-update disabled (no network access).",
  "update.off": "Updates: off",
  "update.pending": "Updates: waiting for the next check",
  "update.btnEnable": "Enable auto-update",
  "update.btnDisable": "Disable",
  "ext.lang.pick": "AgentDeck language",
  "ext.lang.auto": "Auto (follow VS Code)",
  "advice.ok": "Context OK, no action needed",
  "sessions.windowAssumed": "Window assumed {window} tokens (unverified); for a 200K model set agentdeck.contextWindows",
  "app.language": "Language",
  "sessions.noContext": "No context data yet",
} as const;

export type StringKey = keyof typeof en;

const vi: Record<StringKey, string> = {
  "app.loading": "Đang tải...",
  "app.refresh": "Làm mới",
  "app.skipped": "Đã bỏ qua {n} dòng không đọc được.",
  "overview.totalCost": "Tổng chi phí",
  "overview.outputTokens": "Token đầu ra",
  "overview.cacheRead": "Đọc cache",
  "overview.runningSessions": "Phiên đang chạy",
  "repos.title": "Theo repo",
  "repos.empty": "Chưa có dữ liệu sử dụng.",
  "repos.repo": "Repo",
  "repos.today": "Hôm nay",
  "repos.total": "Tổng",
  "repos.cost": "Chi phí",
  "repos.sessionsTip": "{n} phiên",
  "repos.partialTip": "Một số model chưa biết chi phí",
  "sessions.title": "Phiên",
  "sessions.hint": "Gợi ý ngữ cảnh ở mức {compact}% (compact) / {warn}% (cảnh báo). Mặc định chưa được kiểm chứng; chỉnh trong cài đặt.",
  "sessions.empty": "Chưa có phiên nào.",
  "sessions.context": "Ngữ cảnh",
  "sessions.contextTip": "{used} / {window} token",
  "advice.warn": "Ngữ cảnh gần đầy: chạy /compact hoặc /clear ngay",
  "advice.compact": "Nên chạy /compact",
  "agents.title": "Subagent",
  "agents.fallback": "agent",
  "hardware.title": "Máy",
  "hardware.cpuHistory": "Lịch sử CPU",
  "capacity.title": "Năng lực",
  "capacity.schema": "schema",
  "capacity.noGpu": "không có GPU",
  "capacity.ctx": "ctx",
  "capacity.parallel": "Agent song song",
  "capacity.safe": "an toàn",
  "capacity.max": "tối đa",
  "capacity.availableRam": "RAM khả dụng",
  "capacity.perAgent": "mỗi agent",
  "capacity.model": "Model",
  "capacity.genTps": "gen t/s",
  "capacity.ttft": "TTFT",
  "capacity.peakRss": "RSS đỉnh",
  "capacity.recommended": "Model đề xuất",
  "ago.s": "{n} giây trước",
  "ago.m": "{n} phút trước",
  "ago.h": "{n} giờ trước",
  "ago.d": "{n} ngày trước",
  "ext.panelTitle": "AgentDeck",
  "ext.status.running": "đang chạy",
  "ext.status.ended": "đã kết thúc",
  "ext.capacity.within": "{running} đang chạy, trong giới hạn an toàn ({safe}, tối đa {max}).",
  "ext.capacity.over": "{running} đang chạy vượt mức tối đa ({max}): nguy cơ swap/OOM.",
  "ext.capacity.warn": "{running} đang chạy vượt giới hạn an toàn ({safe}); tối đa là {max}.",
  "ext.update.available": "AgentDeck {version} đã có bản mới.",
  "ext.update.btnUpdate": "Cập nhật",
  "ext.update.btnSkip": "Bỏ qua phiên bản này",
  "ext.update.installed": "Đã cài AgentDeck {version}. Tải lại VS Code để áp dụng.",
  "ext.update.btnReload": "Tải lại",
  "ext.update.failed": "Cập nhật AgentDeck thất bại: {reason}",
  "ext.token.prompt": "GitHub token cho cập nhật AgentDeck (lưu trong SecretStorage của VS Code; để trống = xoá)",
  "ext.token.saved": "Đã lưu GitHub token.",
  "ext.token.cleared": "Đã xoá GitHub token.",
  "update.noToken": "Cập nhật: chưa có GitHub token (chạy \"AgentDeck: Đặt GitHub Token\")",
  "update.upToDate": "Cập nhật: đang là bản mới nhất",
  "update.available": "Có bản cập nhật {version}",
  "update.installed": "Đã cài {version}: tải lại VS Code để áp dụng",
  "update.error": "Kiểm tra cập nhật lỗi, sẽ thử lại sau",
  "ext.auto.enabled": "Đã bật tự cập nhật. Bạn đang dùng bản mới nhất.",
  "ext.auto.available": "Đã bật tự cập nhật. Tìm thấy bản {version}, đang cài.",
  "ext.auto.noToken": "Chưa bật tự cập nhật: không có GitHub token.",
  "ext.auto.error": "Đã bật tự cập nhật nhưng lần kiểm tra lỗi. Sẽ thử lại sau.",
  "ext.auto.disabled": "Đã tắt tự cập nhật (không gọi mạng).",
  "update.off": "Cập nhật: đang tắt",
  "update.pending": "Cập nhật: chờ lần kiểm tra tiếp theo",
  "update.btnEnable": "Bật tự cập nhật",
  "update.btnDisable": "Tắt",
  "ext.lang.pick": "Ngôn ngữ AgentDeck",
  "ext.lang.auto": "Tự động (theo VS Code)",
  "advice.ok": "Ngữ cảnh ổn, chưa cần làm gì",
  "sessions.windowAssumed": "Cửa sổ giả định {window} token (chưa xác nhận); model 200K thì đặt agentdeck.contextWindows",
  "app.language": "Ngôn ngữ",
  "sessions.noContext": "Chưa có dữ liệu ngữ cảnh",
};

export const DICTIONARIES: Record<Lang, Record<StringKey, string>> = { en, vi };

/** "auto" follows the VS Code UI language: vi* -> Vietnamese, anything else -> English. */
export function resolveLang(setting: unknown, vscodeLanguage: string): Lang {
  if (setting === "vi" || setting === "en") return setting;
  return /^vi(-|$)/i.test(vscodeLanguage) ? "vi" : "en";
}

export function t(lang: Lang, key: StringKey, vars?: Record<string, string | number>): string {
  const raw = DICTIONARIES[lang][key];
  return vars ? raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : raw;
}

/** Accepts only the three allowed values (used for webview messages and settings). */
export function parseLangSetting(v: unknown): LangSetting | null {
  return v === "auto" || v === "vi" || v === "en" ? v : null;
}

export const localeOf = (lang: Lang): string => (lang === "vi" ? "vi-VN" : "en-US");

/** Session label: "Name (shortid)", or just the short id when the session has no name. */
export function sessionLabel(sessionId: string, name: string): string {
  const id = sessionId.slice(0, 8);
  const n = name.trim();
  return n ? `${n} (${id})` : id;
}
