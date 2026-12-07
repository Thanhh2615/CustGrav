# Nhà cung cấp & Danh mục mô hình

[English](../../guides/providers-and-models.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav quản lý danh sách mô hình tùy chỉnh tại `~/.gemini/antigravity/custom_models.json` (dùng chung giữa overlay Desktop, giao diện trình duyệt IDE độc lập và CLI `custgrav models`), đồng thời định tuyến các pool đa nhà cung cấp trong `@custgrav/hub`.

## Các định dạng giao thức hỗ trợ (`apiFormat`)

| Định dạng | Translator Runtime (`packages/runtime/src/engine/translators/`) | Upstream phổ biến |
| --- | --- | --- |
| `openai` | `openai.ts` | OpenAI Chat Completions, OpenRouter, NVIDIA NIM, Groq, DeepSeek, Cloudflare Workers AI, vLLM, LM Studio |
| `openai-responses` | `openai-responses.ts` | OpenAI Responses API (`/v1/responses`), endpoint reasoning GPT-5 / dòng o |
| `anthropic` | `anthropic.ts` | Anthropic Messages API (`/v1/messages`), gateway tương thích Claude |
| `ollama` | `ollama.ts` | Máy chủ Ollama cục bộ hoặc LAN (`/api/chat`) |
| `google` | Forwarder Google gốc (`google-forwarder.ts`) | Google Cloud Code / Gemini API và pool tài khoản Google OAuth |

Ngoài ra, các adapter tích hợp trong `@custgrav/hub` (`packages/hub/src/adapters/`) hỗ trợ `openai`, `anthropic`, `google`, `groq`, `nvidia`, `opencode-go`, `zen`, `gateway-messages` và `gateway-responses`, kèm tự động phát hiện máy chủ cục bộ (`providers/local-discovery.ts`).

## Thêm mô hình bằng CLI

Xem danh sách mô hình đã cấu hình dạng văn bản hoặc JSON:

```bash
node packages/cli/bin.mjs models
node packages/cli/bin.mjs models --json
```

Thêm mô hình tương thích OpenAI lấy API key từ biến môi trường:

```bash
node packages/cli/bin.mjs models --add \
  --name "claude-via-openrouter" \
  --display-name "Claude Sonnet (OpenRouter)" \
  --provider openrouter \
  --api-format openai \
  --api-url "https://openrouter.ai/api/v1" \
  --model "anthropic/claude-sonnet-4" \
  --api-key-env OPENROUTER_API_KEY
```

Thêm mô hình Anthropic Messages với mức reasoning cụ thể:

```bash
node packages/cli/bin.mjs models --add \
  --name "claude-direct" \
  --provider anthropic \
  --api-format anthropic \
  --api-url "https://api.anthropic.com" \
  --model "claude-sonnet-4-20250514" \
  --reasoning-effort high \
  --api-key-env ANTHROPIC_API_KEY
```

Dùng `--no-round-trip` để lưu mà không probe upstream, hoặc `--stream` để kiểm tra luồng streaming khi probe.

## Lưu API key an toàn

Bạn có hai lựa chọn:

1. **Biến môi trường (`apiKeyEnv`):** Giữ bí mật hoàn toàn bên ngoài `custom_models.json` (ví dụ `OPENAI_API_KEY`). Phù hợp cho CI hoặc máy quản lý bằng dotfiles.
2. **Kho mã hóa cục bộ (`packages/runtime/src/vault/crypto-store.ts`):** Khóa nhập qua overlay Desktop hoặc cờ `--api-key` được mã hóa cục bộ thay vì lưu dạng văn bản thuần. Các thao tác ghi đồng thời được bảo vệ bởi `vault/file-lock.ts` và kiểm tra lược đồ bởi `vault/schema-validator.ts`.

## Preset tích hợp & OpenCode

Các preset trong `packages/runtime/src/catalog/providers.ts` thiết lập sẵn URL cơ sở, định dạng và header phù hợp (bao gồm `User-Agent: custgrav/2.0.0` cho các endpoint OpenCode yêu cầu).

## Probe & Circuit Breaker

- Chức năng **Probe** trong trình quản lý mô hình dùng `engine/generation-probe.ts` để xác minh xác thực, ánh xạ tên mô hình và khả năng trả token cơ bản.
- Lỗi upstream liên tiếp sẽ kích hoạt `engine/circuit-breaker.ts` và ánh xạ lỗi chuẩn hóa (`engine/upstream-errors.ts`) giúp tránh treo bộ chọn mô hình hoặc request đang chạy.

## Tài liệu liên quan

- [Reasoning Effort & Prompt Caching](reasoning-and-cache.md)
- [Đội tài khoản Google (Fleet)](google-fleet.md)
- [Cloudflare Workers AI](workers-ai.md)
- [Lược đồ cấu hình](../reference/config-schema.md)
