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
| `name` | tên phiên do user đặt, CHỈ để hiển thị cục bộ trong webview (`Tên (id)`); chỉ giữ khi `nameSource` khác `derived` (tên tự sinh như `workspaces-40` bị bỏ); không ghi log, không đưa vào lỗi, không gửi đi, không lưu ra file |
| `nameSource` | CHỈ để so sánh với `derived` rồi bỏ; không lưu, không hiển thị |
| `status` | trạng thái phiên |
| `startedAt`, `updatedAt`, `statusUpdatedAt` | thời gian |
| `kind`, `entrypoint`, `version` | nhãn loại phiên / bản Claude Code |

LOẠI TRỪ có chủ đích: `nameSince`, `messagingSocketPath`, `procStart`, `peerProtocol`, `peerFeatures`, `pidDomain`, `asksForConvertedSkills`. Ghi chú: `name` từng bị loại vì có thể sinh từ nội dung hội thoại; user đã chấp thuận đọc lại nhưng chỉ cho hiển thị cục bộ (test sentinel đảm bảo `name` chỉ xuất hiện ở `sessions[].name` của snapshot).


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
- % = dùng / cửa sổ ngữ cảnh; cửa sổ theo model trong `agentdeck.contextWindows` (khớp khi tên model chứa khoá, mặc định `default: 1000000`; model 200K cần đặt riêng).
- Ngưỡng `agentdeck.contextThresholds`: `compact` 70, `warn` 85. `>= compact` -> "nên /compact"; `>= warn` -> cảnh báo mạnh "/compact hoặc /clear ngay".
- CHƯA KIỂM CHỨNG: ngưỡng mặc định và kích thước cửa sổ từng model (không có trong jsonl). Chỉnh trong settings.

## 9. Phần cứng (M5)

RAM: `os.totalmem/freemem`. CPU: chênh lệch `os.cpus()` giữa hai lần lấy mẫu (2 s, chỉ khi view hiển thị). GPU: `n/a` ở v0.1.

Capacity (`agentdeck.capacityPath`): chưa đặt/không có file -> ẩn khối. Hợp đồng: llm-bench `capacity.json` schema v1 (repo llm-bench, commit 307dccb; `schema/capacity.schema.json`, `docs/schema.md`). Reader nhận mọi `1.x.y`, từ chối major khác (hiện "unsupported"), bỏ qua trường lạ, bỏ qua phần tử sai dạng thay vì ném lỗi. Hiển thị: machine, runtime, kết quả (genTokensPerSec, promptTokensPerSec, ttftMs, peakRssBytes), `recommendations` (parallelAgents safe/max + availableRamBytes/agentRssBytes, models, notes). Cảnh báo: số agent đang chạy (phiên có pid còn sống) > `safe` -> warn, > `max` -> over. Fixture test: bản sao nguyên văn `examples/` của llm-bench (xem `test/fixtures/capacity/SOURCE.txt`).

## 10. Webview (M6)

React + Vite, màu theo biến CSS VS Code. Hiển thị: tổng quan, bảng theo repo (hôm nay/tổng), danh sách phiên (trạng thái, ngữ cảnh %, khuyến nghị), subagent, RAM/CPU (sparkline SVG), khối capacity khi có. CSP chặt: script có nonce, không inline, không mạng.

## 11. Settings

`agentdeck.repos`, `agentdeck.capacityPath`, `agentdeck.contextThresholds`, `agentdeck.contextWindows`, `agentdeck.pricing`, `agentdeck.claudeDir` (mặc định `~/.claude`), `agentdeck.language`, `agentdeck.update.mode|repo|intervalHours`.

## 12. Đóng gói và phát hành (M7)

`pnpm package` -> `agentdeck-<version>.vsix` (tên theo `version` trong package.json, vsce mặc định; workflow `release.yml` đặt tên `agentdeck-<tag không có v>.vsix` và kiểm tra tag khớp version, nên updater thấy đúng tên) (publisher `local`, engines.vscode `^1.90`). Workflow `release.yml`: tag `vX.Y.Z` -> build/test/package -> GitHub Release. Chưa tag/push.

## 4b. Tên phiên và `ai-title`

