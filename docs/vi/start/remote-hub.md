# Hub tập trung & từ xa

[English](../../start/remote-hub.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

`@custgrav/hub` (`packages/hub/`) là máy chủ định tuyến tập trung tùy chọn kèm **Web Console** chạy hoàn toàn offline của CustGrav. Hãy dùng hub khi bạn cần:

- Một nơi duy nhất lưu thông tin xác thực provider và chuỗi failover theo độ ưu tiên.
- Lịch sử request/phiên và thống kê bền vững trên SQLite nhờ `node:sqlite` tích hợp sẵn.
- Định tuyến tương thích OpenAI (`/v1/chat/completions`, `/v1/responses`), Anthropic (`/v1/messages`) và Google Gemini giữa nhiều provider.
- Web Console dạng module với giao diện Slate & Teal được phục vụ cục bộ từ `packages/hub/console/`, **không phụ thuộc font hay CDN bên ngoài**.

## 1. Biên dịch Hub

```bash
npm run hub:build
```

Lệnh này build `@custgrav/kernel` trước (ESM + CJS) rồi biên dịch `@custgrav/hub` vào `packages/hub/dist/`.

## 2. Cấu hình xác thực & biến môi trường

Thiết lập API key provider và tài khoản đăng nhập Web Console qua tệp `.env` của hub hoặc biến môi trường trước khi chạy:

| Biến môi trường | Mục đích |
| --- | --- |
| `API_PORT` | Cổng HTTP cho Hub API và Web Console |
| `PROXY_PORT` | Cổng lắng nghe proxy tùy chọn |
| `DASHBOARD_USER` | Tên đăng nhập Web Console |
| `DASHBOARD_PASSWORD` | Mật khẩu đăng nhập Web Console |
| `PROVIDER` | Mã provider upstream mặc định |
| `PROVIDER_PRIORITY` | Thứ tự failover phân tách bằng dấu phẩy |
| `OPENROUTER_API_KEY` / `NVIDIA_API_KEY` | Khóa API provider upstream (và các khóa khác qua Console) |
| `FAILOVER_WEBHOOK_URL` | Webhook tùy chọn báo failover (được ghim chống SSRF tới IP công khai) |

Xem [Lược đồ cấu hình](../reference/config-schema.md) để biết đầy đủ các biến.

## 3. Khởi chạy Hub

```bash
node packages/cli/bin.mjs hub
```

Hoặc dùng alias ở thư mục gốc:

```bash
npm run hub
```

Mở URL cục bộ hiển thị trên terminal bằng trình duyệt và đăng nhập qua `login.html`.

## 4. Kiến trúc Web Console

Tài nguyên tĩnh nằm trong `packages/hub/console/`:

- `index.html` và `login.html` — khung tài liệu HTML ngữ nghĩa
- `console.css` — hệ thống thiết kế CustGrav Slate & Teal (`#080c10` / `#14b8a6`, phông chữ hệ thống)
- `logo.png` — biểu trưng CustGrav đóng gói sẵn
- `js/{core,activity,config,models,providers,analytics,operations,init}.js` — 8 module JavaScript thuần tách biệt
- Chart.js đóng gói cục bộ (`MIT`, ghi nhận bản quyền trong `THIRD_PARTY_LICENSES/chartjs.MIT`)

Hub xác minh mọi đường dẫn tĩnh yêu cầu đều nằm chặt trong `packages/hub/console/` và thỏa mãn `fs.statSync(filePath).isFile()` trước khi trả nội dung.

## 5. Trỏ Runtime CustGrav vào Hub

Thêm một mô hình tùy chỉnh trong `custom_models.json` (qua overlay Desktop, giao diện trình duyệt, hoặc `custgrav models --add`) với `apiUrl` trỏ tới endpoint của hub và `apiFormat` đặt là `openai`, `openai-responses`, `anthropic` hoặc `google`.

Kiểm tra nhanh toàn tuyến `runtime proxy -> hub -> upstream`:

```bash
npm run test:integration
```

## 6. Nguyên tắc khi mở truy cập từ xa

- **Mặc định chỉ bind loopback** (`127.0.0.1`).
- Khi truy cập hub từ máy khác, hãy đặt sau TLS (như WireGuard/Tailscale hoặc reverse proxy đã gia cố) và luôn cấu hình `DASHBOARD_USER` / `DASHBOARD_PASSWORD` mạnh.
- Thiết lập `RATE_LIMIT_GLOBAL`, `RATE_LIMIT_PROVIDER` và `RATE_LIMIT_WINDOW_MS` để kiểm soát chi phí upstream.

## Tài liệu liên quan

- [Lược đồ cấu hình](../reference/config-schema.md)
- [Mô hình bảo mật](../architecture/security-model.md)
- [Nhà cung cấp & Danh mục mô hình](../guides/providers-and-models.md)
