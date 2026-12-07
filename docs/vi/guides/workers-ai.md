# Cloudflare Workers AI

[English](../../guides/workers-ai.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav tích hợp sẵn trình hướng dẫn riêng (`custgrav workers-ai` / `packages/cli/commands/workers-ai.mjs`, dùng `packages/runtime/src/catalog/workers-ai-setup.ts`) để cấu hình, xác thực và xoay vòng (rotate) API token cùng các mô hình tương thích OpenAI của **Cloudflare Workers AI**.

## Yêu cầu chuẩn bị

- **Account ID** của Cloudflare (chính xác 32 ký tự thập lục phân).
- Cloudflare API token có phạm vi quyền **Workers AI Read/Edit** (khuyến nghị lưu trong tệp cục bộ rồi truyền qua `--token-file` / `--bootstrap-file` để không lộ bí mật trong lịch sử shell).

## Chạy trình hướng dẫn

Chế độ tương tác:

```bash
node packages/cli/bin.mjs workers-ai
```

Chế độ tự động đọc token từ tệp:

```bash
node packages/cli/bin.mjs workers-ai \
  --account-id "<32-hex-account-id>" \
  --token-file "/path/to/cf-token.txt" \
  --select "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
```

## Các tùy chọn hỗ trợ

| Cờ | Mô tả |
| --- | --- |
| `--account-id <hex>` | Account ID Cloudflare gồm 32 ký tự hex |
| `--token-file <path>` | Đọc API token từ tệp cục bộ (tự cắt khoảng trắng, không in ra màn hình) |
| `--bootstrap-file <path>` | Nạp tệp bootstrap cho thiết lập tự động |
| `--select <models>` | Chọn trước các mã mô hình Workers AI cụ thể |
| `--rotate` | Xoay vòng token Workers AI hiện có một cách an toàn |
| `--expires-in-days <n>` | Ghi nhận mốc nhắc hết hạn sau `n` ngày |
| `--expires-on <date>` | Ghi nhận ngày hết hạn dạng ISO tường minh |
| `--data-dir <path>` | Ghi đè thư mục lưu cấu hình đích |
| `--help` | Hiển thị hướng dẫn sử dụng |

## Kiểm tra URL & Định dạng Endpoint

Cả `@custgrav/runtime` và `@custgrav/hub` (`workersAIBaseUrl` trong `packages/hub/src/support.ts`) đều xác thực Account ID khớp `^[0-9a-f]{32}$` (không phân biệt hoa thường) và dựng URL:

```text
https://api.cloudflare.com/client/v4/accounts/<accountId>/ai/v1
```

Mọi Account ID sai định dạng (chứa ký tự phân tách đường dẫn, query string, ghi đè host) đều bị từ chối ngay trước khi ghi cấu hình hoặc gửi HTTP request.

## Xoay vòng Token

Khi token sắp hết hạn (`--expires-in-days` / `--expires-on`), thay thế trực tiếp mà không tạo trùng lặp mô hình đã lưu:

```bash
node packages/cli/bin.mjs workers-ai --rotate --token-file "/path/to/new-token.txt"
```

Hãy xóa tệp chứa token tạm sau khi hoàn tất thiết lập.

## Tài liệu liên quan

- [Nhà cung cấp & Danh mục mô hình](providers-and-models.md)
- [Tham chiếu CLI](../reference/cli.md)
- [Mô hình bảo mật](../architecture/security-model.md)
