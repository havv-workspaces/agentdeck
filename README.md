# agentdeck

Extension VS Code theo dõi việc dùng Claude Code: token và chi phí theo repo/submodule, tiến trình các agent đang chạy, và RAM/CPU/GPU của máy.

> Trạng thái: v0.1 (M0-M7). Thiết kế: [docs/design.md](docs/design.md). Kiến trúc tổng thể ở README của repo `workspaces`.

## Cấu trúc

```
src/extension/   Node (extension host): đọc ~/.claude (chỉ trường số liệu), theo dõi file, gán theo cwd -> submodule, đo phần cứng
webview/         React + Vite: giao diện trong VS Code (bảng token/chi phí, danh sách agent, biểu đồ phần cứng)
test/            fixture jsonl giả (không dùng dữ liệu thật)
.github/workflows/release.yml   tag vX.Y.Z -> build .vsix -> GitHub Release (repo private)
```

## Giao diện

Có giao diện: React chạy trong webview của VS Code (panel + view ở sidebar), dùng biến màu theme của VS Code để sáng/tối tự khớp.

## Dữ liệu và quyền riêng tư

- Chỉ đọc trên máy người cài, không gửi dữ liệu đi đâu.
- Nguồn: `~/.claude/projects/*/*.jsonl` (`message.usage`, bản ghi `cost-state`, `cwd`), `subagents/*.meta.json`, `sessions/*.json` (trường trạng thái; `name` chỉ khi là tên user đặt, `nameSource` chỉ để so sánh), và bản ghi `ai-title` trong transcript (tiêu đề phiên). Nhãn phiên hiển thị `Tên (id)`: tên user đặt, nếu không có thì ai-title mới nhất, nếu không thì chỉ id. Tên/tiêu đề chỉ hiện trong webview, không ghi log/lỗi/file, không gửi đi.
- Không đọc nội dung hội thoại; không đọc `ide/*.lock` (chứa token xác thực).

## Ngôn ngữ

Giao diện webview và các chuỗi của extension hỗ trợ Tiếng Việt và English. Setting `agentdeck.language`: `auto` (mặc định: VS Code đang để `vi` thì dùng tiếng Việt, còn lại English) | `vi` | `en`. Cũng đổi được bằng nút `VI | EN` ở header panel hoặc lệnh `AgentDeck: Language / Ngôn ngữ` (Command Palette). Đổi là các view đang mở cập nhật ngay, không cần cài lại. Tên lệnh và mô tả setting (manifest) theo ngôn ngữ hiển thị của VS Code (`package.nls*.json`), không theo `agentdeck.language`. Chuỗi nằm ở một chỗ: `src/i18n/strings.ts`; thêm khoá vào cả hai ngôn ngữ (test kiểm tra).

## Tự cập nhật

Mặc định TẮT (`agentdeck.update.mode` = `off`, không gọi mạng).

**Bật nhanh bằng nút/lệnh:** trong panel AgentDeck bấm nút "Bật tự cập nhật" ở dòng trạng thái cập nhật, hoặc chạy lệnh `AgentDeck: Bật tự cập nhật` (`AgentDeck: Enable Auto-update`). Nếu chưa có token, VS Code hiện hộp nhập (dạng mật khẩu) để dán GitHub token; bấm huỷ thì KHÔNG bật. Sau đó extension đặt `agentdeck.update.mode = auto` ở user settings (Global), kiểm tra ngay và báo kết quả bằng thông báo. Tắt bằng nút "Tắt" hoặc lệnh `AgentDeck: Tắt tự cập nhật`.

Lưu ý: các lệnh `AgentDeck: ...` chạy từ Command Palette của VS Code (Ctrl/Cmd+Shift+P, gõ tên lệnh), KHÔNG gõ trong terminal.

**Bật thủ công:** Settings → `agentdeck.update.mode` = `notify` (hỏi trước khi cài) hoặc `auto` (tự tải, kiểm tra SHA256/kích thước, cài; việc reload VS Code vẫn do bạn bấm). Nguồn là GitHub Releases của `agentdeck.update.repo` (mặc định `havv-workspaces/agentdeck`), kiểm tra khi khởi động rồi mỗi `agentdeck.update.intervalHours` (24h). Chỉ nâng lên bản mới hơn, không chạy khi đang dev.

Repo private nên cần token (quyền đọc Contents của repo): chạy lệnh `AgentDeck: Set GitHub Token` (lưu trong SecretStorage của VS Code, để trống = xoá), hoặc đặt biến môi trường `GITHUB_TOKEN` trước khi mở VS Code. Không có token thì không gọi gì cả và panel ghi "chưa có token". Extension không chạy `gh` và không đọc file credential.

Phát hành bản mới để updater thấy: nâng `version` trong `package.json`, commit, `git tag vX.Y.Z` rồi push tag; workflow tạo Release có `agentdeck-X.Y.Z.vsix` và `.sha256`.

## Trang Cài đặt

Mở bằng nút bánh răng (⚙) ở header của panel/sidebar (có nút Quay lại); hoặc lệnh `AgentDeck: Kiểm tra cập nhật ngay` cho riêng việc kiểm tra bản mới (Command Palette, Ctrl/Cmd+Shift+P, không gõ trong terminal). Trang gồm:

