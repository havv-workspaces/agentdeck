# agentdeck — thiết kế (M0)

Trạng thái: v0.1 (kế hoạch đã được user duyệt). Mục "Cần user xác nhận" ở cuối.

## 1. Mục tiêu và ngoài phạm vi

Mục tiêu: trong VS Code, xem (a) token/chi phí Claude Code theo repo/submodule, (b) các phiên/agent đang chạy và % ngữ cảnh đã dùng kèm khuyến nghị compact/clear, (c) RAM/CPU máy, (d) khối "capacity" tuỳ chọn đọc từ file do công cụ khác sinh ra.

Ngoài phạm vi v0.1: GPU (hiển thị `n/a`), xuất `usage.json`, gọi mạng, telemetry, đọc nội dung hội thoại.

## 2. Kiến trúc

```
~/.claude/projects/**/*.jsonl                 --\
~/.claude/sessions/*.json                     ---+--> extension host (Node) --postMessage--> webview (React)
~/.claude/projects/**/subagents/*.meta.json   --/        |
os (RAM/CPU)  -------------------------------------------/
capacityPath (tuỳ chọn) ---------------------------------/
```

- `src/extension/` (Node): parser tăng dần, watcher, gán repo, tổng hợp, đo phần cứng, host webview.
- `src/shared/protocol.ts`: kiểu dữ liệu dùng chung host <-> webview (chỉ số liệu).
- `webview/`: React + Vite, chỉ hiển thị, không truy cập file hệ thống.
- Build: esbuild (host -> `dist/extension.js`), Vite (webview -> `dist/webview/`), vitest, `vsce package`.

## 3. Định dạng `~/.claude` (khảo sát bằng script chỉ liệt kê TÊN KHOÁ)

Không có tài liệu chính thức; suy ra từ máy thật (17 file jsonl, ~75 MB, ~5.5k dòng). Parser bỏ qua mọi loại bản ghi lạ.

Dòng jsonl: trường chung `type`, `sessionId`, `timestamp`, `cwd`, `version`, `isSidechain`, `agentId`. Các `type` thấy: `user`, `assistant`, `attachment`, `system`, `cost-state`, `mode`, `ai-title`, `last-prompt`, `queue-operation`, `api-request*`, `data-flow-records`, `file-history-*`, `session-owner`, `tools-used`, `fork-context-ref`, `derived-from`. Chỉ `assistant` và `cost-state` được parse.

- `assistant`: `message.id`, `message.model`, `message.usage.{input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens}`, `cwd`, `timestamp`, `isSidechain`, `agentId`.
  - Một `message.id` xuất hiện NHIỀU dòng (streaming; khảo sát: 729 dòng trùng, usage trùng khớp) -> bắt buộc khử trùng theo `(sessionId, message.id)`.
- `cost-state`: `sessionId`, `totalCostUSD`, `hasUnknownModelCost`, `modelUsage.<model>.{inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens, costUSD, ...}`. Lấy bản mới nhất theo `sessionId` (cuối file thắng). Chưa kiểm chứng: cost-state có gồm chi phí subagent hay không (khảo sát: cost-state chỉ nằm ở file phiên chính).
- Subagent: `projects/<proj>/<sessionId>/subagents/agent-<agentId>.jsonl` + `agent-<agentId>.meta.json`.
- Tên thư mục `projects/<proj>` mã hoá đường dẫn: KHÔNG dùng để gán repo; dùng `cwd` từng dòng.

## 4. Whitelist trường (ĐỀ XUẤT, cần user xác nhận)

Tên khoá thật trong `sessions/*.json`: `pid, sessionId, cwd, startedAt, procStart, version, peerProtocol, peerFeatures, kind, entrypoint, pidDomain, asksForConvertedSkills, messagingSocketPath, name, nameSource, nameSince, status, updatedAt, statusUpdatedAt`.

Whitelist đề xuất cho `sessions/*.json` (chỉ đọc các khoá này, bỏ phần còn lại ngay khi parse):

| Khoá | Dùng để |
|---|---|
| `pid` | kiểm tra tiến trình còn sống (`process.kill(pid, 0)`) |
| `sessionId` | nối với jsonl |
| `cwd` | gán repo |
| `name` | tên phiên, CHỈ để hiển thị cục bộ trong webview (`Tên (id)`); không ghi log, không đưa vào lỗi, không gửi đi, không lưu ra file |
| `status` | trạng thái phiên |
| `startedAt`, `updatedAt`, `statusUpdatedAt` | thời gian |
| `kind`, `entrypoint`, `version` | nhãn loại phiên / bản Claude Code |

LOẠI TRỪ có chủ đích: `nameSource`/`nameSince`, `messagingSocketPath`, `procStart`, `peerProtocol`, `peerFeatures`, `pidDomain`, `asksForConvertedSkills`. Ghi chú: `name` từng bị loại vì có thể sinh từ nội dung hội thoại; user đã chấp thuận đọc lại nhưng chỉ cho hiển thị cục bộ (test sentinel đảm bảo `name` chỉ xuất hiện ở `sessions[].name` của snapshot).


`subagents/*.meta.json` (khoá thật: `agentType, isBuiltIn, launchedWithDefaults, description, toolUseId, spawnDepth, requestShape, requestNonInteractive, model, modelNotNamed, pickedEffortModel, finished, isFork`): đọc `agentType, model, spawnDepth, finished, isFork`. Loại `description` (có thể là nội dung nhiệm vụ) và `toolUseId`.

jsonl: xem mục 3 (chỉ `assistant` và `cost-state`). Không giữ `message.content`, `toolUseResult`, `lastPrompt`, `aiTitle`...

