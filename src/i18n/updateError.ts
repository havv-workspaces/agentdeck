import { type Lang, t } from "./strings";

// Maps an update failure to a user-facing sentence. Inputs are only a status code, the configured repo
// and a retry hint: no token, no account name, no response body can reach the message.
export interface UpdateErrorInfo {
  status?: number;
  /** stable error code from UpdateError */
  code?: "no-checksum";
  repo: string;
  retryMin?: number;
}

export function describeUpdateError(lang: Lang, e: UpdateErrorInfo): string {
  if (e.code === "no-checksum") return t(lang, "update.err.noChecksum");
  const status = e.status;
  if (status === undefined) return t(lang, "update.err.network");
  if (status === 404) return t(lang, "update.err.notFound", { repo: e.repo, status });
  if (status === 401) return t(lang, "update.err.unauthorized");
  if (status === 403 || status === 429)
    return t(lang, "update.err.forbidden", { retry: e.retryMin ? t(lang, "update.err.retry", { min: e.retryMin }) : "" });
  return t(lang, "update.err.http", { status });
}
