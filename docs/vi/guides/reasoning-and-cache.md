# Reasoning Effort & Prompt Caching

[English](../../guides/reasoning-and-cache.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav tập trung toàn bộ logic xác định năng lực mô hình, tham số adaptive thinking, phát lại chữ ký thinking (signature replay) và gắn kết prompt cache trong **`@custgrav/kernel`**, giúp `@custgrav/runtime` và `@custgrav/hub` vận hành nhất quán.

## Các mức Reasoning Effort

Cả cấu hình mô hình runtime lẫn route của `@custgrav/hub` đều kiểm tra giá trị effort theo hằng số dùng chung `VALID_REASONING_EFFORTS` từ `@custgrav/kernel/reasoning` (`packages/kernel/src/reasoning.ts`):

- Hỗ trợ các mức `minimal`, `low`, `medium`, `high`, `xhigh` và `max` (hoặc `none` / mặc định của provider khi bỏ trống), được ánh xạ theo từng họ mô hình trong `packages/kernel/src/capabilities.ts`.
- Giá trị không hợp lệ bị từ chối ngay tại biên kiểm tra (`schema-validator.ts` và `console-api.ts`) thay vì gửi âm thầm lên upstream.
- Với dòng **Anthropic Claude**:
  - Giữ nguyên và chuyển đổi an toàn adaptive thinking, `output_config.effort`, cùng các khối `thinking` / `redacted_thinking` giữa các lượt hội thoại.
  - Các trường `thoughtSignature` và `redactedThinking` được chuyển tiếp đầy đủ qua cả translator runtime lẫn chunk SSE của `@custgrav/hub`.
- Với các mô hình **OpenAI-compatible** và **Ollama** phát thẻ `<think>...</think>` nội tuyến:
  - `packages/kernel/src/inline-think.ts` tách luồng suy luận theo thời gian thực khi streaming mà không làm rò rỉ thẻ mở/đóng dở dang vào câu trả lời hiển thị.

## Xử lý Compaction & Tràn ngữ cảnh (Context Overflow)

- `packages/kernel/src/reasoning.ts` điều chỉnh an toàn mức reasoning và giới hạn token khi hội thoại thực hiện compaction.
- `packages/runtime/src/engine/upstream-errors.ts` nhận diện lỗi tràn context window từ nhiều provider và chuẩn hóa phản hồi để host kích hoạt compaction thay vì báo lỗi HTTP khó hiểu.
- Trong `@custgrav/hub`, `context/compaction.ts` và `context/token-estimator.ts` hỗ trợ chế độ cắt gọn ngữ cảnh (`CONTEXT_STRIP_MODE`).

## Gắn kết Prompt Cache

### OpenAI Prompt Cache Key (miền v2)

Trong `packages/runtime/src/engine/prompt-cache.ts`, CustGrav tạo `prompt_cache_key` tất định và bảo vệ quyền riêng tư cho từng cuộc hội thoại (cascade) bằng băm gắn namespace:

```text
custgrav:openai-prompt-cache-key:v2
```

Do miền khóa được đổi sang v2 trong bản `2.0.0`, cache sẽ tự làm ấm lại sạch sẽ dưới namespace `custgrav` ở lượt gọi đầu tiên sau khi nâng cấp.

### Anthropic Cache Control & Bộ nhớ tạm tương thích sau HTTP 2xx

- `packages/runtime/src/engine/translators/anthropic.ts` chèn các điểm `cache_control` và tuân thủ tham số cache TTL mà provider hỗ trợ.
- Khi một gateway tương thích Anthropic bên thứ ba trả về HTTP `2xx` nhưng không tương thích một số trường tùy chọn/beta, `packages/kernel/src/compat-cache.ts` lưu mục opt-out **có giới hạn dung lượng** để các lượt sau không lặp lại lỗi.
- Trong `@custgrav/hub`, `clearAnthropicCompatOptOuts()` tự động dọn sạch trạng thái opt-out khi `server.close()` chạy.

## Chuẩn hóa Usage & Lọc Keepalive

- `packages/kernel/src/usage.ts` đồng nhất bộ đếm cache read/write, reasoning, prompt và completion token trên OpenAI, Responses, Anthropic, Google và Ollama.
- Gói keepalive SSE và khung comment rỗng được lọc sạch mà không làm hỏng tool call đang stream hay tổng hợp usage.

## Tài liệu liên quan

- [Giao thức truyền tải & Kernel Codecs](../architecture/wire-protocols.md)
- [Nhà cung cấp & Danh mục mô hình](providers-and-models.md)
- [Ma trận tương thích](../reference/compatibility-matrix.md)
