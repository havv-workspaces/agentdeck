# agentdeck

[English](README.md) · Giấy phép MIT · bản 0.1.x (giai đoạn đầu)

Extension VS Code theo dõi việc dùng Claude Code: token và chi phí theo repo/submodule, các phiên đang chạy (tên, % ngữ cảnh, khuyến nghị compact/clear, cảnh báo phiên rảnh), tiến trình subagent, RAM/CPU máy. Có trang Cài đặt ngay trong giao diện, giao diện song ngữ Việt/English, tự cập nhật (tuỳ chọn) từ GitHub Releases.

> Không liên kết với và không được Anthropic bảo trợ. Trạng thái: giai đoạn đầu (0.1.x), chỉ thử trên Windows. Thiết kế: [docs/design.md](docs/design.md).

## Cấu trúc

```
src/extension/   Node (extension host): đọc ~/.claude (chỉ trường số liệu), theo dõi file, gán theo cwd -> submodule, đo phần cứng, tự cập nhật, cảnh báo phiên rảnh
src/i18n/        từ điển chuỗi vi/en (một chỗ duy nhất)
webview/         React + Vite: giao diện trong VS Code (panel + sidebar) và trang Cài đặt
test/            fixture giả (không dùng dữ liệu thật)
.github/workflows/   version-bump.yml (nâng patch trên dev), release.yml (build .vsix -> GitHub Release)
```

## Cài đặt

Yêu cầu: VS Code >= 1.90 và lệnh `code` trong PATH (macOS/Linux: `Ctrl/Cmd+Shift+P` → "Shell Command: Install 'code' command in PATH"; Windows tự có).

