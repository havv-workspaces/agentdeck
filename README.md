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
- Nguồn: `~/.claude/projects/*/*.jsonl` (`message.usage`, bản ghi `cost-state`, `cwd`), `subagents/*.meta.json`, `sessions/*.json` (trường trạng thái).
- Không đọc nội dung hội thoại; không đọc `ide/*.lock` (chứa token xác thực).

## Phát triển

```
pnpm install --ignore-workspace   # repo nằm trong node/apps nhưng giữ lockfile riêng
pnpm typecheck && pnpm test
pnpm package                      # ra agentdeck-0.1.0.vsix
```

## Cài đặt

Tải `.vsix` ở trang Releases (cần quyền Read repo), rồi `code --install-extension agentdeck-x.y.z.vsix`. Bản cài từ file không tự cập nhật.

## Giấy phép

Chỉ dùng cá nhân, bảo lưu mọi quyền (xem LICENSE).