Thứ tự chọn nhãn `Tên (id8)`: (a) `sessions/*.json` `name` khi `nameSource` khác `derived` (user đặt tay); (b) bản ghi transcript `{"type":"ai-title","aiTitle","sessionId"}` MỚI NHẤT theo thứ tự đọc file; (c) chỉ id 8 ký tự. Đã liệt kê (chỉ tên loại/khoá, không giá trị) mọi `type` trong các transcript trên máy: không thấy loại tên nào khác (không có `custom-title`/`agent-name`); khi gặp loại mới do user đổi tên thì thêm vào trước `ai-title`.

Parser: tiền lọc chuỗi `"type":"ai-title"`, chỉ lấy `aiTitle` (gọn khoảng trắng, cắt 80 ký tự) cho mỗi `sessionId`, bỏ mọi trường khác. `aiTitle` dẫn xuất từ hội thoại; user đã chấp thuận hiển thị cục bộ như `name`: chỉ nằm ở `snapshot.sessions[].title`, không ghi log/lỗi/file, không gửi đi (test sentinel kiểm tra). Đọc tăng dần nên tiêu đề đổi giữa phiên thì nhãn cập nhật theo.

## 12b. Tự cập nhật (updater)

Mã: `src/extension/updater/core.ts` (thuần, không import vscode, I/O truyền vào nên test không cần mạng) và `updater.ts` (lịch, UI, SecretStorage).

- Setting `agentdeck.update.mode`: `off` (mặc định, KHÔNG gọi mạng) | `notify` | `auto`; `agentdeck.update.repo` (mặc định `havv-workspaces/agentdeck`, phải khớp `owner/name`); `agentdeck.update.intervalHours` (mặc định 24). Kiểm tra khi khởi động (trễ 15 s) rồi định kỳ. Không chạy khi `ExtensionMode.Development`.
- Nguồn: `GET /repos/{repo}/releases/latest`; chọn asset `agentdeck-x.y.z.vsix` có x.y.z trùng tag; bỏ prerelease/draft và tag không phải semver thuần. Chỉ nâng cấp lên bản MỚI hơn (so semver), không hạ cấp.
- Token (repo private): SecretStorage (lệnh `AgentDeck: Set GitHub Token`) rồi tới `$GITHUB_TOKEN`. Không chạy `gh auth token`, không đọc file credential. Không có token: không gửi request nào, panel hiện "chưa có token". Token không bao giờ vào settings/log/thông báo lỗi (lỗi chỉ gồm mã HTTP).
- Chỉ gửi header `Authorization`, `Accept`, `User-Agent: agentdeck-updater`, `X-GitHub-Api-Version`. Không gửi dữ liệu phiên/chi phí.
- `notify`: thông báo với nút "Cập nhật" / "Bỏ qua phiên bản này" (nhớ bản đã bỏ qua trong globalState). `auto`: tải qua `/releases/assets/{id}` (`Accept: application/octet-stream`, chỉ repo đã cấu hình), kiểm tra kích thước (khớp metadata, tối đa 100 MB) và SHA256 BẮT BUỘC (fail-closed: không có `digest` cũng không có sidecar thì từ chối cài, mã lỗi `no-checksum`) từ `digest` của release hoặc file `agentdeck-x.y.z.vsix.sha256`/`SHA256SUMS`; lưu vào globalStorage; các khoá update.mode/repo/intervalHours, claudeDir, capacityPath, repos có `scope: machine` + `capabilities.untrustedWorkspaces.restrictedConfigurations`, và host đọc chúng qua `readMachineSetting` (`src/extension/machineConfig.ts`, chỉ globalValue/defaultValue) để workspace không đổi được repo/mode cập nhật; cài bằng `workbench.extensions.command.installFromVSIX`; chỉ nhắc reload (nút "Tải lại"), không tự reload.
- Bật bằng nút/lệnh: `agentdeck.enableAutoUpdate` (nút "Bật tự cập nhật" trong panel gửi message `updateAction` để chạy lệnh này) và `agentdeck.disableAutoUpdate`. Luồng thuần ở `core.ts: enableAutoUpdate`: có token (SecretStorage/`GITHUB_TOKEN`) thì không hỏi; chưa có thì mở hộp nhập mật khẩu, huỷ/để trống thì không đổi gì (mode giữ nguyên); có token thì lưu SecretStorage, đặt `agentdeck.update.mode = auto` ở `ConfigurationTarget.Global`, kiểm tra ngay, thông báo kết quả (đã bật / không token / có bản mới / lỗi). Mặc định không đổi: chưa bấm thì vẫn `off`, không gọi mạng. Panel nhận `update.mode` trong snapshot để đổi nhãn nút Bật/Tắt.
- Lỗi mạng/rate limit: lùi theo cấp số nhân 5 phút ... tối đa 6 giờ, tôn trọng `Retry-After`/`x-ratelimit-reset`; không báo lỗi liên tục.
- Phát hành bản mới: nâng `version` trong `package.json`, commit, tạo tag `vX.Y.Z` và push tag; `release.yml` kiểm tra tag khớp version, build, tạo `agentdeck-X.Y.Z.vsix` + `.sha256` và Release. Updater chỉ thấy Release "latest" không phải prerelease.
- Chưa kiểm chứng với Release thật (chưa có); phần mạng được test bằng mock fetch.

