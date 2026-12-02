# CLAUDE.md — agentdeck

> Submodule của workspace `workspaces`. Công nghệ: TypeScript (strict), VS Code extension API, React + Vite (webview), vsce.

# Language (MUST FOLLOW)

- Trả lời user bằng **tiếng Việt** (giải thích, tóm tắt, câu hỏi).
- Code, identifier, đường dẫn, lệnh, commit message, log giữ nguyên tiếng Anh.
- Comment trong code: giữ phong cách sẵn có của file, không dịch comment cũ.
- Lỗi trích từ log/tool: giữ nguyên bản gốc, rồi giải thích bằng tiếng Việt.

# Tooling

- Ưu tiên `rg` thay `grep`.
- Với code đã index bởi GitNexus: dùng `query`/`context`/`impact` thay vì grep tay.

# Behavior Rules (MUST FOLLOW)

1. **Clarify trước khi code** — task mơ hồ, nhiều cách hiểu, hoặc đụng định dạng dữ liệu / hợp đồng giữa các công cụ → hỏi user, KHÔNG tự đoán.
2. **Simplicity first** — giải pháp đơn giản nhất chạy được; tái dùng pattern có sẵn.
3. **Surgical changes** — chỉ sửa tối thiểu, không refactor phần không liên quan.
4. **Define done** — nêu rõ tiêu chí hoàn thành / test case trước khi code.
5. Task lớn: trình bày Understanding → Questions → Approach → Scope, chờ user xác nhận rồi mới code.

# Stack & Conventions

- Extension chia hai phần: `src/extension/` (Node, đọc file + đo phần cứng) và `webview/` (React, chỉ hiển thị; nói chuyện với extension qua `postMessage`).
- Định dạng `~/.claude` KHÔNG có tài liệu chính thức: parser phải bỏ qua loại bản ghi lạ, không crash, và đọc trường `version` để biết bản.
- Chỉ lấy trường số liệu (token, chi phí, thời gian, cwd, trạng thái). KHÔNG lưu/log nội dung hội thoại. KHÔNG đọc `ide/*.lock` và trường `authToken`.
- File lớn (hàng chục MB): đọc tăng dần (nhớ byte offset), theo dõi bằng file watcher; không đọc lại toàn bộ mỗi lần.
- Chi phí lấy từ `cost-state.totalCostUSD` (lấy bản mới nhất theo `sessionId`); chỉ tự tính khi `hasUnknownModelCost`.
- Gán repo: khớp `cwd` từng dòng với đường dẫn submodule (tiền tố dài nhất), không dựa vào tên thư mục `projects/`.
- Test dùng fixture giả trong `test/`; không commit dữ liệu thật từ `~/.claude`.
- Không có telemetry, không gọi mạng (trừ kiểm tra bản mới trên GitHub nếu bật rõ ràng).
- Lệnh (dự kiến): `pnpm install`, `pnpm build`, `pnpm test`, `pnpm package` (ra .vsix).

# Git workflow (MANDATORY)

- `git pull` (merge). FORBIDDEN: `git pull --rebase`, `git rebase` trên nhánh dùng chung.
- `git pull` và merge trước khi sửa bất cứ thứ gì.
- `main` là nhánh mặc định/ổn định: KHÔNG commit thẳng, chỉ merge từ `dev`.
- Phát triển hằng ngày trên nhánh `dev`. `feature/*`, `fix/*` là tuỳ chọn cho thay đổi lớn: merge vào `dev` rồi xoá nhánh.
- Trailer `Co-Authored-By` chỉ là tài khoản của người dùng đang làm việc; FORBIDDEN ghi tên model/Claude hay `noreply@anthropic.com`.
- Commit nhiều dòng: dùng `git commit -F <file>`.
- Repo này là submodule: push repo này TRƯỚC, rồi mới bump con trỏ ở repo root `workspaces`.
- Trong submodule luôn `git switch <branch>` trước khi commit (tránh detached HEAD).

# Security

- Không commit secret; dùng `.env` (đã ignore) và cập nhật `.env.example` khi thêm biến.
- Validate mọi input từ ngoài.
