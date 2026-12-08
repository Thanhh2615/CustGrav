# Cloudflare Workers AI

[English](../../guides/workers-ai.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav tích hợp sẵn trình hướng dẫn riêng (`custgrav workers-ai <mode>` / `packages/cli/commands/workers-ai.mjs`, dùng `packages/runtime/src/catalog/workers-ai-setup.ts`) để cấu hình, xác thực, khởi tạo và xoay vòng (rotate) API token cùng các mô hình tương thích OpenAI của **Cloudflare Workers AI**.

## Yêu cầu chuẩn bị

- **Account ID** của Cloudflare (chính xác 32 ký tự thập lục phân).
- Cloudflare API token có phạm vi quyền **Workers AI Read/Edit** (cho `existing` / `verify-only`), hoặc Cloudflare bootstrap API token có quyền tạo scoped token (cho `create`). Truyền bí mật qua tệp cục bộ riêng tư (`--token-file` / `--bootstrap-file`), biến môi trường (`CF_WORKERS_AI_TOKEN` / `CF_BOOTSTRAP_TOKEN`) hoặc prompt TTY có che ký tự — CLI không bao giờ nhận token trực tiếp trên tham số lệnh.

## Các chế độ & Ví dụ

Tham số vị trí đầu tiên là **chế độ (`mode`)**: `wizard`, `existing`, `create` hoặc `verify-only` (bỏ trống sẽ mặc định là `wizard`; truyền cờ `--*` trước `mode` sẽ thoát với mã lỗi `1`).

Chế độ wizard tương tác (yêu cầu TTY):

```bash
custgrav workers-ai
# hoặc ghi tường minh:
custgrav workers-ai wizard
```

Cấu hình bằng token **đã có sẵn** (`existing`) đọc từ tệp riêng tư:

```bash
custgrav workers-ai existing \
  --account-id "<32-hex-account-id>" \
  --token-file "/path/to/cf-token.txt" \
  --select "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
```

**Tạo mới** scoped token Workers AI với thời hạn (TTL) thật trên Cloudflare (chế độ `create`):

```bash
custgrav workers-ai create \
  --account-id "<32-hex-account-id>" \
  --bootstrap-file "/path/to/bootstrap-token.txt" \
  --select "@cf/meta/llama-3.3-70b-instruct-fp8-fast" \
  --expires-in-days 90
```

**Chỉ kiểm tra** quyền truy cập catalog mà không sửa tệp, không tạo token và không gọi sinh văn bản:

```bash
custgrav workers-ai verify-only \
  --account-id "<32-hex-account-id>" \
  --token-file "/path/to/cf-token.txt"
```

## Các tùy chọn hỗ trợ

| Cờ | Chế độ áp dụng | Mô tả |
| --- | --- | --- |
| `--account-id <hex>` | Tất cả (bắt buộc ngoài `wizard` / `create`) | Account ID Cloudflare gồm 32 ký tự hex |
| `--token-file <path>` | `existing`, `verify-only`, `wizard` | Đọc Workers AI API token **dạng plain-text** từ tệp thường riêng tư, không phải symlink (`<= 8192` byte; quyền Unix `0600`, tự cắt khoảng trắng, không in ra màn hình). Biến thay thế: `CF_WORKERS_AI_TOKEN`. |
| `--bootstrap-file <path>` | `create`, `wizard` | Đọc Cloudflare bootstrap token **dạng plain-text** từ tệp thường riêng tư, không phải symlink (`<= 8192` byte; quyền Unix `0600`, tự cắt khoảng trắng, không in ra màn hình). Biến thay thế: `CF_BOOTSTRAP_TOKEN`. |
| `--select <models>` | `existing`, `create`, `wizard` | Danh sách mã mô hình Workers AI phân tách bằng dấu phẩy (không trùng lặp) |
| `--rotate` | `existing`, `create`, `wizard` | Xoay vòng token Workers AI hiện có cho tài khoản đã chọn (bắt buộc kèm `--account-id` ở chế độ `existing`) |
| `--expires-in-days <1..365>` | Chỉ `create` | Đặt **TTL hết hạn thật cho token Cloudflare** (`1..365` ngày kể từ lúc tạo; không dùng chung với `--expires-on`) |
| `--expires-on <UTC_ISO_DATE>` | Chỉ `create` | Đặt **ngày hết hạn thật cho token Cloudflare** theo định dạng UTC ISO (không dùng chung với `--expires-in-days`) |
| `--data-dir <path>` | Tất cả | Ghi đè thư mục lưu cấu hình đích (mặc định `~/.gemini/antigravity`) |
| `-h`, `--help` | Độc lập | Hiển thị hướng dẫn sử dụng và thoát với mã `0` |

> **Lưu ý bảo mật:** Chỉ cung cấp `--token-file` **hoặc** `CF_WORKERS_AI_TOKEN` (không dùng đồng thời), tương tự với `--bootstrap-file` và `CF_BOOTSTRAP_TOKEN`. Trên Unix, tệp token có bit quyền cho group/other (`mode & 0o077 !== 0`), symlink hoặc kích thước vượt quá `8192` byte đều bị từ chối.

## Kiểm tra URL & Định dạng Endpoint

Cả `@custgrav/runtime` và `@custgrav/hub` (`workersAIBaseUrl` trong `packages/hub/src/support.ts`) đều xác thực Account ID khớp `^[0-9a-f]{32}$` (không phân biệt hoa thường) và dựng URL:

```text
https://api.cloudflare.com/client/v4/accounts/<accountId>/ai/v1
```

Mọi Account ID sai định dạng (chứa ký tự phân tách đường dẫn, query string, ghi đè host) đều bị từ chối ngay trước khi ghi cấu hình hoặc gửi HTTP request.

## Xoay vòng Token

Khi token sắp hết hạn, thay thế trực tiếp mà không tạo trùng lặp mô hình đã lưu bằng cách truyền rõ chế độ (`existing` hoặc `create`) cùng `--account-id`:

```bash
custgrav workers-ai existing \
  --rotate \
  --account-id "<32-hex-account-id>" \
  --token-file "/path/to/new-token.txt"
```

Hãy xóa tệp chứa token tạm sau khi hoàn tất thiết lập.

## Tài liệu liên quan

- [Nhà cung cấp & Danh mục mô hình](providers-and-models.md)
- [Tham chiếu CLI](../reference/cli.md)
- [Mô hình bảo mật](../architecture/security-model.md)