## 12c. Ngữ cảnh, ngôn ngữ

Mỗi phiên có dữ liệu usage luôn hiện thanh % ngữ cảnh + dòng khuyến nghị (kể cả mức ổn "Context OK"); phiên chưa có usage hiện "Chưa có dữ liệu ngữ cảnh". `agentdeck.contextWindows` khớp khi tên model CHỨA khoá (khoá dài nhất thắng), vd `{"default":1000000,"haiku":200000}` (mặc định 1.000.000; model 200K cần đặt riêng); không khớp khoá nào thì dùng `default` và UI ghi chú cửa sổ giả định chưa xác nhận. Nút `VI | EN` ở header webview ghi `agentdeck.language` (Global); lệnh `AgentDeck: Language / Ngôn ngữ` mở QuickPick vi/en/auto.

## 12d. Trang Cài đặt (webview)

Nút ⚙ ở header chuyển sang trang Settings (state cục bộ của webview). Mọi thao tác là message có kiểu cố định (`setSetting`, `hoLoad`, `hoSave`, `hoPickDir`, `copyInstall`, `checkUpdate`, `setToken`); `settingsService.ts` (không import vscode, effect truyền vào) kiểm tra từng trường, kiểu lạ bị bỏ qua. `setSetting` chỉ nhận 4 khoá: `language`, `update.mode`, `contextWindows` (phải có `default`, số nguyên 1000..1e9), `contextThresholds` (0<compact<warn<=100), ghi Global. Token không đi qua webview (`setToken` mở input box của VS Code); không log giá trị cấu hình.

