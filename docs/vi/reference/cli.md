# Tham chiếu CLI

[English](../../reference/cli.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Tệp thực thi thống nhất `custgrav` nằm tại `packages/cli/bin.mjs` (đăng ký dưới `"bin": { "custgrav": "packages/cli/bin.mjs" }` trong `package.json` gốc). Cài toàn cục bằng `npm i -g custgrav`, chạy nhanh qua `npx custgrav`, hoặc liên kết từ mã nguồn bằng `npm link --ignore-scripts`.

## Cú pháp chung

```bash
custgrav                       # Mở menu chọn số tương tác trong terminal (hoặc in help ở non-TTY)
custgrav up [options]          # 1 lệnh nạp cấu hình host, restart proxy & doctor (kèm kiểm tra build trong mã nguồn)
custgrav <command> [args...]
# hoặc không cần cài toàn cục / npm link:
npx custgrav <command> [args...]
node packages/cli/bin.mjs <command> [args...]
```

Tùy chọn toàn cục (mọi subcommand đều hỗ trợ `-h` / `--help` nhất quán và thoát với mã `0`):

- `-h`, `--help` — Hiển thị tóm tắt cú pháp lệnh
- `-v`, `--version` — In phiên bản CLI (`2.0.0`, đọc từ metadata package)

## Hệ thống lệnh

| Lệnh | Script (`packages/cli/`) | Tóm tắt & các cờ hỗ trợ |
| --- | --- | --- |
| `custgrav up [args...]` / `custgrav apply [args...]` | `commands/up.mjs` | Tự nhận diện Desktop/IDE/Zero-Patch, tự build khi cũ (chỉ trong mã nguồn; `--build` báo lỗi `PREBUILT_PACKAGE` trong bản npm), nạp cấu hình, mở Desktop/IDE (`--launch`), mở UI trình duyệt (`--open`, gồm cả Zero-Patch), khởi động lại proxy và chạy `doctor`. Cờ: `--mode <auto\|ide\|desktop\|zero-patch>`, `--build`, `--no-build`, `--no-restart`, `--no-doctor`, `--launch`, `--open`, `--show-token`, `--dry-run`, `--json`, `--resources`, `--settings`, `--executable`, `--data-dir`, `--port`, `--settings-only`, `--allow-unverified-commit`, `--patch-language-server`, `--model-url`, `--no-model-url`, `--help`. |
| `custgrav` (TTY) / `custgrav menu [args...]` | `commands/menu.mjs` | Mở menu chọn số tương tác (`1` nạp & reload, `2` mở Antigravity, `3` mở web UI, `4` gán Orchestrator/Executor, `5` doctor, `6` trợ giúp CLI). Cờ: `--port <n>`, `--data-dir <path>`, `--help`. |
| `custgrav host [args...]` | `commands/host.mjs` | Patch, kiểm tra hoặc khôi phục `app.asar` desktop. Cờ: `--check`, `--restore`, `--resources <path>`, `--patch-language-server`, `--help`. |
| `custgrav host update <check\|prepare> --resources <path>` | `patcher/update-preflight.mjs` | **Chỉ Windows** — kiểm tra/chuẩn bị an toàn trước khi cập nhật vendor (`PROCESS_CHECK_UNAVAILABLE` trên macOS/Linux). **Bắt buộc `--resources <path>`.** Cờ: `--resources <path>`, `--settings <path>`, `--data-dir <path>`, `--json`, `--help`. |
| `custgrav host clone-mac [args...]` | `patcher/macos-clone.mjs` | Nhân bản, patch và tự động ký ad-hoc lại bundle `.app` trên macOS mà không sửa bản gốc. Cờ: `--source <app>`, `--target <app>`, `--help`. |
| `custgrav ide <check\|apply\|restore\|status\|launch>` | `commands/ide.mjs` | Quản lý cấu hình endpoint & biến môi trường launcher cho IDE (`CLOUD_CODE_URL`, `AICODE_ENDPOINT_URL`). Cờ: `--resources`, `--executable`, `--settings`, `--settings-only`, `--data-dir`, `--proxy-url`, `--port`, `--allow-unverified-commit`, `--help`. |
| `custgrav ide mcp <apply\|status\|restore>` | `commands/ide-mcp.mjs` | Đăng ký, kiểm tra hoặc gỡ stdio MCP server ủy quyền (`packages/cli/mcp/delegation.mjs`) dưới khóa **`"custom-models"`** trong `mcp_config.json` của IDE. Cờ: `--config <path>`, `--data-dir <path>`, `--help`. |
| `custgrav zero-patch <detect\|status\|sync-ide\|launch\|install\|uninstall>` | `commands/zero-patch.mjs` | Chế độ IDE Zero-Patch opt-in không sửa tệp nhị phân/JS của IDE (`status` theo kiểu fail-closed; ẩn `#token=` trừ khi có `--show-token`). Cờ: `--settings`, `--executable`, `--data-dir`, `--port`, `--model-url`, `--no-model-url`, `--show-token`, `--dry-run`, `--json`, `--keep-proxy`, `--help`. |
| `custgrav proxy <start\|stop\|restart\|status\|run>` | `commands/proxy.mjs` | Khởi chạy (nền), dừng, khởi động lại, xem trạng thái hoặc chạy trực tiếp foreground (`run`) loopback proxy độc lập (mặc định ẩn `#token=`). Cờ: `--port <n>`, `--data-dir <path>`, `--open`, `--model-url`, `--show-token`, `--help`. |
| `custgrav hub <setup\|start\|serve\|stop\|status\|health\|config\|logs>` | `commands/hub.mjs` | Quản lý máy chủ định tuyến `@custgrav/hub` và Web Console (gọi `custgrav hub` trần chỉ in help rồi thoát). Subcommand: `setup [--non-interactive]`, `start [--foreground]`, `serve`, `stop`, `status`, `health`, `config [get KEY \| set KEY VALUE]`, `logs [list]`, `--help`. |
| `custgrav models <list\|detect-local\|add\|test-tools\|roles> [args...]` | `commands/models.mjs` | Liệt kê, dò cục bộ, thêm, kiểm thử tool (`test-tools` bắt buộc `--name` hoặc `--provider` + `--model`), hoặc cấu hình vai trò (`roles show\|set\|reset\|model`). Cờ chung: `--json`, `--add`, `--name`, `--display-name`, `--provider`, `--api-format`, `--auth-mode`, `--api-url`, `--model`, `--api-key-env`, `--reasoning-effort`, `--native-roles`, `--stream`, `--no-round-trip`, `--data-dir`, `--help`. **14 cờ của `models roles set`:** `--fallback`, `--mode`, `--placement`, `--filter-catalog`, `--role-id-mode`, `--native-orchestrators`, `--native-executors`, `--pinned-orchestrators`, `--pinned-executors`, `--exclude-orchestrators`, `--exclude-executors`, `--swarm-default-worker <name\|none\|off\|default>`, `--include-swarm-suggested <true\|false>`, `--swarm-models <names\|all\|none\|off\|default>` (danh sách `model.name` chính xác phân tách dấu phẩy tối đa `64` mục, `all`, hoặc `none`/`off`/`default`/rỗng để xóa; từ chối cặp mâu thuẫn với `--include-swarm-suggested`). |
| `custgrav doctor [args...]` | `commands/doctor.mjs` | Chẩn đoán chỉ đọc đối với build manifest, cấu hình, trạng thái Orchestrator/Mendel và endpoint. Cờ: `--json`, `--resources`, `--models`, `--proxy-url`, `--gateway-url`, `--help`. |
| `custgrav workers-ai <wizard\|existing\|create\|verify-only> [args...]` | `commands/workers-ai.mjs` | Thiết lập, xác minh, tạo mới hoặc xoay vòng token và mô hình Cloudflare Workers AI (mặc định `wizard` khi không truyền tham số). Cờ: `--account-id`, `--token-file`, `--bootstrap-file`, `--select`, `--rotate`, `--expires-in-days`, `--expires-on`, `--data-dir`, `--help`. |
| `custgrav mcp telemetry [args...]` | `mcp/telemetry.mjs` | Khởi chạy stdio MCP server đo đạc chỉ đọc (`byom_status`, `byom_stats`, `byom_routes`). Cờ: `--data-dir <path>`, `--proxy-port <n>`. |
| `custgrav mcp delegation [args...]` | `mcp/delegation.mjs` | Khởi chạy stdio MCP server ủy quyền mô hình thuần văn bản (`list_custom_models`, `delegate_to_model`). Cờ: `--data-dir <path>`. |

> **Lưu ý bảo mật về `--show-token`:** Mặc định, `custgrav proxy`, `custgrav zero-patch` và `custgrav up` lược bỏ chuỗi `/_addon/#token=<64-hex>` khỏi stdout CLI và báo cáo `--json`. Chỉ truyền `--show-token` khi bạn chủ đích muốn in URL kèm token.

## Các alias `npm run` ở thư mục gốc

| `npm run <script>` | Tác vụ |
| --- | --- |
| `kernel:build` | Biên dịch `@custgrav/kernel` (ESM + CJS) |
| `runtime:build` | Biên dịch `@custgrav/runtime`, đồng bộ kernel vendor, đóng gói `overlay.js`, sinh `build-info.js` & `manifest.json` tất định |
| `build` | Chạy `kernel:build` rồi `runtime:build` |
| `dev` | Theo dõi & đóng gói lại `packages/runtime/dist/overlay.js` |
| `hub:build` | Build `@custgrav/kernel`, biên dịch `@custgrav/hub` và vendor ESM kernel (`sync-hub-kernel.mjs`) |
| `hub` | Chạy `custgrav hub` (truyền subcommand sau `--`, ví dụ `npm run hub -- start --foreground`) |
| `gateway:install` | Alias tương thích chạy `npm install --ignore-scripts` |
| `gateway:build` | Alias tương thích chạy `npm run hub:build` |
| `gateway:test` | Alias tương thích chạy `npm run hub:test` |
| `gateway` | Alias tương thích chạy `custgrav hub` (truyền subcommand sau `--`) |
| `prepublishOnly` | Chạy `npm run build && npm run hub:build` trước khi publish npm |
| `test` / `test:watch` | Chạy bộ test Vitest cho `@custgrav/kernel` và `@custgrav/runtime` |
| `hub:test` | Chạy bộ test cô lập của `@custgrav/hub` (`run-hub.ts`) |
| `test:integration` | Chạy smoke test đầu-cuối proxy -> hub -> upstream |
| `lint` / `lint:fix` | Chạy ESLint trên mã nguồn TypeScript (`packages/{kernel,runtime}`) |
| `format` / `format:check` | Chạy Prettier trên `packages/*/src/**/*.ts` |
| `clean` | Xóa hai thư mục đã biên dịch `packages/kernel/dist` và `packages/hub/dist` |
| `doctor` / `doctor:repair` | Chạy `custgrav doctor` / `custgrav host` |
| `patch:check` / `patch:restore` | Chạy `custgrav host --check` / `custgrav host --restore` |
| `mac:clone` | Chạy `custgrav host clone-mac` |
| `update:check` / `update:prepare` | Chạy `custgrav host update check` / `prepare` (truyền `-- --resources <path>`; chỉ Windows) |
| `ide:check` / `ide:apply` / `ide:restore` / `ide:status` / `ide:launch` / `ide:mcp` | Alias mỏng gọi `custgrav ide ...` |
| `up` / `apply` | Chạy `custgrav up` (1 lệnh tự kiểm tra build, nạp host, restart proxy & doctor) |
| `menu` | Mở menu chọn số tương tác (`custgrav menu`) |
| `proxy:start` / `proxy:stop` / `proxy:restart` / `proxy:status` | Alias mỏng gọi `custgrav proxy ...` |
| `models:cli` | Chạy `custgrav models <subcommand>` (ví dụ `npm run models:cli -- list`) |
| `workers-ai:setup` | Chạy `custgrav workers-ai` |
| `telemetry:mcp` / `model:mcp` | Chạy `custgrav mcp telemetry` / `custgrav mcp delegation` |

## Mã thoát (Exit Codes)

- `0` — Lệnh thành công (bao gồm `-h` / `--help`, hoặc chẩn đoán hợp lệ)
- `1` — Lệnh/cờ không hợp lệ, xác minh thất bại hoặc lỗi runtime nghiêm trọng

## Tài liệu liên quan

- [Cài đặt Host Desktop](../start/desktop-host.md)
- [Cài đặt Host IDE](../start/ide-host.md)
- [Công cụ MCP](mcp-tools.md)
