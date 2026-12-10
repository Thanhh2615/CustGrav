# Lược đồ cấu hình

[English](../../reference/config-schema.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Trang này mô tả các tệp cấu hình runtime chính của CustGrav (`custom_models.json`, `orchestrator_roles_config.json`), các biến môi trường runtime/trình cài đặt và các khóa `.env` của `@custgrav/hub`.

## 1. Tệp mô hình tùy chỉnh (`~/.gemini/antigravity/custom_models.json`)

Được kiểm tra nghiêm ngặt bởi `packages/runtime/src/vault/schema-validator.ts` khi nạp và lưu. Khi tự động tạo lần đầu, tệp được ghi nguyên tử với quyền thư mục `0700` và quyền tệp `0600`.

### Các trường của mỗi mô hình

| Trường | Kiểu dữ liệu | Bắt buộc | Mô tả |
| --- | --- | --- | --- |
| `name` | `string` | Có | Mã định danh duy nhất nội bộ (`models/...`) dùng cho định tuyến và MCP delegation |
| `displayName` | `string` | Không | Nhãn hiển thị trong bộ chọn mô hình của Google Antigravity |
| `description` | `string` | Không | Ghi chú hoặc mô tả ngắn tùy chọn cho mô hình |
| `provider` | `string` | Có | Mã provider (ví dụ `openai`, `openai-codex`, `anthropic`, `openrouter`, `nvidia`, `groq`, `ollama`, `workers-ai`, `google-cloudcode`) |
| `apiFormat` | `'openai' \| 'openai-responses' \| 'anthropic' \| 'google'` | Không | Bộ chuyển đổi giao thức upstream (mặc định theo preset provider; `ollama` dùng wire `openai`; `google-cloudcode` bắt buộc `google`; `workers-ai` bắt buộc `openai`) |
| `authMode` | `'api-key' \| 'codex-local'` | Không | Phương thức xác thực (`codex-local` tái sử dụng OAuth tại `$CODEX_HOME/auth.json` hoặc `~/.codex/auth.json` cho `openai-codex`, bắt buộc `openai-responses` và URL ghim `https://chatgpt.com/backend-api/codex/responses`) |
| `apiUrl` | `string` | Có | Base URL upstream (HTTP/HTTPS, không nhúng thông tin xác thực trong URL) |
| `rawUrl` | `boolean` | Không | Gửi request trực tiếp tới `apiUrl` mà không tự nối hậu tố đường dẫn chuẩn của provider |
| `gateway` | `boolean` | Không | Đánh dấu mô hình đi qua gateway tập trung / endpoint `@custgrav/hub` |
| `allowUnauthorized` | `boolean` | Không | Cho phép chứng chỉ TLS tự ký trên endpoint tùy chỉnh (**bị cấm** khi `authMode` là `codex-local`) |
| `externalModelName` | `string` | Không | Tên mô hình upstream chính xác gửi sang provider |
| `enabled` | `boolean` | Không | Bật/tắt việc chèn vào bộ chọn mô hình và gọi qua delegation (mặc định `true`) |
| `apiKey` | `string` | Không | API key đã mã hóa do `vault/crypto-store.ts` quản lý (không ghi key văn bản thuần thủ công) |
| `supportsVision` | `boolean` | Không | Ghi đè tường minh khả năng đính kèm ảnh/vision |
| `supportsPdf` | `boolean` | Không | Ghi đè tường minh khả năng đính kèm tài liệu PDF |
| `supportsThinking` | `boolean` | Không | Ghi đè trạng thái hỗ trợ thinking (`false` sẽ ẩn menu Thinking effort và bỏ qua tham số reasoning) |
| `supportedReasoningEfforts` | `('none' \| 'minimal' \| 'low' \| 'medium' \| 'high' \| 'xhigh' \| 'max' \| 'ultra')[]` | Không | Danh sách các mức effort duy nhất (`1..8` phần tử); đồng bộ từ provider hoặc chỉnh tay |
| `defaultReasoningEffort` | `string` | Không | Mức reasoning mặc định của provider (phải nằm trong `supportedReasoningEfforts` nếu có khai báo) |
| `reasoningEffort` | `string` | Không | Mức reasoning đang chọn (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra`) |
| `thinkingBudget` | `number` | Không | Ngân sách thinking token tường minh (`0..1.000.000.000`; với `anthropic`, phải là `0` để tắt hoặc `>= 1024` và `< maxOutputTokens`) |
| `compactionReasoningEffort` | `string` | Không | Mức reasoning riêng khi compaction ngữ cảnh (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`) |
| `compactionThresholdPercent` | `number` | Không | Số nguyên `10..90` ghi đè ngưỡng phần trăm kích hoạt compaction (bắt buộc có `contextWindow` và đủ khoảng dư input) |
| `nativeRoles` | `('orchestrator' \| 'executor')[]` | Không | Danh sách đăng ký hiển thị model trong bộ chọn Orchestrator / Executor bản địa |
| `backgroundGuard` | `{ enabled: boolean; effort?: 'minimal' \| 'low' \| 'medium'; maxApproxTokens?: number }` | Không | Trên các lượt phụ ngắn thuần văn bản (`openai-responses`, không có tool/media), hạ `reasoningEffort` xuống `effort` (mặc định `'low'`) khi **số input token ước lượng** `<= maxApproxTokens` (`64..64000`, mặc định **`4000`**). **Không** giới hạn `max_output_tokens`. |
| `contextWindow` | `number` | Không | Giới hạn context window tối đa tùy chọn (`1..1.000.000.000`) phục vụ hiển thị & compaction |
| `maxOutputTokens` | `number` | Không | Trần token đầu ra tùy chọn (`1..1.000.000.000`; phải `< contextWindow` khi cùng thiết lập) |
| `timeout` | `number` | Không | Thời gian chờ tối đa mỗi request upstream tính bằng ms (`1..3.600.000`) |
| `idleTimeout` | `number` | Không | Thời gian chờ rảnh (idle) khi streaming tính bằng ms (`1..3.600.000`) |
| `retryBudgetMs` | `number` | Không | Tổng ngân sách thời gian retry tính bằng ms (`1..3.600.000`) |
| `maxRetries` | `number` | Không | Số lần thử lại tối đa cho lỗi upstream có thể retry (`0..5`) |
| `fallbackModels` | `string[]` | Không | Danh sách có thứ tự tối đa `20` tên mô hình dự phòng đã lưu khi upstream lỗi |
| `circuitBreaker` | `{ enabled?: boolean; failureThreshold?: number; cooldownMs?: number }` | Không | Cấu hình circuit breaker riêng từng mô hình (`failureThreshold` và `cooldownMs` là số nguyên `1..3.600.000`) |
| `customHeaders` | `Record<string, string>` | Không | Các HTTP header bổ sung gửi tới upstream (tự ẩn/mã hóa khi lưu; chặn header hop-by-hop dành riêng và cấm ghi đè `Authorization` với `google-cloudcode` / `codex-local`) |
| `anthropicBetas` | `string[]` | Không | Mảng tùy chọn các token beta header hợp lệ gửi qua `anthropic-beta` |
| `anthropicCacheTtl` | `'5m' \| '1h'` | Không | Tham số TTL prompt cache cho endpoint Anthropic Messages |
| `extraBody` | `Record<string, unknown>` | Không | Các trường JSON cấp cao bổ sung trộn vào request upstream (không được ghi đè các khóa dành riêng như `model`, `messages`, `contents`, `system`, `systemInstruction`, `tools`, `stream`, hoặc `input`/`instructions` trên `openai-responses`; từ chối đệ quy `__proto__`, `constructor`, `prototype`) |
| `systemPrompt` | `string` | Không | Văn bản system prompt bổ sung tùy chọn (tối đa `20.000` ký tự) |
| `pricing` | `{ input?: number; output?: number; cacheRead?: number; cacheWrite?: number; currency?: string }` | Không | Metadata đơn giá token tùy chọn (số hữu hạn `0..1.000.000`; `currency` dài `3..10` chữ cái) |
| `googleProject` | `string` | Không | Mã Google Cloud project tùy chọn cho mô hình `google-cloudcode` |
| `googleAccounts` | `GoogleAccount[]` | Không | Tối đa `50` mục tài khoản Google OAuth (`id` duy nhất, tùy chọn `label`, `email`, `refreshToken`/`accessToken`/`clientSecret` mã hóa, `clientId`, `project`, `authMode`: `'custom' \| 'antigravity'`, `cloudCodeEndpoint` chính thức, `expiresAt`, `enabled`) |
| `googlePool` | `{ nativeFailoverEnabled?: boolean; preferredAccountId?: string; strategy?: 'round-robin' \| 'least-loaded' \| 'quota' \| 'adaptive'; maxConcurrency?: number; cooldownMs?: number; stickyLimit?: number }` | Không | Chính sách failover cho pool (`maxConcurrency`: `1..100`, `stickyLimit`: `1..50`, `cooldownMs`: `1..3.600.000`; `preferredAccountId` phải khớp một mục trong `googleAccounts`) |

> **Mẹo:** Hãy nhập khóa trong giao diện Settings hoặc truyền `custgrav models add ... --api-key-env <ENV_VAR>` (CLI từ chối cờ `--api-key` thô; hệ thống đọc biến môi trường tại thời điểm thêm và lưu `apiKey` đã mã hóa qua `vault/crypto-store.ts`).

## 1b. Tệp vai trò Orchestrator (`~/.gemini/antigravity/orchestrator_roles_config.json`)

| Trường | Kiểu dữ liệu | Mặc định | Mô tả |
| --- | --- | --- | --- |
| `schemaVersion` | `1` | `1` | Phiên bản lược đồ cấu hình |
| `fallbackSynthesis` | `'auto' \| 'never'` | `'auto'` | Tự tổng hợp cờ vai trò Cloud Code / AICode khi upstream không trả về |
| `mode` | `'merge' \| 'replace'` | `'merge'` | Trộn thêm với danh sách seed gốc (`merge`) hoặc thay thế toàn bộ (`replace`) |
| `customPlacement` | `'append' \| 'prepend'` | `'append'` | Đặt mô hình tùy chỉnh ở sau (`append`) hoặc trước (`prepend`) các seed gốc |
| `filterByUpstreamCatalog` | `boolean` | `true` | Lọc bỏ seed tĩnh không tồn tại trong catalog upstream thực tế |
| `roleIdMode` | `'exact' \| 'group' \| 'both'` | `'exact'` | Phát mã định danh placeholder chính xác, mã nhóm năng lực hoặc cả hai |
| `nativeSeeds` | `{ orchestrators?: string[]; executors?: string[] }` | mặc định sẵn | Ghi đè danh sách seed Orchestrator/Executor gốc theo từng vai trò |
| `pinned` | `{ orchestrators?: string[]; executors?: string[] }` | bỏ trống | Các mã mô hình luôn được ghim lên trước phần mô hình tùy chỉnh |
| `exclude` | `{ orchestrators?: string[]; executors?: string[] }` | bỏ trống | Các mã mô hình bị loại bỏ khỏi danh sách vai trò tổng hợp |
| `swarmDefaultWorkerModel` | `string` | bỏ trống (TẮT) | **Opt-in (mặc định TẮT).** Tên mô hình tùy chỉnh đã lưu dùng để điền `args.model` bị bỏ trống/rỗng trên lệnh `swarm{action:"add"}` (tối đa `128` ký tự; chuỗi rỗng sẽ xóa; từ chối ký tự điều khiển và khóa prototype; fail-closed khi thiếu/tắt/hết pool; không bao giờ ghi đè `args.model` tường minh) |
| `includeCustomInSwarmSuggestedModels` | `boolean` | bỏ trống / `false` (TẮT) | **Opt-in (mặc định TẮT).** Khi `true`, trộn thêm các `catalogId` tùy chỉnh đang bật (đã khử trùng) vào cờ `native-swarm-suggested-models` *đã tồn tại* trong phản hồi Cloud Code (`listExperiments`) và AICode Mendel (`:fetchConfig`) (không tự tổng hợp cờ khi upstream không có, không phải allowlist worker toàn host, và giữ nguyên `args.model` tường minh trên `/swarm`). Ba chế độ: `off` (cả hai bỏ trống/`false` hoặc `[]`), `all` (`true` và bỏ trống `swarmSuggestedModels`), hoặc `selected` (`true` kèm `swarmSuggestedModels` không rỗng) |
| `swarmSuggestedModels` | `string[]` | bỏ trống | **Opt-in (chế độ selected).** Danh sách tên `model.name` chính xác của các mô hình tùy chỉnh đang bật được phép trộn khi `includeCustomInSwarmSuggestedModels` là `true` (tối đa `64` mục duy nhất, tối đa `128` ký tự/mục; từ chối trùng lặp, ký tự điều khiển và khóa prototype; đặt `[]` hoặc `includeCustomInSwarmSuggestedModels: false` sẽ xóa cả hai trường gợi ý Swarm) |

## 2. Biến môi trường Runtime & CLI

| Biến | Chủ sở hữu | Mô tả |
| --- | --- | --- |
| `CUSTGRAV_STATE_DIR` | CustGrav CLI / installer | Ghi đè thư mục trạng thái cục bộ (`custgrav`) dùng lưu bản sao lưu `app.asar` và tệp trạng thái proxy độc lập |
| `CUSTGRAV_PROXY_TOKEN` | CustGrav proxy / telemetry MCP | Bearer token tùy chọn bảo vệ `/metrics` của proxy (cũng được `custgrav mcp telemetry` đọc) |
| `CUSTGRAV_CREDENTIAL_MODE` | CustGrav vault (`crypto-store.ts`) | Chọn backend mã hóa khóa: `auto` (mặc định), `portable` (tệp khóa AES-256-GCM cục bộ) hoặc `safe-storage` (Electron `safeStorage`) |
| `CUSTGRAV_ALLOWED_FILE_DIRS` | CustGrav runtime (`file-resolver.ts`) | Danh sách thư mục bổ sung (phân tách theo `path.delimiter`) được phép đọc đính kèm `file://` (đồng thời dùng cùng `storage.json` do host Antigravity lưu khi xác minh workspace trong request, ngoài `os.tmpdir()`, `~/.gemini/antigravity/{brain,artifacts,attachments,scratch}` và `cwd` khác root/home) |
| `CUSTGRAV_TRUST_REQUEST_WORKSPACES` | CustGrav runtime (`file-resolver.ts`) | **Opt-in (mặc định TẮT).** Đặt `1` để tin cậy các thư mục workspace trong `systemInstruction` (`<user_information>`) mà không giao (intersect) với `storage.json` do host Antigravity lưu + `CUSTGRAV_ALLOWED_FILE_DIRS` (vẫn chặn `contents` của người dùng, symlink và thư mục hệ thống/nhạy cảm) |
| `CUSTGRAV_RELEASE_COMMIT` / `CUSTGRAV_RELEASE_BRANCH` | CustGrav build (`bundle-overlay.mjs`) | Metadata release opt-in nhúng vào `packages/runtime/dist/build-info.js` (mặc định chuỗi rỗng để build tất định) |
| `CODEX_HOME` | Codex CLI / `codex-local` | Thư mục chứa `auth.json` cho tự nhận diện OAuth `openai-codex` (mặc định `~/.codex`; bị chặn khỏi đính kèm `file://`) |
| `CF_WORKERS_AI_TOKEN` | `custgrav workers-ai` | Token Cloudflare Workers AI có sẵn cho chế độ `existing` / `verify-only` (thay thế `--token-file`) |
| `CF_BOOTSTRAP_TOKEN` | `custgrav workers-ai` | Token bootstrap Cloudflare cho chế độ `create` (thay thế `--bootstrap-file`) |
| `CLOUD_CODE_URL` | Trình khởi chạy IDE / Zero-Patch | Định tuyến yêu cầu Cloud Code của hub IDE qua loopback proxy CustGrav |
| `GOOGLE_GEMINI_BASE_URL` | Trình khởi chạy Zero-Patch | Định tuyến yêu cầu Google Gemini API qua loopback proxy CustGrav trong chế độ Zero-Patch |
| `GEMINI_API_KEY` | Trình khởi chạy Zero-Patch | Khóa Gemini API truyền khi khởi chạy Zero-Patch (mặc định `custgrav-zero-patch-local` khi chưa đặt) |
| `AICODE_ENDPOINT_URL` | Trình khởi chạy Desktop / IDE / Zero-Patch | Định tuyến `:fetchConfig` của AICode Mendel qua proxy CustGrav để tổng hợp vai trò |
| `WINDOW_ORIGIN` | Electron IPC (`ipc-bridge.ts`) | Origin renderer được ghim tùy chọn mà `isAllowedIpcSender()` áp dụng khi thiết lập |
| `AGY_MODEL_STUDIO_DATA_DIR` | Fallback cũ (`models.mjs`) | Biến dự phòng thư mục dữ liệu cũ mà `custgrav models` kiểm tra khi bỏ qua `--data-dir` (nên dùng `--data-dir`) |
| `ANTIGRAVITY_SERVER_CSRF_TOKEN` | Giao thức host (giữ nguyên) | Token CSRF trao đổi với Language Server của Google Antigravity |
| `ANTIGRAVITY_SELF_PID` | Giao thức host (giữ nguyên) | PID tiến trình host truyền khi khởi chạy |
| `ANTIGRAVITY_VSCODE_HOST` | Giao thức host (giữ nguyên) | Cờ nhận diện môi trường host VS Code / IDE |
| `ANTIGRAVITY_INTERNAL_ONLY` | Giao thức host (giữ nguyên) | Cờ môi trường nội bộ của host |
| `ANTIGRAVITY_AUTH_SUCCESS_APP` | Giao thức host (giữ nguyên) | Token đích trả về OAuth cho host desktop |

> **Lưu ý:** Để chỉ định thư mục cài đặt Antigravity không mặc định cho `custgrav host` hoặc `custgrav host update`, luôn truyền cờ **`--resources <path>`** (`ANTIGRAVITY_INSTALL_ROOT` chỉ được `host.mjs` ghi nội bộ sang tiến trình con PowerShell trên Windows, không được đọc làm đầu vào CLI).

## 3. Các khóa môi trường của `@custgrav/hub` (`packages/hub/src/config.ts`)

| Khóa | Mục đích |
| --- | --- |
| `API_PORT` | Cổng HTTP cho Hub API và Web Console (mặc định `51001`) |
| `PROXY_PORT` | Cổng lắng nghe proxy của Hub (mặc định `51000`) |
| `AG_GATEWAY_HOST` | Địa chỉ host bind (mặc định `127.0.0.1`) |
| `AG_GATEWAY_REMOTE` | Đặt `true` để cho phép bind ngoài loopback (**HTTP thuần** — bắt buộc đặt sau reverse proxy TLS / đường hầm mã hóa) |
| `AG_GATEWAY_TOKEN` | Bearer token cho lời gọi proxy/quản trị (**bắt buộc tối thiểu 16 ký tự** khi reload `.env`) |
| `AG_GATEWAY_ADMIN_TOKEN` | Token quản trị riêng tùy chọn cho lệnh tắt hub (`x-ag-admin-token` / `Authorization`) |
| `AG_GATEWAY_DATA_DIR` | Ghi đè thư mục dữ liệu cô lập của Hub (SQLite DB, `.env`, `models.json`, log) |
| `AG_GATEWAY_WEBHOOK_ALLOWLIST` | Danh sách hostname cho phép (phân tách bằng dấu phẩy) cho webhook failover đầu ra |
| `DASHBOARD_USER` | Tên đăng nhập Web Console (cập nhật từ phiên cookie qua `POST /api/config` hoặc `POST /api/auth/configure` bắt buộc `currentPassword`) |
| `DASHBOARD_PASSWORD` | Mật khẩu đăng nhập Web Console (**bắt buộc tối thiểu 16 ký tự**; cập nhật từ phiên cookie qua `POST /api/config` hoặc `POST /api/auth/configure` bắt buộc `currentPassword`) |
| `LOG_LEVEL` | Mức độ ghi log (`debug`, `info`, `warn`, `error`; mặc định `info`) |
| `LOG_MAX_SIZE_MB` | Dung lượng tối đa (MB) mỗi tệp log xoay vòng |
| `LOG_MAX_FILES` | Số lượng tệp log giữ lại tối đa |
| `LOG_MAX_AGE_DAYS` | Số ngày lưu giữ tối đa đối với tệp log xoay vòng |
| `PROVIDER` | Mã provider upstream mặc định |
| `PROVIDER_PRIORITY` | Thứ tự failover các provider (phân tách bằng dấu phẩy; mặc định `openrouter,nvidia`) |
| `DISABLE_GLOBAL_FALLBACK` | Đặt `true` để tắt định tuyến fallback toàn cục giữa các provider |
| `OPENROUTER_API_KEY` | API key cho OpenRouter |
| `OPENROUTER_BASE_URL` | Ghi đè base URL của OpenRouter (hàm dùng chung `writeSettings()` kiểm tra scheme và xóa key/alias đã lưu khi đổi origin ở cả CLI `custgrav hub config set` lẫn Console `POST /api/config`, trừ khi cung cấp key mới) |
| `NVIDIA_API_KEY` | API key cho NVIDIA NIM |
| `NVIDIA_BASE_URL` | Ghi đè base URL của NVIDIA NIM (hàm dùng chung `writeSettings()` kiểm tra scheme và xóa key/alias đã lưu khi đổi origin ở cả CLI `custgrav hub config set` lẫn Console `POST /api/config`, trừ khi cung cấp key mới) |
| `REQUEST_TIMEOUT_MS` | Thời gian chờ tối đa mỗi request upstream tính bằng ms (mặc định `300000`, `1000..3.600.000`) |
| `PROXY_RETRIES` | Số lần thử lại cho lỗi upstream có thể retry (mặc định `2`, `0..50`) |
| `PROXY_BACKOFF_MS` | Thời gian chờ cơ sở giữa các lần thử lại tính bằng ms (mặc định `1000`, `0..300.000`) |
| `RATE_LIMIT_GLOBAL` | Số request tối đa toàn cục trong một cửa sổ (`0` = tắt, tối đa `1.000.000`) |
| `RATE_LIMIT_PROVIDER` | Số request tối đa mỗi provider trong một cửa sổ (`0` = tắt, tối đa `1.000.000`) |
| `RATE_LIMIT_WINDOW_MS` | Độ dài cửa sổ giới hạn tốc độ tính bằng ms (mặc định `60000`, `1000..86.400.000`) |
| `CONTEXT_STRIP_MODE` | Chế độ cắt gọn ngữ cảnh (`passthrough`, `strip` hoặc `lite`; mặc định `passthrough`) |
| `COMPACTION_ENABLED` | Bật/tắt compaction hội thoại phía máy chủ Hub |
| `COMPACTION_THRESHOLD` | Ngưỡng tỉ lệ kích hoạt compaction trên Hub (mặc định `0.8`) |
| `COMPACTION_MODEL` | Mã mô hình tùy chọn dùng để tóm tắt các lượt bị nén |
| `COMPACTION_TAIL_TURNS` | Số lượt gần nhất giữ nguyên sau khi nén (mặc định `2`) |
| `COMPACTION_REASONING_EFFORT` | Ghi đè mức reasoning effort tùy chọn khi Hub chạy compaction |
| `ANTIGRAVITY_CONTEXT` | Cờ tùy chọn bật/điều chỉnh chế độ chèn ngữ cảnh của Hub |
| `AGENT_CONTEXT_PATH` | Đường dẫn tùy chọn tới mẫu ngữ cảnh đầy đủ (mặc định `packages/hub/templates/context-full.md`) |
| `AGENT_CONTEXT_LITE_PATH` | Đường dẫn tùy chọn tới mẫu ngữ cảnh rút gọn (mặc định `packages/hub/templates/context-lite.md`) |
| `WORKSPACE_CONTEXT_ENVELOPE` | Tùy chọn chế độ khung bọc (envelope) cho khối ngữ cảnh workspace được chèn |
| `FAILOVER_WEBHOOK_URL` | URL webhook báo failover tùy chọn (kiểm tra & ghim chống SSRF tới IP công khai) |

## 4. Lược đồ Build Manifest (`packages/runtime/dist/manifest.json`)

```json
{
  "version": 1,
  "files": [
    {
      "path": "host/desktop-hook.js",
      "sha256": "<chuỗi hex chữ thường 64 ký tự>"
    }
  ]
}
```

Được sinh tất định theo thứ tự từ điển tăng dần, dùng xuống dòng chuẩn LF (`\n`) bởi `packages/cli/build/bundle-overlay.mjs` (đi kèm `packages/runtime/dist/build-info.js` tất định với `commit` và `branch` để trống trừ khi đặt `CUSTGRAV_RELEASE_COMMIT` / `CUSTGRAV_RELEASE_BRANCH`).

## Tài liệu liên quan

- [Nhà cung cấp & Danh mục mô hình](../guides/providers-and-models.md)
- [Hub tập trung & từ xa](../start/remote-hub.md)
- [Tham chiếu CLI](cli.md)
