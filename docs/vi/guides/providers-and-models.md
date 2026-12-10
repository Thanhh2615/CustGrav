# Nhà cung cấp & Danh mục mô hình

[English](../../guides/providers-and-models.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav quản lý danh sách mô hình tùy chỉnh tại `~/.gemini/antigravity/custom_models.json` (dùng chung giữa overlay Desktop, giao diện trình duyệt IDE độc lập và CLI `custgrav models`), đồng thời định tuyến các pool đa nhà cung cấp trong `@custgrav/hub`.

## Các định dạng giao thức hỗ trợ (`apiFormat`)

| Định dạng | Translator Runtime (`packages/runtime/src/engine/translators/`) | Upstream phổ biến |
| --- | --- | --- |
| `openai` | `openai.ts` | OpenAI Chat Completions, OpenRouter, NVIDIA NIM, Groq, DeepSeek, Cloudflare Workers AI, Ollama (`/v1`, `provider: "ollama"`), vLLM, LM Studio |
| `openai-responses` | `openai-responses.ts` | OpenAI Responses API (`/v1/responses`), endpoint reasoning GPT-5 / dòng o, `openai-codex` |
| `anthropic` | `anthropic.ts` | Anthropic Messages API (`/v1/messages`), gateway tương thích Claude |
| `google` | Forwarder Google gốc (`google-forwarder.ts`) | Google Cloud Code / Gemini API và pool tài khoản Google OAuth |

Lưu ý: `custom_models.json` kiểm tra `apiFormat` thuộc `'openai' | 'openai-responses' | 'anthropic' | 'google'` (`provider: "ollama"` mặc định dùng định tuyến wire OpenAI; `@custgrav/runtime` cũng có `translators/ollama.ts` và `@custgrav/hub` hỗ trợ `openai`, `anthropic`, `google`, `groq`, `nvidia`, `opencode-go`, `zen`, `gateway-messages`, `gateway-responses` cùng tự phát hiện cục bộ qua `providers/local-discovery.ts`).

## Thêm mô hình bằng CLI

Xem danh sách mô hình đã cấu hình dạng văn bản hoặc JSON:

```bash
custgrav models list
custgrav models list --json
```

Thêm mô hình tương thích OpenAI đọc API key từ biến môi trường:

```bash
custgrav models add \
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
custgrav models add \
  --name "claude-direct" \
  --provider anthropic \
  --api-format anthropic \
  --api-url "https://api.anthropic.com" \
  --model "claude-sonnet-4-20250514" \
  --reasoning-effort high \
  --api-key-env ANTHROPIC_API_KEY
```

Thêm `--native-roles <orchestrator|executor|orchestrator,executor|none>` để đăng ký vào bộ chọn vai trò bản địa, hoặc chạy `custgrav models detect-local --add` / `custgrav models test-tools --name models/my-model --stream --no-round-trip` (bắt buộc `--name` hoặc `--provider` + `--model`) để dò máy chủ cục bộ và kiểm thử tool calling.

## Codex CLI Local OAuth (`openai-codex` / `codex-local`)

Khi chọn nhà cung cấp **`openai-codex`** (`apiFormat: "openai-responses"`, `authMode: "codex-local"`), CustGrav tự động đọc phiên đăng nhập OAuth cục bộ sẵn có của Codex CLI tại `$CODEX_HOME/auth.json` (khi có đặt `CODEX_HOME`) hoặc `~/.codex/auth.json` mà không sao chép khóa thủ công. Các bất biến bảo mật được `schema-validator.ts` và `fleet/codex-auth.ts` bắt buộc:

- `apiUrl` được **ghim cứng** tới `https://chatgpt.com/backend-api/codex/responses`.
- Cấm bật `allowUnauthorized: true`.
- `customHeaders` không được phép ghi đè `Authorization` hoặc `ChatGPT-Account-ID`.
- Trên **Windows**, chỉ thực thi tệp nhị phân gốc `codex.exe`; mọi shim `.cmd` / `.bat` (như bản `@openai/codex` bọc bởi npm) đều bị từ chối.

## Đồng bộ metadata 1 chạm (`Sync`)

Metadata từ endpoint `/v1/models` hoặc OpenRouter thường xuyên thay đổi. Bấm **Sync** ngay trên dòng mô hình (hoặc **Sync from provider** trong hộp thoại Edit) để làm mới `supportsThinking`, `supportedReasoningEfforts`, `defaultReasoningEffort`, hỗ trợ ảnh và trần token còn trống, đồng thời tự động dọn bỏ mức effort cũ không còn tương thích.

## Vai trò Orchestrator & Executor bản địa

Mô hình tùy chỉnh chỉ xuất hiện trong bộ chọn **Orchestrator**, **Executor** hoặc danh sách gợi ý **Swarm** của Antigravity khi bạn đăng ký tường minh (`nativeRoles`, `swarmSuggestedModels`, hoặc `includeCustomInSwarmSuggestedModels`):

- **Nút gạt 1 chạm & Nhãn trên UI:** Bấm trực tiếp nút **Orchestrator**, **Executor**, hoặc nút **Swarm** ngay trên dòng mô hình trong **Settings → Models & Usage** (dòng được chọn vào gợi ý Swarm sẽ hiển thị nhãn **Swarm**; hộp thoại Add/Edit Model cũng có dropdown **Role pickers** cho Orchestrator/Executor).
- **Menu chọn số & CLI:** Gõ `custgrav` rồi chọn mục `4` (*Gán vai trò Orchestrator / Executor*) để bấm chọn theo danh sách số thay vì nhớ ID nội bộ `models/<slug>`, hoặc cấu hình cả vai trò lẫn Swarm trực tiếp qua CLI:

```bash
custgrav models roles show
custgrav models roles model models/my-model orchestrator,executor
custgrav models roles set --mode merge --placement append --role-id-mode exact
custgrav models roles set --swarm-models models/my-model --swarm-default-worker my-model
custgrav models roles reset
```

- **Hộp thoại Roles & Swarm & Phạm vi (`orchestrator_roles_config.json`):** Tùy biến tổng hợp vai trò theo catalog thực tế và cấu hình Swarm qua nút **Roles & Swarm** gồm 4 tab (**Models**, **Swarm**, **Advanced**, **Preview**) hoặc tệp `~/.gemini/antigravity/orchestrator_roles_config.json`. Gợi ý Swarm tùy chỉnh hỗ trợ 3 chế độ (`off`, `selected` theo `model.name` chính xác trong `swarmSuggestedModels`, hoặc `all`) và luôn **chỉ trộn bổ sung (merge-only)** khi phản hồi Cloud Code (`listExperiments`) hoặc AICode Mendel (`:fetchConfig`) từ upstream đã có sẵn cờ `native-swarm-suggested-models` — không tự tổng hợp cờ khi upstream không trả về, không hoạt động như allowlist worker toàn host, và không bao giờ ghi đè `args.model` được chỉ định tường minh trên `/swarm` (`swarmDefaultWorkerModel` chỉ điền khi `args.model` bị bỏ trống/rỗng).

## Lưu API key an toàn

Bạn có ba cách an toàn (CustGrav không nhận cờ `--api-key` trên CLI để khóa bí mật không lọt vào lịch sử shell hoặc tham số tiến trình):

1. **Truyền biến môi trường lúc đăng ký (`--api-key-env <ENV_VAR>`):** Chạy `custgrav models add ... --api-key-env OPENAI_API_KEY` để CLI đọc khóa từ biến môi trường rồi mã hóa ngay vào kho cục bộ qua `vault/crypto-store.ts`.
2. **Kho mã hóa qua giao diện (`vault/crypto-store.ts`):** Khóa nhập trong overlay Settings / trình duyệt được mã hóa cục bộ thay vì lưu dạng văn bản thuần. Các thao tác ghi đồng thời được bảo vệ bởi `vault/file-lock.ts` và kiểm tra lược đồ bởi `vault/schema-validator.ts`.
3. **Chế độ OAuth theo phiên (`codex-local` / Google OAuth):** Xác thực trực tiếp qua phiên Codex CLI cục bộ hoặc pool Google OAuth mà không cần API key tĩnh.

## Preset tích hợp & OpenCode

Các preset trong `packages/runtime/src/catalog/providers.ts` thiết lập sẵn URL cơ sở, định dạng và header phù hợp (bao gồm `User-Agent: custgrav/2.0.0` cho các endpoint OpenCode yêu cầu).

## Probe & Circuit Breaker

- Các nút **Test generation** và **Test tools** trong trình quản lý mô hình dùng `engine/generation-probe.ts` để xác minh xác thực, ánh xạ tên mô hình, khả năng trả token cơ bản và khả năng gọi tool.
- Lỗi upstream liên tiếp sẽ kích hoạt `engine/circuit-breaker.ts` và ánh xạ lỗi chuẩn hóa (`engine/upstream-errors.ts`) giúp tránh treo bộ chọn mô hình hoặc request đang chạy.

## Tài liệu liên quan

- [Reasoning Effort & Prompt Caching](reasoning-and-cache.md)
- [Đội tài khoản Google (Fleet)](google-fleet.md)
- [Cloudflare Workers AI](workers-ai.md)
- [Lược đồ cấu hình](../reference/config-schema.md)
