# Tham chiếu CLI

[English](../../reference/cli.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Tệp thực thi thống nhất `custgrav` nằm tại `packages/cli/bin.mjs` (đăng ký dưới `"bin": { "custgrav": "packages/cli/bin.mjs" }` trong `package.json` gốc).

## Cú pháp chung

```bash
custgrav <command> [args...]
# hoặc không cần npm link:
node packages/cli/bin.mjs <command> [args...]
```

Tùy chọn toàn cục:

- `-h`, `--help` — Hiển thị tóm tắt cú pháp lệnh
- `-v`, `--version` — In phiên bản CLI (`2.0.0`)

## Hệ thống lệnh

| Lệnh | Script (`packages/cli/`) | Tóm tắt & các cờ thường dùng |
| --- | --- | --- |
| `custgrav host [args...]` | `commands/host.mjs` | Patch, kiểm tra hoặc khôi phục `app.asar` desktop. Cờ: `--check`, `--restore`, `--resources <path>`, `--patch-language-server`, `--help`. |
| `custgrav host update <check\|prepare>` | `patcher/update-preflight.mjs` | Kiểm tra hoặc chuẩn bị an toàn trước khi cập nhật host desktop/IDE. Cờ: `--resources <path>`, `--settings <path>`, `--data-dir <path>`, `--json`. |
| `custgrav host clone-mac [args...]` | `patcher/macos-clone.mjs` | Nhân bản và patch bundle `.app` trên macOS mà không sửa bản gốc. Cờ: `--source`, `--target`, `--force`, `--sign`, `--deep`, `--entitlements`, `--timestamp`, `--verify`, `--strict`, `--xml`, `--help`. |
| `custgrav ide <check\|apply\|restore\|status\|launch>` | `commands/ide.mjs` | Quản lý cấu hình endpoint cho host IDE độc lập. Cờ: `--app`, `--resources`, `--executable`, `--settings`, `--settings-only`, `--user-data-dir`, `--data-dir`, `--proxy-url`, `--port`, `--hub`, `--cloud`, `--csrf`, `--subclient`, `--allow-unverified-commit`. |
| `custgrav ide mcp [args...]` | `commands/ide-mcp.mjs` | Đăng ký hoặc gỡ stdio MCP server `custgrav-delegation` trong IDE. Cờ: `--config`, `--data-dir`. |
| `custgrav proxy <start\|stop\|status>` | `commands/proxy.mjs` | Khởi chạy, dừng hoặc xem trạng thái loopback proxy độc lập. Cờ: `--port <n>`, `--data-dir <path>`, `--open`. |
| `custgrav hub [args...]` | `commands/hub.mjs` | Khởi chạy hoặc quản lý máy chủ định tuyến `@custgrav/hub` và Web Console. |
| `custgrav models [args...]` | `commands/models.mjs` | Liệt kê, thêm hoặc probe mô hình tùy chỉnh. Cờ: `--json`, `--add`, `--name`, `--display-name`, `--provider`, `--api-format`, `--api-url`, `--model`, `--api-key`, `--api-key-env`, `--reasoning-effort`, `--stream`, `--no-round-trip`, `--data-dir`. |
| `custgrav doctor [--json]` | `commands/doctor.mjs` | Chẩn đoán chỉ đọc đối với build manifest, cấu hình và endpoint. Cờ: `--json`, `--resources`, `--models`, `--proxy-url`, `--gateway-url`, `--patch-language-server`. |
| `custgrav workers-ai [args...]` | `commands/workers-ai.mjs` | Thiết lập hoặc xoay vòng token và mô hình Cloudflare Workers AI. Cờ: `--account-id`, `--token-file`, `--bootstrap-file`, `--select`, `--rotate`, `--expires-in-days`, `--expires-on`, `--data-dir`, `--help`. |
| `custgrav mcp telemetry` | `mcp/telemetry.mjs` | Khởi chạy stdio MCP server đo đạc chỉ đọc (`byom_status`, `byom_stats`, `byom_routes`). |
| `custgrav mcp delegation` | `mcp/delegation.mjs` | Khởi chạy stdio MCP server ủy quyền mô hình thuần văn bản (`list_custom_models`, `delegate_to_model`). |

## Các alias `npm run` ở thư mục gốc

| `npm run <script>` | Tác vụ |
| --- | --- |
| `kernel:build` | Biên dịch `@custgrav/kernel` (ESM + CJS) |
| `runtime:build` | Biên dịch `@custgrav/runtime`, đồng bộ kernel vendor, đóng gói `overlay.js`, sinh `manifest.json` |
| `build` | Chạy `kernel:build` rồi `runtime:build` |
| `dev` | Theo dõi & đóng gói lại `packages/runtime/dist/overlay.js` |
| `hub:build` | Build `@custgrav/kernel` rồi `@custgrav/hub` |
| `hub` | Chạy `custgrav hub` |
| `test` / `test:watch` | Chạy bộ test Vitest cho `@custgrav/kernel` và `@custgrav/runtime` |
| `hub:test` | Chạy bộ test cô lập của `@custgrav/hub` (`run-hub.ts`) |
| `test:integration` | Chạy smoke test đầu-cuối proxy -> hub -> upstream |
| `lint` / `lint:fix` | Chạy ESLint trên các tệp TypeScript của workspace |
| `format` / `format:check` | Chạy Prettier trên mã nguồn workspace |
| `clean` | Xóa cache build TypeScript (`tsc --build --clean`) |
| `doctor` / `doctor:repair` | Chạy `custgrav doctor` / `custgrav host` |
| `patch:check` / `patch:restore` | Chạy `custgrav host --check` / `custgrav host --restore` |
| `mac:clone` | Chạy `custgrav host clone-mac` |
| `update:check` / `update:prepare` | Chạy `custgrav host update check` / `prepare` |
| `ide:check` / `ide:apply` / `ide:restore` / `ide:status` / `ide:launch` / `ide:mcp` | Alias mỏng gọi `custgrav ide ...` |
| `proxy:start` / `proxy:stop` / `proxy:status` | Alias mỏng gọi `custgrav proxy ...` |
| `models:cli` | Chạy `custgrav models` |
| `workers-ai:setup` | Chạy `custgrav workers-ai` |
| `telemetry:mcp` / `model:mcp` | Chạy `custgrav mcp telemetry` / `custgrav mcp delegation` |

## Mã thoát (Exit Codes)

- `0` — Lệnh thành công (hoặc chẩn đoán hợp lệ)
- `1` — Lệnh/cờ không hợp lệ, xác minh thất bại hoặc lỗi runtime nghiêm trọng

## Tài liệu liên quan

- [Cài đặt Host Desktop](../start/desktop-host.md)
- [Cài đặt Host IDE](../start/ide-host.md)
- [Công cụ MCP](mcp-tools.md)