Không bao giờ đọc: `ide/*.lock`, `authToken`, `accountUuid`, `organizationUuid`.

## 5. Parser tăng dần

- Mỗi file: trạng thái `{offset, carry}`. Mỗi lần đọc từ `offset` đến hết theo khối 1 MiB (Buffer), tách theo byte `0x0A`; phần cuối chưa đủ dòng giữ ở `carry` (xử lý cả ký tự UTF-8 bị cắt).
- File nhỏ đi (size < offset): coi là bị ghi lại -> dựng lại toàn bộ store.
- Tiền lọc chuỗi (`"type":"assistant"`, `"type":"cost-state"`) trước `JSON.parse` để khỏi parse dòng khổng lồ.
- Dòng hỏng: bỏ qua, đếm `skippedLines`.
- Test: sinh file giả ~50 MB trong thư mục tạm; lần quét thứ hai chỉ đọc phần nối thêm.

## 6. Gán repo (M3)

Danh sách submodule: `.gitmodules` của workspace folder đang mở (`path = ...` -> tuyệt đối), ghi đè được bằng `agentdeck.repos`. Khớp `cwd` theo tiền tố dài nhất (chuẩn hoá `\` -> `/`, không phân biệt hoa/thường trên Windows, khớp theo ranh giới thư mục). Không khớp -> `(other)`; nằm trong workspace nhưng không thuộc submodule -> `(workspace)`.

Token gán theo `cwd` của TỪNG dòng; chi phí (cấp phiên) gán theo `cwd` mới nhất của phiên.

## 7. Tổng hợp và theo dõi (M4)

- `Store`: theo phiên (token khử trùng, chi phí, model, cwd mới nhất, ngữ cảnh gần nhất), theo `cwd` (tổng + theo ngày), theo subagent.
- Watcher: `fs.watch` đệ quy + poll dự phòng 5 s (fs.watch có thể bỏ sót), debounce 300 ms.
- Chi phí: `cost-state.totalCostUSD`. Nếu `hasUnknownModelCost` và `agentdeck.pricing` có giá cho model thiếu -> cộng ước tính (đánh dấu `~`). Giả định chưa kiểm chứng: model chưa biết giá có `costUSD` bằng 0/thiếu.

## 8. % ngữ cảnh và khuyến nghị compact/clear

- Ngữ cảnh dùng của phiên = `input_tokens + cache_read_input_tokens + cache_creation_input_tokens` của lần gọi `assistant` mới nhất không-sidechain.
- % = dùng / cửa sổ ngữ cảnh; cửa sổ theo model trong `agentdeck.contextWindows` (khớp tiền tố tên model, mặc định `default: 200000`).
- Ngưỡng `agentdeck.contextThresholds`: `compact` 70, `warn` 85. `>= compact` -> "nên /compact"; `>= warn` -> cảnh báo mạnh "/compact hoặc /clear ngay".
- CHƯA KIỂM CHỨNG: ngưỡng mặc định và kích thước cửa sổ từng model (không có trong jsonl). Chỉnh trong settings.

## 9. Phần cứng (M5)

RAM: `os.totalmem/freemem`. CPU: chênh lệch `os.cpus()` giữa hai lần lấy mẫu (2 s, chỉ khi view hiển thị). GPU: `n/a` ở v0.1.

Capacity (`agentdeck.capacityPath`): chưa đặt/không có file -> ẩn khối. Hợp đồng: llm-bench `capacity.json` schema v1 (repo llm-bench, commit 307dccb; `schema/capacity.schema.json`, `docs/schema.md`). Reader nhận mọi `1.x.y`, từ chối major khác (hiện "unsupported"), bỏ qua trường lạ, bỏ qua phần tử sai dạng thay vì ném lỗi. Hiển thị: machine, runtime, kết quả (genTokensPerSec, promptTokensPerSec, ttftMs, peakRssBytes), `recommendations` (parallelAgents safe/max + availableRamBytes/agentRssBytes, models, notes). Cảnh báo: số agent đang chạy (phiên có pid còn sống) > `safe` -> warn, > `max` -> over. Fixture test: bản sao nguyên văn `examples/` của llm-bench (xem `test/fixtures/capacity/SOURCE.txt`).

## 10. Webview (M6)

React + Vite, màu theo biến CSS VS Code. Hiển thị: tổng quan, bảng theo repo (hôm nay/tổng), danh sách phiên (trạng thái, ngữ cảnh %, khuyến nghị), subagent, RAM/CPU (sparkline SVG), khối capacity khi có. CSP chặt: script có nonce, không inline, không mạng.

## 11. Settings

`agentdeck.repos`, `agentdeck.capacityPath`, `agentdeck.contextThresholds`, `agentdeck.contextWindows`, `agentdeck.pricing`, `agentdeck.claudeDir` (mặc định `~/.claude`).

## 12. Đóng gói và phát hành (M7)

`pnpm package` -> `agentdeck-0.1.0.vsix` (publisher `local`, engines.vscode `^1.90`). Workflow `release.yml`: tag `vX.Y.Z` -> build/test/package -> GitHub Release. Chưa tag/push.

## 13. Cần user xác nhận

1. Whitelist `sessions/*.json` và `subagents/*.meta.json` (mục 4).
2. Ngưỡng 70/85 và cửa sổ ngữ cảnh mặc định 200000 (chưa kiểm chứng).
3. Chi phí subagent có nằm trong `cost-state` không (cần đối chiếu thủ công).
4. Chi phí phiên gán cho repo theo `cwd` mới nhất (phiên đổi `cwd` giữa chừng sẽ lệch).
