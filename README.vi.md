# agentdeck

[English](README.md) · Giấy phép MIT · bản 0.1.x (giai đoạn đầu)

Extension VS Code theo dõi việc dùng [Claude Code](https://claude.com/claude-code): token và chi phí theo repo/submodule, các phiên đang chạy (tiêu đề, mức ngữ cảnh, khuyến nghị compact, cảnh báo phiên rảnh), tiến trình subagent, RAM/CPU máy. Có trang Cài đặt ngay trong giao diện, giao diện song ngữ Việt/English và tự cập nhật (tuỳ chọn) từ GitHub Releases.

> Không liên kết với và không được Anthropic bảo trợ. Trạng thái: giai đoạn đầu (0.1.x), chỉ thử trên Windows. Xem [Chưa kiểm chứng](#chưa-kiểm-chứng).

## Chức năng

- **Chi phí theo repo:** token và chi phí gom theo repo/submodule (`cwd` của mỗi dòng transcript được khớp với đường dẫn submodule trong `.gitmodules`; tiền tố dài nhất thắng).
- **Phiên:** mỗi phiên đang chạy là một thẻ gồm tiêu đề, model, trạng thái (bận/đang chờ), thanh ngữ cảnh có vạch 70% / 85% và một khuyến nghị ngắn (Ổn, nên `/compact`, cảnh báo mạnh). Có thể hiện thêm phiên đã đóng.
- **Cảnh báo phiên rảnh:** thông báo VS Code cục bộ khi một phiên đang sống ở mức ngữ cảnh cao, đã rảnh một lúc và chưa có handoff gần đây. Không gọi mạng, không tốn lượt dùng, không chạy `claude`.
- **Subagent và phần cứng:** tiến trình subagent, RAM/CPU máy và khối năng lực (tuỳ chọn) đọc từ `capacity.json` do [llm-bench](https://github.com/havv-workspaces/llm-bench) ghi.
- **Trang Cài đặt** (nút bánh răng ở header): ngôn ngữ, chế độ cập nhật, cửa sổ ngữ cảnh và ngưỡng, tuỳ chọn cảnh báo phiên rảnh, và trình chỉnh file cấu hình của plugin session-handoff (xem [Tích hợp session-handoff](#tích-hợp-session-handoff)).
- **Giao diện song ngữ:** Việt và English (`agentdeck.language`: `auto` / `vi` / `en`, đổi ngay từ header).

## Cài đặt

Yêu cầu VS Code 1.90 trở lên. Các bước dòng lệnh dưới đây cần lệnh `code` trong PATH.

**Cách 1: bản phát hành (`.vsix`).** Tải `agentdeck-x.y.z.vsix` ở trang [Releases](https://github.com/havv-workspaces/agentdeck/releases), rồi chạy:

```
code --install-extension agentdeck-x.y.z.vsix
```

Hoặc trong VS Code: Extensions, menu `...`, "Install from VSIX...". Khởi động lại VS Code, rồi mở AgentDeck từ thanh bên hoặc lệnh `AgentDeck: Open Panel`.

**Cách 2: tự build từ mã nguồn** (Node 20 trở lên; `corepack` đi kèm Node). Chạy ở thư mục gốc repo; `.vsix` được tạo tại đó.

| Hệ điều hành | Lệnh |
|---|---|
| Windows (PowerShell) | `corepack pnpm install --ignore-workspace; corepack pnpm package; code --install-extension (Get-ChildItem agentdeck-*.vsix).FullName` |
| macOS / Linux | `corepack pnpm install --ignore-workspace && corepack pnpm package && code --install-extension ./agentdeck-*.vsix` |

Nếu có nhiều file `.vsix`, hãy cài đúng file vừa build theo tên.

## Lệnh

Chạy từ Command Palette của VS Code.

| Lệnh | Việc |
|---|---|
| `AgentDeck: Open Panel` | mở giao diện thành một panel |
| `AgentDeck: Refresh` | quét lại dữ liệu ngay |
| `AgentDeck: Language / Ngôn ngữ` | chọn vi / en / auto |
| `AgentDeck: Enable Auto-update` / `Disable Auto-update` | bật / tắt tự cập nhật |
| `AgentDeck: Set GitHub Token` | lưu (hoặc xoá) GitHub token cho tự cập nhật |
| `AgentDeck: Check for Updates Now` | kiểm tra bản mới ngay |

## Cấu hình

Tìm `agentdeck` trong VS Code Settings. Cài đặt đánh dấu **machine** chỉ được đọc từ user settings: `.vscode/settings.json` của workspace không ghi đè được. Điều này ngăn một repo vừa clone đổi nguồn cập nhật, vị trí `~/.claude` hay các đường dẫn file khác. Chúng cũng bị hạn chế trong workspace không tin cậy.

| Setting | Mặc định | Phạm vi | Ghi chú |
|---|---|---|---|
| `agentdeck.language` | `auto` | any | `auto` / `vi` / `en` |
| `agentdeck.update.mode` | `off` | machine | `off` / `notify` / `auto` |
| `agentdeck.update.repo` | `havv-workspaces/agentdeck` | machine | nguồn GitHub Releases |
| `agentdeck.update.intervalHours` | `24` | machine | chu kỳ kiểm tra (tối thiểu 1) |
| `agentdeck.claudeDir` | rỗng | machine | rỗng = `~/.claude` |
| `agentdeck.repos` | rỗng | machine | ghi đè danh sách repo gom chi phí (rỗng = submodule trong `.gitmodules`) |
| `agentdeck.capacityPath` | rỗng | machine | đường dẫn `capacity.json` do llm-bench ghi |
| `agentdeck.contextWindows` | `{"default":1000000}` | any | cửa sổ theo model; khoá khớp khi tên model chứa khoá, ví dụ `{"default":1000000,"haiku":200000}` |
| `agentdeck.contextThresholds` | `{"compact":70,"warn":85}` | any | ngưỡng khuyến nghị (phần trăm) |
| `agentdeck.pricing` | `{}` | any | USD/triệu token; chỉ dùng khi Claude Code báo `hasUnknownModelCost` |
| `agentdeck.idleWarning.enabled` | `true` | any | bật cảnh báo phiên rảnh |
| `agentdeck.idleWarning.idleMinutes` | `15` | any | thời gian rảnh để một phiên bị coi là rảnh (1-1440) |
| `agentdeck.idleWarning.threshold` | `0` | any | phần trăm ngữ cảnh (1-100); `0` = theo `remindAt` của plugin session-handoff (mặc định plugin 70) |
| `agentdeck.idleWarning.recentMinutes` | `60` | any | handoff mới hơn mức này được coi là gần đây |
| `agentdeck.idleWarning.cooldownMinutes` | `60` | any | khoảng cách tối thiểu giữa hai cảnh báo của một phiên |

Cửa sổ ngữ cảnh mặc định 1.000.000 token là giả định và được ghi chú như vậy trong giao diện. Cảnh báo phiên rảnh: tối đa một thông báo cùng lúc; mỗi phiên chỉ nhắc lại sau thời gian chờ và khi ngữ cảnh tăng thêm khoảng 5 điểm %; "Bỏ qua phiên này" có hiệu lực đến khi phiên kết thúc.

## Quyền riêng tư

- Mọi thứ được đọc cục bộ; không có telemetry. Mạng chỉ dùng cho tự cập nhật, và chỉ khi bạn bật. Yêu cầu cập nhật chỉ gửi header `Authorization` và `User-Agent` chung, không gửi dữ liệu phiên.
- Chỉ đọc các trường số liệu và trạng thái: `message.usage`, bản ghi `cost-state`, `cwd`, dấu thời gian và trạng thái từ `~/.claude/projects/*/*.jsonl`, `sessions/*.json` và `subagents/*.meta.json`. Không đọc nội dung hội thoại và không bao giờ đọc `ide/*.lock` (chứa token xác thực).
- Tên/tiêu đề phiên (tên do bạn đặt, hoặc `ai-title` mới nhất) chỉ hiện cục bộ trong webview và trong thông báo cảnh báo phiên rảnh; không bao giờ ghi log hay gửi đi.
- Việc kiểm tra handoff chỉ đọc tên file và thời gian sửa trong thư mục handoff, không đọc nội dung.

## Tự cập nhật (mặc định tắt)

`agentdeck.update.mode`:

- `off` (mặc định): không gọi mạng.
- `notify`: hỏi trước khi cài.
- `auto`: tự tải, kiểm tra kích thước và SHA-256, cài bằng VS Code; việc Reload do bạn bấm.

Nguồn: GitHub Releases của `agentdeck.update.repo`, kiểm tra khi khởi động rồi mỗi `agentdeck.update.intervalHours`. Chỉ nâng lên bản mới hơn và không chạy khi extension đang ở chế độ phát triển.

- **Đóng khi thiếu checksum:** bản phát hành không có checksum SHA-256 (trường `digest` của asset, hoặc asset `.sha256` / `SHA256SUMS`) bị từ chối, và checksum không khớp thì bản tải về bị huỷ.
- **GitHub token:** bản hiện tại luôn cần token trước khi kiểm tra cập nhật. Lưu bằng `AgentDeck: Set GitHub Token` (nằm trong SecretStorage của VS Code, không đi qua webview; để trống = xoá) hoặc đặt biến môi trường `GITHUB_TOKEN` trước khi mở VS Code. Không có token thì không gọi gì cả. Extension không chạy `gh` và không đọc file credential. Repo đã công khai nên kiểm tra không cần token là khả thi nhưng chưa được cài đặt.

Phát hành: `.github/workflows/version-bump.yml` nâng patch trên `dev` một lần cho mỗi chu kỳ phát hành; `.github/workflows/release.yml` mỗi ngày lúc 02:17 UTC tạo Release (kèm `.vsix` và file SHA-256) nếu version trên `main` chưa có tag. Push tag `vX.Y.Z` cũng phát hành bản đó.

## Ghi chú bảo mật

- Workspace không tin cậy được hỗ trợ ở chế độ hạn chế: `agentdeck.update.*`, `claudeDir`, `capacityPath` và `repos` bị hạn chế ở đó (xem [Cấu hình](#cấu-hình)).
- Workspace ảo được hỗ trợ ở chế độ hạn chế.
- GitHub token chỉ nằm trong SecretStorage hoặc biến môi trường của tiến trình; không ghi vào settings hay log.
- Tự cập nhật kiểm tra checksum SHA-256 trước khi cài và tắt trừ khi bạn bật.

## Tích hợp session-handoff

Trang Cài đặt có thể chỉnh file cấu hình của plugin Claude Code `session-handoff` ([session-handoff](https://github.com/havv-workspaces/session-handoff)); đây là file của plugin, không phải VS Code settings. Extension cũng đọc `~/.claude/plugins/installed_plugins.json` chỉ để biết plugin đã cài chưa và version.

- Nơi ghi: Người dùng = `~/.claude/session-handoff.json` (hoặc `$CLAUDE_CONFIG_DIR/session-handoff.json`), Workspace = `<thư mục workspace đầu tiên>/.claude/session-handoff.json`, hoặc một submodule đã biết. Đường dẫn sẽ ghi hiện ngay trên trang.
- **Khoá chỉ dành cho người dùng:** `mode`, `remindAt`, `autoAt`, `contextWindow`, `continue`, `continueMode`, `maxChain` và `gitnexusIndex` chỉ có hiệu lực khi nằm trong `~/.claude/session-handoff.json` (plugin 0.2.1 trở lên). Cấu hình project không đặt được chúng: trang Cài đặt ẩn các ô này ở Workspace/Submodule, và file project chứa chúng bị cảnh báo là plugin bỏ qua.
- `handoffDir` trong file project phải là đường dẫn tương đối nằm trong repo. Ở file người dùng, các vị trí nhạy cảm bị từ chối (`~/.claude/{commands,skills,agents,hooks,plugins}`, `settings*.json`, `~/.ssh`, `~/.config`, `~/.aws`, `~/.gnupg`) cũng như thư mục hệ thống.
- Khi lưu: kiểm tra theo luật của plugin, giữ nguyên khoá lạ, ghi atomic, và chỉ ghi khoá đã có trong file hoặc khác mặc định. Khác plugin (im lặng dùng mặc định khi giá trị sai), trang Cài đặt từ chối giá trị sai và báo lỗi theo từng trường.

## Chưa kiểm chứng

- Định dạng `~/.claude` không có tài liệu chính thức: bản ghi lạ bị bỏ qua. Với `status` của phiên mới thấy `busy`; các tên đang chạy khác (working, running, thinking...) là đoán, giá trị lạ được coi là không bận.
- Cửa sổ ngữ cảnh mặc định 1.000.000, ngưỡng 70/85 và cách tính phiên rảnh là mặc định chọn tay, chưa kiểm chứng cho từng model.
- Thứ tự cấu hình hiệu lực của plugin ở cảnh báo phiên rảnh (user, rồi `.claude` ở repo gốc, rồi `.claude` ở submodule) phản chiếu luật plugin nhưng chưa so với Claude Code chạy thật.
- Tự cập nhật chưa thử end to end với Release thật (`installFromVSIX`, tải asset qua redirect của GitHub, trường `digest` của asset).
- Trang Cài đặt, hộp thoại chọn thư mục và việc ghi settings Global đã test bằng mock và Chromium, chưa thử hết trong VS Code thật.
- Chỉ thử trên Windows; macOS và Linux kỳ vọng chạy (đường dẫn home theo từng hệ điều hành) nhưng chưa kiểm chứng. GPU chưa đo (hiển thị n/a).

## Phát triển

```
corepack pnpm install --ignore-workspace
corepack pnpm typecheck
corepack pnpm test           # vitest run
corepack pnpm package        # build + agentdeck-<version>.vsix
```

Cấu trúc: `src/extension/` (extension host: đọc `~/.claude`, theo dõi file, phần cứng, tự cập nhật, cảnh báo phiên rảnh), `src/i18n/` (toàn bộ chuỗi, vi + en), `webview/` (giao diện React + Vite), `test/` (chỉ fixture giả). Ghi chú thiết kế: [docs/design.md](docs/design.md).

## Giấy phép

[MIT](LICENSE), bản quyền 2026 Vu Van Ha.
