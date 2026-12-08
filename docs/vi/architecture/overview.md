# Tổng quan hệ thống

[English](../../architecture/overview.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav v2.0.0 được thiết kế theo mô hình **monorepo 4 workspace của npm** (`packages/*`), dùng một `package-lock.json` duy nhất ở gốc và phát hành dưới dạng **một gói npm `custgrav` tự chứa duy nhất** (`@custgrav/kernel` không có phụ thuộc runtime bên ngoài).

## Đồ thị Workspace

```text
                    +-------------------+
                    |  @custgrav/kernel |  (0 dep runtime; TS thuần; ESM + CJS)
                    +---------+---------+
                              |
              +---------------+---------------+
              |                               |
              v                               v
   +--------------------+          +--------------------+
   | @custgrav/runtime  |          |   @custgrav/hub    |
   | (CJS, tự chứa cho  |          | (ESM, node:sqlite, |
   |  ASAR + loopback)  |          |  Console offline)  |
   +--------------------+          +--------------------+
              ^                               ^
              |                               |
              +---------------+---------------+
                              |
                    +---------+---------+
                    |   @custgrav/cli   |  (Lệnh thống nhất `custgrav`)
                    +-------------------+
```

## Trách nhiệm từng gói

### 1. `@custgrav/kernel` (`packages/kernel/`)

Logic giao thức và reasoning thuần, không có side-effect, được chia sẻ toàn kho mã:

- `capabilities.ts` — nhận diện họ mô hình và ma trận năng lực
- `reasoning.ts` — `VALID_REASONING_EFFORTS`, adaptive thinking và tham số compaction
- `inline-think.ts` — bộ tách thẻ `<think>...</think>` theo luồng (streaming)
- `signatures.ts` — kiểm tra và phát lại chữ ký thinking dạng opaque
- `usage.ts` — chuẩn hóa bộ đếm token đa provider và lọc keepalive
- `compat-cache.ts` — bộ đệm opt-out tương thích sau HTTP 2xx có giới hạn kích thước
- `codecs/` — các bộ mã hóa giao thức thuần (`google.ts`, `ollama.ts`, `tools.ts`, `degraded-tools.ts`, `media.ts`, `types.ts`)

Được biên dịch song song ra `dist/esm/` (vendor vào `@custgrav/hub` qua `sync-hub-kernel.mjs`) và `dist/cjs/` (vendor vào `@custgrav/runtime` qua `sync-kernel-dist.mjs`).

### 2. `@custgrav/runtime` (`packages/runtime/`)

Các module TypeScript chia theo miền nghiệp vụ, biên dịch ra CommonJS tại `packages/runtime/dist/`:

- `vault/` — lưu trữ bí mật mã hóa (`crypto-store.ts`), khóa tệp (`file-lock.ts`), kho mô hình (`model-store.ts`), kiểm tra lược đồ (`schema-validator.ts`)
- `catalog/` — preset provider (`providers.ts`), manifest/định danh/hành động (`catalog-manifest.ts`, `model-identity.ts`, `model-actions.ts`, `model-management.ts`), delegation (`model-delegation.ts`), thiết lập Cloudflare Workers AI (`workers-ai-setup.ts`)
- `fleet/` — pool Google OAuth (`google-oauth.ts`, `google-onboarding.ts`, `google-accounts.ts`, `google-native-client.ts`, `google-pool-policy.ts`, `google-access-errors.ts`) và Codex CLI local OAuth (`codex-auth.ts`)
- `engine/` — máy chủ HTTP proxy loopback (`server.ts`), thực thi request (`request-executor.ts`), prompt cache (`prompt-cache.ts`), chuẩn hóa lỗi upstream (`upstream-errors.ts`), tiện ích HTTP (`http-helpers.ts`), giải quyết tệp (`file-resolver.ts`), translator (`translators/{openai,openai-responses,anthropic,ollama,images,utils}.ts`), protobuf codec (`protobuf-codec.ts`), định tuyến subagent, circuit breaker, chẩn đoán
- `host/` — hook Desktop (`desktop-hook.ts`), cầu nối IPC (`ipc-bridge.ts`), preload context-usage (`context-usage-preload.ts`), dịch vụ loopback độc lập (`loopback-service.ts`)
- `overlay/` — giao diện cho Electron renderer và trình duyệt độc lập, đóng gói thành một tệp `dist/overlay.js` duy nhất

### 3. `@custgrav/hub` (`packages/hub/`)

Máy chủ ESM tập trung tùy chọn dựa trên `node:sqlite` gốc của Node.js:

- `storage/` — lược đồ SQLite (`db.ts`), lưu request/phiên, đường dẫn dữ liệu (`data-paths.ts`), lưu `.env` (`settings.ts`)
- `providers/` — danh mục provider, cache, giao diện plugin, registry, endpoint OpenCode, tự động dò máy chủ cục bộ
- `context/` — chèn ngữ cảnh, ngữ cảnh workspace, compaction, ước lượng token
- `adapters/` — `openai`, `anthropic`, `google`, `groq`, `nvidia`, `opencode-go`, `zen`, `gateway-messages`, `gateway-responses`
- `support.ts` — **module lá thuần** (chủ đích không import `logger.js` / `config.js` để test và công cụ cài đặt có thể ghi `.env` trước khi singleton `config` khởi tạo)
- `console/` — Web Console dạng module chạy offline (`index.html`, `login.html`, `console.css`, `logo.png`, `js/*.js`)
- `templates/` — `context-full.md` và `context-lite.md`

### 4. `@custgrav/cli` (`packages/cli/`)

Tệp thực thi thống nhất (`bin.mjs`, khai báo thành lệnh `custgrav` trong `package.json` gốc):

- `commands/` — `up`, `menu`, `zero-patch`, `manifest` (helper xác minh manifest không phụ thuộc giúp lazy-load `host.mjs`), `host`, `ide`, `ide-mcp`, `proxy`, `hub`, `models`, `doctor`, `workers-ai`
- `patcher/` — `runtime-patch`, `binary-patch`, `macos-clone`, `update-preflight`
- `mcp/` — stdio MCP server `telemetry` và `delegation`
- `build/` — `sync-kernel-dist`, `sync-hub-kernel`, `bundle-overlay`, `integration-smoke`

## Chuỗi build tự chứa

Do `app.asar` trên desktop và gói npm đơn tự chứa không thể dựa vào symlink workspace trong `node_modules/@custgrav/kernel`:

1. `npm run kernel:build` biên dịch `@custgrav/kernel` ra ESM và CJS.
2. `tsc` biên dịch `@custgrav/runtime` vào `packages/runtime/dist/`.
3. `packages/cli/build/sync-kernel-dist.mjs` sao chép `packages/kernel/dist/cjs/**/*.js` vào `packages/runtime/dist/kernel/` (chỉ dùng LF) và viết lại mọi lệnh `require("@custgrav/kernel[/sub]")` thành đường dẫn tương đối.
4. `packages/cli/build/bundle-overlay.mjs` đóng gói `overlay/` thành một tệp `packages/runtime/dist/overlay.js` an toàn trong sandbox, **ném lỗi nếu phát hiện thư mục `dist/overlay/` dư thừa** (CI cũng độc lập kiểm tra vắng mặt `packages/runtime/dist/overlay/`), ghi `packages/runtime/dist/build-info.js` tất định (`{ version, commit: "", branch: "" }` mặc định; opt-in qua `CUSTGRAV_RELEASE_COMMIT` / `CUSTGRAV_RELEASE_BRANCH`), và xuất `packages/runtime/dist/manifest.json` tất định chuẩn LF (`{ version: 1, files: [{ path, sha256 }] }`).
5. `npm run hub:build` biên dịch `@custgrav/hub` vào `packages/hub/dist/` và chạy `packages/cli/build/sync-hub-kernel.mjs` để sao chép `packages/kernel/dist/esm/**/*.js` vào `packages/hub/dist/kernel/` (chuẩn LF) và viết lại mọi import tĩnh/động `@custgrav/kernel` thành đường dẫn `.js` tương đối.

## Tài liệu liên quan

- [Giao thức truyền tải & Kernel Codecs](wire-protocols.md)
- [Điểm chèn Host (Injection Seam)](host-injection-seam.md)
- [Mô hình bảo mật](security-model.md)
