# Lược đồ cấu hình

[English](../../reference/config-schema.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Trang này mô tả tệp cấu hình runtime chính của CustGrav (`custom_models.json`), các biến môi trường runtime/trình cài đặt và các khóa `.env` của `@custgrav/hub`.

## 1. Tệp mô hình tùy chỉnh (`~/.gemini/antigravity/custom_models.json`)

Được kiểm tra nghiêm ngặt bởi `packages/runtime/src/vault/schema-validator.ts` khi nạp và lưu.

### Các trường của mỗi mô hình

| Trường | Kiểu dữ liệu | Bắt buộc | Mô tả |
| --- | --- | --- | --- |
| `name` | `string` | Có | Mã định danh duy nhất nội bộ dùng cho định tuyến và MCP delegation |
| `displayName` | `string` | Không | Nhãn hiển thị trong bộ chọn mô hình của Google Antigravity |
| `provider` | `string` | Không | Mã provider (ví dụ `openai`, `anthropic`, `openrouter`, `nvidia`, `groq`, `ollama`, `workers-ai`, `google`) |
| `apiFormat` | `'openai' \| 'openai-responses' \| 'anthropic' \| 'ollama' \| 'google'` | Có | Bộ chuyển đổi giao thức upstream |
| `apiUrl` | `string` | Có điều kiện | Base URL upstream (HTTP/HTTPS); tùy chọn với preset sẵn hoặc route Google gốc |
| `model` | `string` | Có | Tên mô hình upstream chính xác gửi trong request |
| `enabled` | `boolean` | Không | Bật/tắt việc chèn vào bộ chọn mô hình và gọi qua delegation (mặc định `true`) |
| `apiKey` | `string` | Không | Tham chiếu API key đã mã hóa do `vault/crypto-store.ts` quản lý |
| `apiKeyEnv` | `string` | Không | Tên biến môi trường chứa API key khi chạy |
| `reasoningEffort` | `string` | Không | Kiểm tra theo `VALID_REASONING_EFFORTS` từ `@custgrav/kernel/reasoning` (`minimal`, `low`, `medium`, `high`, `xhigh`, `max`) |
| `contextWindow` | `number` | Không | Giới hạn context window tối đa tùy chọn phục vụ hiển thị & compaction |
| `maxOutputTokens` | `number` | Không | Trần token đầu ra tùy chọn |
| `headers` | `Record<string, string>` | Không | Các HTTP header bổ sung gửi tới upstream |
| `stream` | `boolean` | Không | Chế độ streaming mặc định |

> **Mẹo:** Ưu tiên `apiKeyEnv` khi đồng bộ cấu hình giữa nhiều máy, hoặc nhập key qua `custgrav models --add` / overlay để `vault/crypto-store.ts` mã hóa cục bộ.

## 2. Biến môi trường Runtime & CLI

| Biến | Chủ sở hữu | Mô tả |
| --- | --- | --- |
| `CUSTGRAV_STATE_DIR` | CustGrav CLI / installer | Ghi đè thư mục trạng thái cục bộ (`custgrav`) dùng lưu bản sao lưu `app.asar` và tệp trạng thái proxy độc lập |
| `ANTIGRAVITY_IDE_RESOURCES` | Giao thức host (giữ nguyên) | Đường dẫn tường minh tới thư mục `resources/` của Google Antigravity |
| `ANTIGRAVITY_INSTALL_ROOT` | Giao thức host (giữ nguyên) | Đường dẫn gốc của bản cài đặt Google Antigravity |
| `ANTIGRAVITY_SERVER_CSRF_TOKEN` | Giao thức host (giữ nguyên) | Token CSRF trao đổi với Language Server của Google Antigravity |
| `ANTIGRAVITY_SELF_PID` | Giao thức host (giữ nguyên) | PID tiến trình host truyền khi khởi chạy |
| `ANTIGRAVITY_VSCODE_HOST` | Giao thức host (giữ nguyên) | Cờ nhận diện môi trường host VS Code / IDE |
| `ANTIGRAVITY_INTERNAL_ONLY` | Giao thức host (giữ nguyên) | Cờ môi trường nội bộ của host |
| `ANTIGRAVITY_AUTH_SUCCESS_APP` | Giao thức host (giữ nguyên) | Token đích trả về OAuth cho host desktop |

## 3. Các khóa môi trường của `@custgrav/hub` (`packages/hub/src/config.ts`)

| Khóa | Mục đích |
| --- | --- |
| `API_PORT` | Cổng HTTP cho Hub API và Web Console |
| `PROXY_PORT` | Cổng lắng nghe proxy của Hub |
| `LOG_LEVEL` | Mức độ ghi log (`debug`, `info`, `warn`, `error`) |
| `DASHBOARD_USER` | Tên đăng nhập Web Console |
| `DASHBOARD_PASSWORD` | Mật khẩu đăng nhập Web Console |
| `PROVIDER` | Mã provider upstream mặc định |
| `PROVIDER_PRIORITY` | Thứ tự failover các provider (phân tách bằng dấu phẩy) |
| `OPENROUTER_API_KEY` | API key cho OpenRouter |
| `OPENROUTER_BASE_URL` | Ghi đè base URL của OpenRouter |
| `NVIDIA_API_KEY` | API key cho NVIDIA NIM |
| `NVIDIA_BASE_URL` | Ghi đè base URL của NVIDIA NIM |
| `REQUEST_TIMEOUT_MS` | Thời gian chờ tối đa mỗi request upstream (ms) |
| `PROXY_RETRIES` | Số lần thử lại cho lỗi upstream có thể retry |
| `PROXY_BACKOFF_MS` | Thời gian chờ cơ sở giữa các lần thử lại (ms) |
| `RATE_LIMIT_GLOBAL` | Số request tối đa toàn cục trong một cửa sổ |
| `RATE_LIMIT_PROVIDER` | Số request tối đa mỗi provider trong một cửa sổ |
| `RATE_LIMIT_WINDOW_MS` | Độ dài cửa sổ giới hạn tốc độ (ms) |
| `CONTEXT_STRIP_MODE` | Chế độ cắt gọn/nén ngữ cảnh tùy chọn |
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

Được sinh tất định theo thứ tự từ điển tăng dần, dùng xuống dòng chuẩn LF (`\n`) bởi `packages/cli/build/bundle-overlay.mjs`.

## Tài liệu liên quan

- [Nhà cung cấp & Danh mục mô hình](../guides/providers-and-models.md)
- [Hub tập trung & từ xa](../start/remote-hub.md)
- [Tham chiếu CLI](cli.md)