- **Chung**: ngôn ngữ (Tự động/VI/EN), cập nhật (Tắt/Thông báo/Tự cài), nút Đặt GitHub token (hộp nhập mật khẩu của VS Code, token không đi qua webview), Kiểm tra ngay.
- **Ngữ cảnh**: bảng `agentdeck.contextWindows` (mặc định + từng model: thêm/xoá/sửa) và ngưỡng khuyến nghị compact/clear (`agentdeck.contextThresholds`, mặc định 70/85). Ghi vào VS Code settings, phạm vi Global.
- **Session handoff**: chỉnh file cấu hình CỦA PLUGIN `session-handoff` (không phải VS Code settings): mode, remindAt, autoAt, maxChain, continue (kèm cảnh báo tốn lượt dùng) và continueMode (Chạy ngầm = `claude -p` có file log cạnh handoff, hoặc Mở cửa sổ terminal tương tác; chỉ có tác dụng khi bật continue), perSubmodule, gitnexusIndex, contextWindow (một số hoặc bảng), language, handoffDir (chọn nhanh: Toàn cục `~/.claude/session-handoff` (mặc định của plugin), Trong project `.claude/handoff`, Theo submodule `docs/handoff`, hoặc Chọn thư mục bằng hộp thoại, có thể nằm ngoài repo). Ô "Ghi vào": Người dùng = `~/.claude/session-handoff.json` (hoặc `$CLAUDE_CONFIG_DIR/session-handoff.json`), Workspace = `<thư mục workspace đầu tiên>/.claude/session-handoff.json`, hoặc một submodule trong danh sách repo đã biết = `<submodule>/.claude/session-handoff.json`. Đường dẫn file sẽ ghi hiện ngay trên trang. Lưu = kiểm tra theo đúng luật của plugin, giữ nguyên các khoá lạ, ghi atomic (file tạm + đổi tên), không ghi đâu ngoài ba loại đường dẫn trên. Chỉ ghi các khoá đã có trong file hoặc khác mặc định, để file workspace không đè mặc định lên file người dùng.
- **Plugin**: đọc `~/.claude/plugins/installed_plugins.json` chỉ để biết khoá `session-handoff@...` có không và version. Chưa cài thì hiện lệnh cài kèm nút Sao chép.

Lưu ý về `handoffDir` (luật của plugin session-handoff từ 0.1.1): nhận `~`/`~/...`, đường dẫn tuyệt đối hoặc tương đối; không có đoạn `..`; đường dẫn tuyệt đối không được là thư mục hệ thống hay cấp cao nhất (`C:\Windows`, `Program Files`, gốc ổ đĩa, `/etc`, `/usr`, `/home`). Dạng toàn cục (`~` hoặc tuyệt đối): `perSubmodule` bị bỏ qua và handoff nằm ở `<thư mục>/<tên-project>/` (trang Cài đặt có ghi chú này). Nếu file chưa có khoá `handoffDir`, trang hiện lựa chọn Toàn cục và không ghi khoá này khi giá trị bằng mặc định. Khác plugin: plugin im lặng dùng mặc định khi giá trị sai, còn trang Cài đặt từ chối lưu và báo lỗi theo từng trường.

## Phát triển

```
pnpm install --ignore-workspace   # repo nằm trong node/apps nhưng giữ lockfile riêng
pnpm typecheck && pnpm test
pnpm package                      # ra agentdeck-<version trong package.json>.vsix
```

## Cài đặt

Yêu cầu: VS Code >= 1.90 và lệnh `code` có trong PATH (VS Code: `Ctrl/Cmd+Shift+P` → "Shell Command: Install 'code' command in PATH" trên macOS/Linux; Windows tự có).

**Cách 1: tải bản phát hành** (cần quyền Read repo): tải `agentdeck-x.y.z.vsix` ở trang Releases, rồi:

```
code --install-extension agentdeck-x.y.z.vsix
```

**Cách 2: tự build từ mã nguồn** (Node >= 20, pnpm):

| Hệ điều hành | Lệnh |
|---|---|
| Windows (PowerShell) | `corepack pnpm install --ignore-workspace; corepack pnpm package; code --install-extension (Get-ChildItem agentdeck-*.vsix).FullName` |
| macOS / Linux | `corepack pnpm install --ignore-workspace && corepack pnpm package && code --install-extension ./agentdeck-*.vsix` |

Chạy trong thư mục `agentdeck` (file `.vsix` được tạo ở đây). `corepack` đi kèm Node nên không cần cài `pnpm`; muốn gõ `pnpm` trực tiếp thì `npm i -g pnpm`.

Sau khi cài, khởi động lại VS Code. Mở giao diện bằng icon AgentDeck ở thanh bên hoặc lệnh `AgentDeck: Open Panel`. Bản cài từ file không tự cập nhật; muốn cập nhật thì cài lại `.vsix` mới.

Hiện chỉ đã thử trên Windows. Đọc `~/.claude` theo đường dẫn home của từng hệ điều hành nên macOS/Linux kỳ vọng chạy được nhưng chưa kiểm chứng; phần đo GPU chưa làm (hiển thị n/a).

Cấu hình (VS Code Settings, gõ "agentdeck"): `agentdeck.language`, `agentdeck.update.*`, `agentdeck.contextWindows` (khớp theo tên model chứa khoá, mặc định `default` = 1.000.000; model có cửa sổ 200K cần đặt tương ứng, vd `{"default":1000000,"haiku":200000}`), `agentdeck.capacityPath` (đường dẫn `capacity.json` do llm-bench ghi), `agentdeck.repos`, `agentdeck.pricing`, ngưỡng compact/clear.

## Giấy phép

Chỉ dùng cá nhân, bảo lưu mọi quyền (xem LICENSE).