Session handoff: `handoff/config.ts` ghi `session-handoff.json` của plugin (luật phản chiếu `scripts/lib/config.ts` của repo session-handoff, commit c724bdf / plugin 0.2.0: enum mode/gitnexusIndex/language/continueMode, `archiveAfterDays` (nguyên 1..3650, mặc định 30; `prune` coi handoff đã xong cũ hơn mức này là ứng viên LƯU TRỮ vào archive/, không bao giờ xoá, plugin không tự chạy prune), `maxHandoffTokens` (nguyên 500..50000, mặc định 3000; vượt thì handoff-status cảnh báo và gợi ý gập lại; khoá tuỳ chọn thêm ở 0.2.0, agentdeck từ chối lưu giá trị sai với mã lỗi `int`), enum mode/gitnexusIndex/language/continueMode (`headless`|`terminal`, mặc định `headless`; khoá tuỳ chọn thêm ở plugin 0.1.2, chỉ có tác dụng khi `continue: true`; chỉ ghi vào file khi khác mặc định), remindAt/autoAt trong (0,100] và remindAt < autoAt NGHIÊM NGẶT, maxChain nguyên 1..20, contextWindow số >= 1000 hoặc bảng không rỗng, bool; `handoffDir` nhận `~`, `~/...`, tuyệt đối hoặc tương đối, không đoạn `..`, tuyệt đối không được là thư mục hệ thống/cấp cao nhất; luật dùng chung webview+host ở `src/shared/handoffDir.ts`; mặc định `~/.claude/session-handoff`, dạng toàn cục thì `perSubmodule` bị bỏ qua và handoff ở `<dir>/<tên-project>/`). **Plugin 0.2.1 (session-handoff commit ef22dfe), file project không đáng tin:** tám khoá `mode, remindAt, autoAt, contextWindow, continue, continueMode, maxChain, gitnexusIndex` (`src/shared/userOnly.ts`) chỉ có hiệu lực ở `<claude home>/session-handoff.json`. Ở phạm vi Workspace/Submodule trang Settings ẩn các ô đó, hiện ghi chú "chỉ có hiệu lực ở cấu hình người dùng" kèm nút chuyển sang phạm vi Người dùng, payload không mang các khoá đó, host bỏ chúng (không kiểm tra, không ghi; khoá đã có sẵn trong file project được giữ nguyên) và hiện giá trị thật (từ file user) chỉ để đọc. `hoLoad` báo `ignored` = các khoá user-only đang nằm trong file project (plugin bỏ qua). `handoffDir` kiểm theo phạm vi (`CheckOpts`): project = chỉ đường dẫn tương đối trong repo (không `..`, tuyệt đối, `~`, `.git`; mã lỗi `handoffDirProject`; giá trị mặc định toàn cục chưa đụng tới được coi là "chưa đặt"); user = `~`/tuyệt đối được nhưng chặn `~/.claude/{commands,skills,agents,hooks,plugins}`, `settings*.json`, `~/.ssh`, `~/.config`, `~/.aws`, `~/.gnupg` (cả dưới `CLAUDE_CONFIG_DIR`; so sánh chữ thường trên win32; mã `handoffDirSensitive`; kiểm tra từ vựng, KHÔNG resolve realpath/symlink như plugin). `hoPickDir` theo cùng luật (project: ngoài repo bị từ chối). `effectiveHandoffConfig` (cảnh báo idle) cũng bỏ qua khoá user-only và handoffDir sai ở file project. Fixture schema cập nhật theo ef22dfe (chỉ đổi phần description). Khác plugin: plugin lùi về mặc định khi khoá sai, còn agentdeck TỪ CHỐI lưu và báo lỗi theo trường. Chỉ 3 đích ghi: `<claude home>/session-handoff.json`, `<workspace>/.claude/session-handoff.json`, `<repo đã biết>/.claude/session-handoff.json` (đường dẫn submodule phải bằng đúng một mục của danh sách repo; không dùng chuỗi từ webview để dựng đường dẫn). File hỏng (không phải JSON object) thì từ chối ghi đè. Fixture: `test/fixtures/handoff/owner-example.json` và bản chép nguyên văn `session-handoff.config.schema.json` (nguồn + commit c724bdf trong `SOURCE.txt`). `test/schema.test.ts` kiểm chéo schema (ajv, chỉ devDependency, không vào extension) với validator của agentdeck trên cùng bộ ca hợp lệ/không hợp lệ, cùng default và ví dụ trong schema. Hộp thoại chọn thư mục (`hoPickDir`): trong repo thì lưu dạng tương đối, ngoài repo thì dạng tuyệt đối, đều qua đúng luật trên (từ chối `..`, thư mục hệ thống).

Giao diện trang Cài đặt: 4 card thu gọn được (`<details>`): Chung, Ngữ cảnh, Session handoff, Plugin. Mỗi hàng = nhãn + mô tả ngắn bên trái, control bên phải, tự xuống dòng khi hẹp (flex-wrap, không dùng bề rộng cố định) nên không tràn ở 280-800px; lựa chọn 2-4 giá trị là segmented control (radiogroup, phím mũi tên); handoffDir là 4 thẻ radio (tên + đường dẫn thực), ô đường dẫn chỉ hiện khi chọn "Chọn thư mục..."; một nút Lưu chính trong thanh sticky cuối trang cho khối Session handoff (trạng thái Chưa lưu/Đã lưu/Chưa lưu + lỗi từng trường ngay dưới trường), khối Ngữ cảnh có một nút Lưu riêng; đường dẫn file ghi hiện dạng monospace, cắt giữa kèm tooltip. Màu/viền/input/button dùng biến `--vscode-*`. Đã kiểm tra bằng Playwright (Chromium) ở 280/360/510/800px, tối + sáng: không tràn ngang.

