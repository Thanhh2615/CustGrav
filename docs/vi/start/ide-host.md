# Cài đặt Host IDE

[English](../../start/ide-host.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Sử dụng **chế độ IDE độc lập** khi chạy host Antigravity IDE / nền VS Code mà không cần patch archive Electron `app.asar`. Ở chế độ này, CustGrav khởi chạy một loopback proxy riêng (`127.0.0.1`) và cập nhật gọn cấu hình endpoint của IDE.

## 1. Kiểm tra phát hiện Host IDE

Chạy kiểm tra chỉ đọc trước:

```bash
node packages/cli/bin.mjs ide check
```

Các cờ ghi đè đường dẫn (tùy chọn):

- `--app <path>` hoặc `--resources <path>` — thư mục cài đặt IDE đích
- `--settings <path>` — đường dẫn tệp `settings.json` cụ thể của IDE
- `--user-data-dir <path>` — thư mục user data riêng của IDE
- `--data-dir <path>` — thư mục trạng thái CustGrav riêng (hoặc đặt `CUSTGRAV_STATE_DIR`)
- `--proxy-url <url>` / `--port <number>` — địa chỉ/cổng loopback proxy mong muốn

## 2. Khởi chạy Loopback Proxy độc lập

Chạy proxy nền và tùy chọn mở giao diện quản lý trên trình duyệt:

```bash
node packages/cli/bin.mjs proxy start
node packages/cli/bin.mjs proxy start --open
```

Kiểm tra trạng thái hoặc dừng proxy bất cứ lúc nào:

```bash
node packages/cli/bin.mjs proxy status
node packages/cli/bin.mjs proxy stop
```

Phiên quản lý trên trình duyệt lưu token loopback tạm thời trong `sessionStorage["custgrav-session-token"]` kèm kiểm tra origin và CSRF nghiêm ngặt.

## 3. Áp dụng cấu hình Endpoint cho IDE

Ghi định tuyến endpoint proxy vào cấu hình IDE (thêm `--settings-only` để chỉ sửa `settings.json`):

```bash
node packages/cli/bin.mjs ide apply
```

Kiểm tra trạng thái đang áp dụng và khởi chạy IDE:

```bash
node packages/cli/bin.mjs ide status
node packages/cli/bin.mjs ide launch
```

## 4. Tùy chọn: Đăng ký MCP Server ủy quyền mô hình

Nếu muốn IDE gọi các mô hình tùy chỉnh đã lưu cho các tác vụ phụ **chỉ xử lý văn bản** độc lập qua stdio MCP:

```bash
node packages/cli/bin.mjs ide mcp apply
```

Lệnh này đăng ký `packages/cli/mcp/delegation.mjs` trong cấu hình MCP của IDE. Xem [Công cụ MCP](../reference/mcp-tools.md) để biết rõ schema và giới hạn payload (`65.536` byte UTF-8, timeout `120s`, không cấp quyền đọc tệp/terminal/tool cho mô hình con).

## 5. Quản lý mô hình qua dòng lệnh

Bạn có thể xem hoặc thêm mô hình mà không cần mở trình duyệt:

```bash
node packages/cli/bin.mjs models --json
node packages/cli/bin.mjs models --add --name "my-model" --provider openai --model gpt-4o --api-key-env OPENAI_API_KEY
```

## 6. Khôi phục cấu hình IDE gốc

Đưa cấu hình IDE trở về bản sao lưu trước khi áp dụng CustGrav:

```bash
node packages/cli/bin.mjs ide restore
```

## Tài liệu liên quan

- [Tham chiếu CLI](../reference/cli.md)
- [Công cụ MCP](../reference/mcp-tools.md)
- [Hub tập trung & từ xa](remote-hub.md)