**Cách 1: bản phát hành (`.vsix`)**. Tải `agentdeck-x.y.z.vsix` ở trang [Releases](https://github.com/havv-workspaces/agentdeck/releases), rồi:

```
code --install-extension agentdeck-x.y.z.vsix
```

Hoặc trong VS Code: Extensions → `...` → "Install from VSIX...". Sau đó có thể bật [tự cập nhật](#tự-cập-nhật) để các bản sau tự được cài.

**Cách 2: tự build từ mã nguồn** (Node >= 20; `corepack` đi kèm Node nên không cần cài `pnpm`). Chạy trong thư mục `agentdeck`; `.vsix` được tạo ngay tại đó với tên theo `version` trong `package.json`:

| Hệ điều hành | Lệnh |
|---|---|
| Windows (PowerShell) | `corepack pnpm install --ignore-workspace; corepack pnpm package; code --install-extension (Get-ChildItem agentdeck-*.vsix).FullName` |
| macOS / Linux | `corepack pnpm install --ignore-workspace && corepack pnpm package && code --install-extension ./agentdeck-*.vsix` |

Sau khi cài, khởi động lại VS Code. Mở giao diện bằng icon AgentDeck ở thanh bên hoặc lệnh `AgentDeck: Open Panel`. Bản cài từ file chỉ tự cập nhật khi bạn bật tính năng đó.

Hiện chỉ đã thử trên Windows. macOS/Linux kỳ vọng chạy (đường dẫn home theo từng hệ điều hành) nhưng chưa kiểm chứng; phần đo GPU chưa làm (hiển thị n/a).

## Lệnh (Command Palette)

Các lệnh `AgentDeck: ...` chạy từ Command Palette của VS Code (`Ctrl/Cmd+Shift+P`, gõ tên lệnh), KHÔNG gõ trong terminal.

| Lệnh | Việc |
|---|---|
| `AgentDeck: Open Panel` | mở giao diện thành một panel |
| `AgentDeck: Refresh` | quét lại dữ liệu ngay |
| `AgentDeck: Language / Ngôn ngữ` | chọn vi / en / auto |
| `AgentDeck: Enable Auto-update` / `Disable Auto-update` | bật / tắt tự cập nhật |
| `AgentDeck: Set GitHub Token` | lưu (hoặc xoá) GitHub token cho tự cập nhật |
| `AgentDeck: Check for Updates Now` | kiểm tra bản mới ngay |

Tên lệnh theo ngôn ngữ hiển thị của VS Code (`package.nls*.json`); chuỗi trong giao diện theo `agentdeck.language`.

## Giao diện

React trong webview (panel + sidebar), dùng biến màu theme của VS Code nên sáng/tối tự khớp. Header có nút `VI | EN` (đổi ngôn ngữ ngay), nút Làm mới và nút bánh răng (⚙) mở trang Cài đặt. Nội dung: tổng quan (chi phí, token), bảng theo repo, danh sách phiên, subagent, RAM/CPU, khối năng lực (nếu có `capacity.json`).

**Danh sách phiên.** Mặc định chỉ hiện các phiên ĐANG MỞ (pid của phiên còn tồn tại), mỗi phiên là một thẻ riêng: dòng đầu là chấm trạng thái + tiêu đề (tối đa 2 dòng, tooltip đủ) và chi phí (nếu > 0); tiếp theo là các chip repo, model, id8; dòng trạng thái (Đang bận / Đang chờ + "x phút trước", kèm huy hiệu "rảnh N phút"); thanh ngữ cảnh có vạch 70%/85% và số %; cuối cùng là một pill khuyến nghị ngắn (Ổn / Nên compact / Cảnh báo mạnh, chi tiết trong tooltip). Sắp xếp: phiên đang bận trước, rồi theo hoạt động gần nhất. Công tắc "Hiện cả phiên đã đóng" (mặc định tắt, nhớ lựa chọn) thêm nhóm "Đã đóng" thu gọn, mờ hơn, bên dưới. Ghi chú "cửa sổ giả định" chỉ hiện một lần ở đầu danh sách, và chỉ khi có phiên đang mở dùng cửa sổ mặc định. Bảng tổng hợp theo repo, chi phí tổng và token vẫn tính cả phiên đã đóng.

**Tên phiên.** Nhãn `Tên (id8)`: tên do user đặt (`sessions/*.json`, `nameSource` khác `derived`), nếu không có thì tiêu đề `ai-title` mới nhất trong transcript, nếu không thì chỉ id 8 ký tự. Tên/tiêu đề chỉ hiện trong webview và trong thông báo cảnh báo phiên rảnh; không ghi log/lỗi/file, không gửi đi.

**Khuyến nghị compact/clear.** Mỗi phiên có dữ liệu usage luôn hiện thanh % ngữ cảnh và một dòng khuyến nghị: ổn, gợi ý `/compact` từ 70%, cảnh báo mạnh từ 85% (đổi được). Cửa sổ ngữ cảnh mặc định là 1.000.000 token và được ghi chú "giả định, chưa xác nhận"; model có cửa sổ khác thì đặt `agentdeck.contextWindows` (khớp khi tên model chứa khoá), ví dụ `{"default":1000000,"haiku":200000}`.

## Cảnh báo phiên rảnh

Khi một phiên đang sống ở mức ngữ cảnh cao, đã rảnh một lúc và chưa có handoff gần đây, AgentDeck hiện thông báo VS Code: "Phiên <Tên (id8)> đang ở X% ngữ cảnh, đã rảnh N phút và chưa có handoff gần đây" với nút Mở AgentDeck / Sao chép `/session-handoff:handoff` / Bỏ qua phiên này. Chạy hoàn toàn cục bộ: không gọi mạng, không tốn lượt dùng, không chạy `claude`. Trong danh sách phiên có huy hiệu "rảnh N phút".

- Rảnh: phiên còn sống, `status` không phải "busy" (và các tên đang chạy đoán: working, running, thinking...), và quá `idleMinutes` kể từ hoạt động gần nhất (max của `updatedAt`, `statusUpdatedAt` và dấu thời gian bản ghi assistant mới nhất).
- Ngưỡng: `agentdeck.idleWarning.threshold` nếu đặt (1-100), nếu 0 thì theo `remindAt` hiệu lực của plugin session-handoff (user < repo gốc < submodule; mặc định 70).
- Handoff gần đây: tìm thư mục handoff của phiên theo đúng luật plugin (`handoffDir`: `~`, tuyệt đối hoặc tương đối, `perSubmodule`, slug dự án) rồi xem `INDEX.md`/file `.md` mới nhất có mtime trong `recentMinutes`. Chỉ đọc tên file và mtime, không đọc nội dung. Không xác định được nơi lưu thì vẫn nhắc và ghi chú điều đó.
- Chống làm phiền: tối đa một thông báo cùng lúc; mỗi phiên cách nhau `cooldownMinutes` và ngữ cảnh phải tăng thêm khoảng 5 điểm % mới nhắc lại; "Bỏ qua phiên này" nhớ đến khi phiên kết thúc.

Cài đặt: `agentdeck.idleWarning.enabled` (true), `.idleMinutes` (15), `.threshold` (0 = theo plugin), `.recentMinutes` (60), `.cooldownMinutes` (60).

## Trang Cài đặt

Mở bằng nút bánh răng (⚙) ở header (có nút Quay lại). Các khối đều thu gọn được:

- **Chung**: ngôn ngữ (Tự động/VI/EN), cập nhật (Tắt/Thông báo/Tự cài), nút Đặt GitHub token (hộp nhập mật khẩu của VS Code; token không đi qua webview), Kiểm tra ngay. Thay đổi có hiệu lực ngay.
- **Ngữ cảnh**: bảng `agentdeck.contextWindows` (mặc định + từng model) và ngưỡng khuyến nghị compact/clear (70/85). Một nút Lưu, ghi vào VS Code settings (Global).
- **Cảnh báo phiên rảnh**: bật/tắt và bốn số ở trên.
- **Session handoff**: chỉnh file cấu hình CỦA PLUGIN `session-handoff` (không phải VS Code settings): mode, remindAt, autoAt, maxChain, continue (kèm cảnh báo tốn lượt dùng), continueMode (Chạy ngầm = `claude -p` có log cạnh handoff, hoặc Mở cửa sổ terminal), nhóm "Bộ nhớ / vệ sinh" gồm archiveAfterDays (số ngày sau khi handoff đã xong thì `prune` coi là ứng viên LƯU TRỮ vào archive/, không bao giờ xoá, plugin không tự chạy prune; 1-3650, mặc định 30) và maxHandoffTokens (ngân sách token ước lượng cho một handoff, vượt thì `/session-handoff:handoff-status` cảnh báo; 500-50000, mặc định 3000), perSubmodule, gitnexusIndex, contextWindow (một số hoặc bảng), language, handoffDir (Toàn cục `~/.claude/session-handoff` là mặc định của plugin, Trong project `.claude/handoff`, Theo submodule `docs/handoff`, hoặc Chọn thư mục, có thể ngoài repo). Ô "Ghi vào": Người dùng = `~/.claude/session-handoff.json` (hoặc `$CLAUDE_CONFIG_DIR/session-handoff.json`), Workspace = `<thư mục workspace đầu tiên>/.claude/session-handoff.json`, hoặc một submodule trong danh sách repo đã biết. Từ plugin 0.2.1, file project không đáng tin: mode, remindAt, autoAt, contextWindow, continue, continueMode, maxChain, gitnexusIndex chỉ có hiệu lực ở phạm vi Người dùng (ở Workspace/Submodule các ô này bị ẩn kèm ghi chú, và file project chứa chúng sẽ có cảnh báo "plugin bỏ qua"); handoffDir trong file project chỉ nhận đường dẫn tương đối trong repo, còn ở file người dùng bị chặn `~/.claude/{commands,skills,agents,hooks,plugins}`, `settings*.json`, `~/.ssh`, `~/.config`, `~/.aws`, `~/.gnupg`. Đường dẫn file sẽ ghi hiện ngay trên trang. Một nút Lưu cố định ở cuối trang kiểm tra theo luật của plugin, giữ nguyên khoá lạ, ghi atomic, không ghi ngoài ba loại đường dẫn trên, và chỉ ghi khoá đã có trong file hoặc khác mặc định.
- **Plugin**: đọc `~/.claude/plugins/installed_plugins.json` chỉ để biết khoá `session-handoff@...` có không và version; chưa cài thì hiện lệnh cài kèm nút Sao chép.

`handoffDir` theo luật plugin (từ 0.1.1): nhận `~`/`~/...`, tuyệt đối hoặc tương đối; không có `..`; tuyệt đối không được là thư mục hệ thống hay cấp cao nhất (`C:\Windows`, `Program Files`, gốc ổ đĩa, `/etc`, `/usr`, `/home`). Dạng toàn cục thì `perSubmodule` bị bỏ qua và handoff nằm ở `<thư mục>/<tên-project>/`. Khác plugin: plugin im lặng dùng mặc định khi giá trị sai, còn trang Cài đặt từ chối lưu và báo lỗi theo từng trường.

## Ngôn ngữ

Setting `agentdeck.language`: `auto` (mặc định: VS Code đang để `vi` thì tiếng Việt, còn lại English) | `vi` | `en`. Đổi bằng nút `VI | EN`, trang Cài đặt, lệnh `AgentDeck: Language / Ngôn ngữ` hoặc Settings; các view đang mở cập nhật ngay. Số/tiền/ngày theo ngôn ngữ đã chọn. Chuỗi nằm ở `src/i18n/strings.ts`; thêm khoá vào cả hai ngôn ngữ (test kiểm tra).

## Tự cập nhật

Mặc định TẮT (`agentdeck.update.mode` = `off`, không gọi mạng). Nguồn: GitHub Releases của `agentdeck.update.repo` (mặc định `havv-workspaces/agentdeck`); kiểm tra khi khởi động rồi mỗi `agentdeck.update.intervalHours` (24h); chỉ nâng lên bản MỚI hơn; không chạy khi đang phát triển extension.

**Bật nhanh:** nút "Bật tự cập nhật" ở panel hoặc trang Cài đặt, hoặc lệnh `AgentDeck: Enable Auto-update`. Nếu chưa có token, VS Code hiện hộp nhập mật khẩu để dán token; huỷ thì KHÔNG bật. Sau đó đặt `agentdeck.update.mode = auto` (Global), kiểm tra ngay và báo kết quả. Tắt bằng nút "Tắt" hoặc `AgentDeck: Disable Auto-update`.

**Bảo mật:** bản phát hành không có checksum SHA256 (`digest` của asset hoặc file `.sha256`) bị từ chối, không cài. Các cài đặt update.*, `claudeDir`, `capacityPath`, `repos` có scope machine: chỉ đọc từ user settings, `.vscode/settings.json` của workspace không đổi được, và bị hạn chế trong workspace không tin cậy.

**Chế độ:** `notify` (hỏi trước khi cài, có nút Cập nhật / Bỏ qua phiên bản này) hoặc `auto` (tự tải, kiểm tra kích thước và SHA256, lưu vào globalStorage, cài bằng VS Code; việc Reload do bạn bấm).

**Token (hạn chế hiện tại).** Bản này luôn cần một GitHub token trước khi kiểm tra cập nhật; repo đã công khai nên kiểm tra không cần token là khả thi nhưng chưa được cài đặt. Lưu token bằng lệnh `AgentDeck: Set GitHub Token` (SecretStorage của VS Code; để trống = xoá) hoặc biến môi trường `GITHUB_TOKEN` trước khi mở VS Code. Không có token thì không gọi gì cả và panel ghi "chưa có token". Extension không chạy `gh` và không đọc file credential. Lỗi 404/401/403 hiện hướng dẫn rõ trong panel và khi bấm "Kiểm tra cập nhật ngay" (không in token hay tên tài khoản).

**Phát hành bản mới:** workflow `version-bump.yml` tự nâng patch trên `dev` một lần cho mỗi chu kỳ phát hành; `release.yml` mỗi ngày (02:17 UTC) kiểm tra version trên `main`, nếu chưa có tag thì build và tạo Release có `agentdeck-X.Y.Z.vsix` và `.sha256`. Push tag `vX.Y.Z` cũng phát hành bản đó.

## Dữ liệu và quyền riêng tư

- Chỉ đọc trên máy người cài. Không telemetry. Mạng chỉ dùng cho tự cập nhật khi bạn bật (chỉ gửi header Authorization và User-Agent chung, không gửi dữ liệu phiên).
- Nguồn: `~/.claude/projects/*/*.jsonl` (`message.usage`, bản ghi `cost-state`, `cwd`, `ai-title`), `subagents/*.meta.json`, `sessions/*.json` (trạng thái, thời gian, `name`/`nameSource` như trên), `~/.claude/plugins/installed_plugins.json` (chỉ khoá và version plugin session-handoff), file cấu hình `session-handoff.json`, và tên + mtime của file `.md` trong thư mục handoff (không đọc nội dung).
- Không đọc nội dung hội thoại; không đọc `ide/*.lock` (chứa token xác thực). Tên phiên/tiêu đề dẫn xuất từ hội thoại nên chỉ dùng để hiển thị cục bộ.

## Cấu hình (VS Code Settings, gõ "agentdeck")

| Setting | Mặc định | Ghi chú |
|---|---|---|
| `agentdeck.language` | `auto` | `auto` / `vi` / `en` |
| `agentdeck.update.mode` | `off` | `off` / `notify` / `auto` |
| `agentdeck.update.repo` | `havv-workspaces/agentdeck` | nguồn Releases |
| `agentdeck.update.intervalHours` | `24` | chu kỳ kiểm tra |
| `agentdeck.contextWindows` | `{"default":1000000}` | khớp theo tên model chứa khoá |
| `agentdeck.contextThresholds` | `{"compact":70,"warn":85}` | khuyến nghị compact / cảnh báo mạnh |
| `agentdeck.idleWarning.*` | xem trên | cảnh báo phiên rảnh |
| `agentdeck.capacityPath` | rỗng | đường dẫn `capacity.json` do llm-bench ghi |
| `agentdeck.repos` | rỗng | ghi đè danh sách repo gom chi phí (rỗng = submodule trong `.gitmodules`) |
| `agentdeck.pricing` | `{}` | USD/triệu token, chỉ dùng khi Claude Code báo `hasUnknownModelCost` |
| `agentdeck.claudeDir` | rỗng | rỗng = `~/.claude` |

## Giả định chưa kiểm chứng

- Định dạng `~/.claude` không có tài liệu chính thức: parser bỏ qua bản ghi lạ. Giá trị `status` của `sessions/*.json` mới thấy "busy"; các tên đang chạy khác (working, running, thinking...) là đoán, giá trị lạ được coi là không bận.
- Cửa sổ ngữ cảnh mặc định 1.000.000, ngưỡng 70/85 và cách tính phiên rảnh là mặc định chọn tay, chưa kiểm chứng cho từng model.
- Cấu hình hiệu lực của plugin ở cảnh báo phiên rảnh: user < `<repo gốc>/.claude` < `<submodule>/.claude` (phản chiếu luật plugin 0.1.2; thứ tự theo hook thực tế chưa so với Claude Code chạy thật).
- Tự cập nhật chưa thử với Release thật: lệnh `installFromVSIX`, việc tải asset qua redirect của GitHub, trường `digest` của asset.
- Trang Cài đặt, hộp thoại chọn thư mục và việc ghi settings Global đã test bằng mock và Chromium, chưa thử hết trong VS Code thật.
- Chỉ thử trên Windows.

## Phát triển

```
corepack pnpm install --ignore-workspace   # repo nằm trong node/apps nhưng giữ lockfile riêng
corepack pnpm typecheck && corepack pnpm test   # test tự dọn thư mục tạm (không để lại agentdeck-test-* trong %TEMP%)
corepack pnpm package                      # build + ra agentdeck-<version>.vsix
```

## Giấy phép

[MIT](LICENSE) © 2026 Vu Van Ha
