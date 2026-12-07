# Giao thức truyền tải & Kernel Codecs

[English](../../architecture/wire-protocols.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav chuyển đổi hai chiều giữa lưu lượng Language Server gốc của Google Antigravity (JSON/SSE và payload đóng khung Protobuf) với nhiều API LLM upstream, đồng thời loại bỏ sai lệch hành vi giữa `@custgrav/runtime` và `@custgrav/hub`.

## Luồng xử lý Request

1. **Cổng vào & Kiểm tra bảo mật (`engine/server.ts`, `engine/loopback-security.ts`):** Tiếp nhận request loopback, kiểm tra giới hạn kích thước/giải nén, trích xuất mã hội thoại và xác thực tệp cục bộ qua `engine/file-resolver.ts`.
2. **Phân giải tuyến & mô hình (`engine/cloud-code-routing.ts`, `engine/registry.ts`, `engine/subagent-routing.ts`):** Đối chiếu ID mô hình với danh sách mô hình tùy chỉnh đang bật (kèm metadata định tuyến subagent gốc nếu có) hoặc chuyển tiếp mô hình Google tiêu chuẩn qua `engine/google-forwarder.ts`.
3. **Chuẩn hóa Request (`@custgrav/kernel` + `engine/translators/`):**
   - `codecs/tools.ts` chuẩn hóa khai báo tool JSON Schema và lược bỏ thuộc tính không tương thích với provider.
   - `codecs/degraded-tools.ts` mã hóa/giải mã khối gọi tool dự phòng cho provider chưa hỗ trợ structured tool calling gốc.
   - `codecs/media.ts` và `translators/images.ts` xác thực và mã hóa phần tử ảnh nội tuyến.
   - `capabilities.ts` và `reasoning.ts` tính mức reasoning effort, ngân sách thinking và ghi đè khi compaction.
   - `prompt-cache.ts` sinh khóa gắn kết `custgrav:openai-prompt-cache-key:v2` khi phù hợp.
4. **Thực thi & Streaming (`engine/request-executor.ts`, `engine/stream-pipeline.ts`):**
   - Stream chunk SSE theo thời gian thực và lọc keepalive (`usage.ts`).
   - Tách dần các đoạn `<think>...</think>` nội tuyến (`inline-think.ts`).
   - Bảo toàn `thoughtSignature` và `redactedThinking` qua các lượt (`signatures.ts` và `engine/reasoning-replay.ts`).
   - Chuẩn hóa bộ đếm token gồm prompt, completion, reasoning, cache creation và cache read (`usage.ts`).
5. **Chèn danh mục mô hình (`engine/catalog-injector.ts`, `engine/protobuf-codec.ts`):** Trộn các mô hình tùy chỉnh đang bật vào phản hồi danh mục mô hình của host để chúng hiển thị tự nhiên trong bộ chọn mô hình Antigravity với tên hiển thị, hạn mức và năng lực chính xác.

## Hợp đồng dùng chung trong Kernel

Giữ toàn bộ codec thuần trong `packages/kernel/src/` đảm bảo một nguồn sự thật duy nhất:

| Module | Nơi tiêu thụ | Bất biến cốt lõi |
| --- | --- | --- |
| `capabilities.ts` | Runtime + Hub | Xác định năng lực tất định trên mọi alias mô hình |
| `reasoning.ts` | Runtime + Hub | Một nguồn chân lý `VALID_REASONING_EFFORTS` duy nhất |
| `signatures.ts` | Runtime + Hub | Không bao giờ bịa hoặc làm rơi chữ ký thinking hợp lệ |
| `inline-think.ts` | Runtime + Hub | Bộ tách stream có giới hạn; không rò rỉ thẻ XML cắt dở |
| `usage.ts` | Runtime + Hub | Bộ đếm token không âm chuẩn hóa; lọc gói keepalive |
| `compat-cache.ts` | Runtime + Hub | Dung lượng bộ đệm có chặn trên; có hàm reset khi tắt server |
| `codecs/google.ts` | Runtime + Hub | Đóng khung part/candidate Gemini không mất dữ liệu |
| `codecs/ollama.ts` | Runtime + Hub | Giải mã chunk NDJSON & chuẩn hóa tool call |
| `codecs/tools.ts` | Runtime + Hub | Lọc schema chặt chẽ, không làm biến đổi object đầu vào |

## Tính nhất quán khi chuyển tiếp qua Hub

Trong `@custgrav/hub` (`packages/hub/src/engine.ts`, `server.ts`, `adapters/anthropic.ts`):

- Các route `/v1/messages`, `/v1/chat/completions`, `/v1/responses` và Google được chuyển sang cấu trúc lượt nội bộ, chọn provider theo ưu tiên/failover (`router.ts`) rồi stream sự kiện chuẩn hóa về client.
- Hai trường `thoughtSignature` và `redactedThinking` được giữ nguyên xuyên suốt luồng streaming qua các adapter của hub.
- `clearAnthropicCompatOptOuts()` được gọi trong `server.close()` để các bài test cô lập và lần khởi động lại luôn bắt đầu với trạng thái sạch.

## Tài liệu liên quan

- [Tổng quan hệ thống](overview.md)
- [Reasoning Effort & Prompt Caching](../guides/reasoning-and-cache.md)
- [Ma trận tương thích](../reference/compatibility-matrix.md)