Thông báo lỗi updater (`src/i18n/updateError.ts`): 404 = token không truy cập được repo (hướng dẫn Resource owner = tổ chức, đúng repo, Contents: Read-only, tổ chức cho phép fine-grained token); 401 = token sai/hết hạn; 403/429 = rate limit hoặc chính sách tổ chức (kèm số phút nếu có Retry-After/x-ratelimit-reset); lỗi mạng; mã khác. Chỉ dùng mã HTTP, repo cấu hình và gợi ý thời gian: không có token, không có tên tài khoản. Hiện ở dòng trạng thái trong panel và khi bấm "Kiểm tra ngay".

Trạng thái plugin: chỉ đọc khoá `session-handoff@*` và `version` trong `installed_plugins.json`.

## 12d2. Danh sách phiên (webview)

`webview/src/Sessions.tsx` + mô hình thuần `webview/src/sessionsModel.ts`. "Đang mở" = cờ `alive` có sẵn (pid trong `sessions/*.json` còn tồn tại, dùng chung với cảnh báo capacity/phiên rảnh); phiên có pid sống nhưng `status` lạ vẫn là đang mở (giả định: pid sống đủ để coi là mở; ngược lại phiên đã đóng mà pid bị hệ điều hành tái sử dụng sẽ bị coi sống, chưa xử lý). Bộ lọc chỉ ở tầng hiển thị: `buildSnapshot`, tổng hợp theo repo/ngày và chi phí tổng KHÔNG đổi (vẫn gồm phiên đã đóng). Thứ tự: bận trước (`isBusyStatus`), rồi `lastActivity` giảm dần. Công tắc "Hiện cả phiên đã đóng" lưu bằng `vscode.setState` của webview (mặc định tắt), phiên đã đóng nằm trong nhóm `<details>` "Đã đóng (N)" thu gọn, mờ hơn, không pill khuyến nghị. Thẻ: tiêu đề 2 dòng + chi phí (chỉ khi > 0), chip repo/model/id8, trạng thái + thời gian + huy hiệu rảnh, thanh ngữ cảnh có vạch ngưỡng, một pill khuyến nghị (icon SVG + chữ, không chỉ màu), tooltip có câu đầy đủ và số token. Ghi chú cửa sổ giả định hiện đúng một lần ở đầu danh sách (`assumedWindowNote`), chỉ tính phiên đang mở. Trạng thái rỗng: "Không có phiên nào đang mở" + gợi ý. Đã chụp bằng Chromium ở 280/360/510/800px, tối + sáng, với dữ liệu giả (2 phiên sống bận/chờ, 3 đã đóng, tiêu đề rất dài, repo lồng nhau, chi phí 0 và lớn): không tràn ngang.

## 12e. Cảnh báo phiên rảnh

Mục tiêu: nhắc user chạy handoff khi một phiên đang sống ở ngữ cảnh cao, đã rảnh và chưa có handoff gần đây. KHÔNG gọi mạng, KHÔNG tốn lượt dùng, KHÔNG chạy `claude`; chỉ `vscode.window.showInformationMessage`.

Mã: `src/shared/idle.ts` (bận/rảnh, dùng chung webview), `src/extension/idleWarning.ts` (quyết định thuần + `IdleMonitor` với effect truyền vào, test bằng đồng hồ giả), `src/extension/handoff/resolver.ts` (resolver thư mục handoff + cấu hình hiệu lực), nối vào `Controller` (timer 60 giây, chạy cả khi không mở view).

Cách xác định RẢNH: phiên còn sống (pid), `status` trong `sessions/*.json` KHÔNG thuộc tập bận (`busy`, `working`, `running`, `thinking`, `processing`, `generating`, `streaming`), và số phút kể từ hoạt động gần nhất >= `idleMinutes` (mặc định 15). Hoạt động gần nhất = max(`updatedAt`, `statusUpdatedAt` của file phiên, dấu thời gian bản ghi assistant mới nhất trong transcript). Giả định CHƯA kiểm chứng: trên máy mới thấy `status = "busy"`; tên trạng thái rảnh (vd "idle", "waiting") và các tên bận khác trong tập trên là đoán; giá trị lạ được coi là không bận, nên một phiên bận với tên lạ vẫn bị coi rảnh nếu không có hoạt động quá `idleMinutes`.

