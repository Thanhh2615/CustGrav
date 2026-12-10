# Cài đặt Host IDE

[English](../../start/ide-host.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Sử dụng **chế độ IDE độc lập** khi chạy host Antigravity IDE / nền VS Code mà không cần patch archive Electron `app.asar`. Ở chế độ này, CustGrav khởi chạy một loopback proxy riêng (`127.0.0.1`), cập nhật `jetski.cloudCodeUrl` và tiêm biến môi trường `CLOUD_CODE_URL` + `AICODE_ENDPOINT_URL` (hỗ trợ cả Cloud Code lẫn AICode Mendel).

## Thao tác nhanh (1 lệnh duy nhất)

Sau khi đã cài `custgrav` (`npm i -g custgrav`) hoặc liên kết từ mã nguồn (`npm link --ignore-scripts`), bạn có thể áp dụng hoặc nạp lại toàn bộ hệ thống bằng 1 lệnh:

```bash
custgrav up
# Hoặc vừa áp dụng vừa mở ngay Antigravity IDE:
custgrav up --launch
# Mở nhanh giao diện quản lý trên trình duyệt sau khi nạp lại proxy:
custgrav proxy restart --open
```

Các mục dưới đây trình bày từng lệnh chi tiết nếu bạn muốn điều khiển thủ công.

## 1. Kiểm tra phát hiện Host IDE

Chạy kiểm tra chỉ đọc trước:

```bash
custgrav ide check
```

Các cờ ghi đè tùy chọn:

- `--resources <path>` — thư mục cài đặt IDE đích
- `--settings <path>` — đường dẫn tệp `settings.json` cụ thể của IDE
- `--executable <path>` — đường dẫn tệp thực thi Antigravity IDE (dùng kèm `ide launch`)
- `--data-dir <path>` — thư mục dữ liệu/cấu hình proxy tùy chọn
- `--proxy-url <url>` / `--port <number>` — địa chỉ/cổng loopback proxy mong muốn
- `--settings-only` — chỉ ghi `jetski.cloudCodeUrl` mà không tiêm biến môi trường vào hub launcher
- `--allow-unverified-commit` — cho phép áp dụng trên commit IDE chưa xác minh trước nếu cấu trúc launcher khớp

## 2. Khởi chạy hoặc khởi động lại Loopback Proxy độc lập

Chạy mới hoặc nạp lại proxy nền và tùy chọn mở giao diện quản lý trên trình duyệt:

```bash
custgrav proxy start
custgrav proxy restart --open
```

Kiểm tra trạng thái hoặc dừng proxy bất cứ lúc nào:

```bash
custgrav proxy status
custgrav proxy stop
```

> **Ẩn token mặc định (`--show-token`):** Để tránh làm lộ bearer token dài hạn vào log terminal hoặc đầu ra CI, các lệnh `custgrav proxy`, `custgrav zero-patch` và `custgrav up` mặc định ẩn chuỗi `/_addon/#token=<64-hex>` khỏi stdout và `--json`. Hãy dùng `--open` để mở trực tiếp trên trình duyệt, hoặc chỉ truyền `--show-token` khi bạn thực sự cần in URL quản lý kèm token.

Phiên quản lý trên trình duyệt lưu token loopback trong `sessionStorage["custgrav-session-token"]` kèm kiểm tra origin và CSRF nghiêm ngặt. Ngay trong giao diện **Settings → Models & Usage**, bạn có đầy đủ nút gạt **Orchestrator** / **Executor** / **Swarm**, nhãn **Swarm** trên từng dòng, hộp thoại **Roles & Swarm** gồm 4 tab (**Models**, **Swarm**, **Advanced**, **Preview**), và nút **Restart** để nạp lại runtime proxy cùng danh mục mô hình tại chỗ.

## 3. Áp dụng cấu hình Endpoint cho IDE

Ghi định tuyến endpoint proxy vào cấu hình IDE (thêm `--settings-only` để chỉ sửa `settings.json`, không tiêm biến môi trường launcher):

```bash
custgrav ide apply
```

Kiểm tra trạng thái đang áp dụng và khởi chạy IDE:

```bash
custgrav ide status
custgrav ide launch
```

## Chế độ Zero-Patch dự phòng (Opt-In)

Nếu bản dựng IDE không khớp launcher hub hoặc bạn muốn không sửa bất kỳ tệp nhị phân/JS nào của IDE, có thể bật chế độ Zero-Patch (cần chạy `custgrav ide restore` trước nếu trước đó đã dùng chế độ IDE chính):

```bash
custgrav zero-patch detect
custgrav zero-patch install
custgrav zero-patch launch
custgrav zero-patch status
custgrav zero-patch uninstall
# Hoặc áp dụng + mở UI trình duyệt bằng 1 lệnh:
custgrav up --mode zero-patch --open
```

Chế độ Zero-Patch kết hợp `jetski.cloudCodeUrl` trong `settings.json` với các biến môi trường khi khởi chạy (`CLOUD_CODE_URL`, `GOOGLE_GEMINI_BASE_URL`, `AICODE_ENDPOINT_URL` và `GEMINI_API_KEY`, mặc định là `custgrav-zero-patch-local` khi chưa đặt) và bật quảng bá `gemini-api://` qua `--model-url`. Chỉ truyền `--show-token` khi bạn muốn xuất URL quản lý kèm token trên CLI.

## 4. Tùy chọn: Đăng ký MCP Server ủy quyền mô hình

Nếu muốn IDE gọi các mô hình tùy chỉnh đã lưu cho các tác vụ phụ **chỉ xử lý văn bản** độc lập qua stdio MCP:

```bash
custgrav ide mcp apply
custgrav ide mcp status
custgrav ide mcp restore
```

Lệnh này đăng ký `packages/cli/mcp/delegation.mjs` dưới khóa `"custom-models"` trong tệp cấu hình MCP của IDE (`~/.gemini/config/mcp_config.json`). Xem [Công cụ MCP](../reference/mcp-tools.md) để biết rõ schema và giới hạn payload (`65.536` byte UTF-8, timeout `120s`, không cấp quyền đọc tệp/terminal/tool cho mô hình con).

## 5. Quản lý mô hình & vai trò qua dòng lệnh

Bạn có thể xem danh sách mô hình, gán vai trò Orchestrator/Executor trực quan qua `custgrav` (mục `4`) hoặc cấu hình vai trò và mặc định Swarm trực tiếp bằng lệnh (gợi ý Swarm tùy chỉnh chỉ trộn bổ sung khi upstream trả về `native-swarm-suggested-models` và giữ nguyên `args.model` tường minh trên `/swarm`):

```bash
custgrav models list --json
custgrav models add --name "my-model" --provider openai --model gpt-4o --api-key-env OPENAI_API_KEY
custgrav models roles show
custgrav models roles model models/my-model orchestrator,executor
custgrav models roles set --swarm-models models/my-model --swarm-default-worker my-model
```

## 6. Khôi phục cấu hình IDE gốc

Đưa cấu hình IDE trở về bản sao lưu trước khi áp dụng CustGrav:

```bash
custgrav ide restore
```

## Tài liệu liên quan

- [Tham chiếu CLI](../reference/cli.md)
- [Công cụ MCP](../reference/mcp-tools.md)
- [Hub tập trung & từ xa](remote-hub.md)