Điều kiện nhắc (đủ hết): bật (`enabled`), rảnh như trên, % ngữ cảnh >= ngưỡng, chưa có handoff gần đây, qua bộ chống làm phiền. Ngưỡng: `agentdeck.idleWarning.threshold` (1-100) nếu đặt, nếu 0 thì `remindAt` hiệu lực của plugin session-handoff cho phiên đó (mặc định 70). Cấu hình hiệu lực: mặc định < `<claude home>/session-handoff.json` < `<repo gốc>/.claude/session-handoff.json` < `<submodule>/.claude/session-handoff.json` (khoá hợp lệ mới nhận; từ plugin 0.2.1 `remindAt`/`autoAt` chỉ lấy từ file user; `remindAt >= autoAt` thì cả hai về 70/85, như plugin).

Handoff gần đây: thư mục handoff của phiên theo luật `scripts/lib/paths.ts` của plugin (commit fb6a444): `~`/tuyệt đối = toàn cục `<dir>/<projectSlug>/` (slug = đường dẫn submodule so với repo gốc, ký tự ngoài `[A-Za-z0-9._-]` thành `-`; không phải submodule thì tên thư mục repo; `perSubmodule` bị bỏ qua); tương đối = `<repo gốc>/<dir>`, hoặc `<submodule>/<dir>` khi `perSubmodule` và phiên ở trong submodule (submodule = repo con được liệt kê trong `.gitmodules` của repo cha). "Gần đây" = có file `.md` (gồm `INDEX.md`, trừ `_shared.md`) với mtime trong `recentMinutes` (60). CHỈ đọc tên file và mtime. Không xác định được (phiên không có cwd, lỗi đọc cấu hình) thì vẫn nhắc, ghi chú "không xác định được nơi lưu handoff".

Chống làm phiền: tối đa một thông báo cùng lúc; cooldown theo phiên `cooldownMinutes` (60) VÀ % phải tăng ít nhất 5 điểm so với lần nhắc trước; "Bỏ qua phiên này" nhớ đến khi phiên không còn sống (bộ nhớ bị dọn khi phiên kết thúc). Nút: Mở AgentDeck (`agentdeck.openPanel`), Sao chép `/session-handoff:handoff`, Bỏ qua phiên này.

Riêng tư: nội dung thông báo gồm nhãn `Tên (id8)` (có thể là `ai-title`, hiển thị cục bộ như ở webview), %, số phút; không có nội dung handoff/hội thoại, không log. Webview: huy hiệu "rảnh N phút" cạnh trạng thái phiên (cùng quy tắc, dùng `idleMinutes` trong snapshot, 0 khi tắt). Settings: `agentdeck.idleWarning.{enabled,idleMinutes,threshold,recentMinutes,cooldownMinutes}` (cũng chỉnh ở trang Cài đặt, khối "Cảnh báo phiên rảnh").

## 12f. Quy ước test: dọn thư mục tạm

Mọi thư mục tạm của test PHẢI tạo bằng `tmpDir()` trong `test/helpers.ts` (có test chặn `mkdtemp`/`os.tmpdir` ngoài helper). Helper ghi nhớ từng thư mục; `test/setup.ts` (vitest `setupFiles`) chạy `afterEach` xoá ngay các thư mục đó bằng `rm` có retry (Windows có thể báo EBUSY/EPERM khi handle chưa đóng), kể cả khi test fail, nên file giả lớn (45-150 MB) bị xoá ngay sau test dùng nó; `afterAll` FAIL cả file test nếu còn thư mục do chính file đó tạo. Chỉ xoá theo danh sách đã ghi nhớ, không theo mẫu tên, để không đụng thư mục của lần chạy song song. Nguyên nhân cũ: `tmpDir()` chỉ `mkdtemp` mà không dọn, mỗi lần chạy test rò thư mục `agentdeck-test-*` (tới hàng GB). Test watcher vẫn phải `dispose()` trước khi test kết thúc.

## 13. Cần user xác nhận

1. Whitelist `sessions/*.json` và `subagents/*.meta.json` (mục 4).
2. Ngưỡng 70/85 và cửa sổ ngữ cảnh mặc định 1000000 (user chọn, chưa kiểm chứng cho từng model).
3. Chi phí subagent có nằm trong `cost-state` không (cần đối chiếu thủ công).
4. Chi phí phiên gán cho repo theo `cwd` mới nhất (phiên đổi `cwd` giữa chừng sẽ lệch).
