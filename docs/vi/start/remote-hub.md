# Hub tập trung & từ xa

[English](../../start/remote-hub.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

`@custgrav/hub` (`packages/hub/`, giấy phép **MIT** — xem [packages/hub/LICENSE](../../../packages/hub/LICENSE)) là máy chủ định tuyến tập trung tùy chọn kèm **Web Console** mô-đun hóa của CustGrav. Hãy dùng hub khi bạn cần:

- Một nơi duy nhất lưu thông tin xác thực provider và chuỗi failover theo độ ưu tiên.
- Lịch sử request/phiên và thống kê bền vững trên SQLite nhờ `node:sqlite` tích hợp sẵn.
- Định tuyến tương thích OpenAI (`/v1/chat/completions`, `/v1/responses`), Anthropic (`/v1/messages`) và Google Gemini giữa nhiều provider.
- Web Console dạng module với giao diện Slate & Teal được phục vụ cục bộ từ `packages/hub/console/`, dùng phông chữ hệ thống và Chart.js `v4.4.7` đóng gói sẵn (không dùng font CDN ngoài; icon SVG nhà cung cấp tùy chọn được ghim phiên bản `simple-icons@16.40.0` kèm `referrerpolicy="no-referrer"`).

## 1. Biên dịch Hub (Chỉ khi chạy từ mã nguồn)

Nếu bạn cài `custgrav` từ **npm**, `packages/hub/dist/` (đã vendor sẵn ESM `@custgrav/kernel`) được đóng gói sẵn. Trong bản mã nguồn, hãy chạy:

```bash
npm run hub:build
```

Lệnh này build `@custgrav/kernel` (ESM + CJS), biên dịch `@custgrav/hub` vào `packages/hub/dist/` và chạy `packages/cli/build/sync-hub-kernel.mjs` để vendor các module ESM kernel vào `packages/hub/dist/kernel/`.

## 2. Cấu hình xác thực & biến môi trường

Khởi tạo `.env` tương tác (hoặc in thông tin đăng nhập đã sinh ở chế độ không tương tác):

```bash
custgrav hub setup
custgrav hub setup --non-interactive
```

Các biến môi trường chính (được lưu nguyên tử với quyền `0600` trong tệp `.env` của hub):

| Biến môi trường | Mục đích |
| --- | --- |
| `API_PORT` | Cổng HTTP cho Hub API và Web Console (mặc định `51001`) |
| `PROXY_PORT` | Cổng HTTP lắng nghe proxy của Hub (mặc định `51000`) |
| `AG_GATEWAY_HOST` | Địa chỉ bind host (mặc định `127.0.0.1`) |
| `AG_GATEWAY_REMOTE` | Đặt `true` để cho phép bind ngoài loopback (**bắt buộc dùng TLS bên ngoài** — xem mục 6) |
| `AG_GATEWAY_TOKEN` | Bearer token cho request proxy / quản trị (**tối thiểu 16 ký tự**) |
| `AG_GATEWAY_ADMIN_TOKEN` | Token quản trị riêng tùy chọn cho lệnh tắt hub |
| `DASHBOARD_USER` | Tên đăng nhập Web Console |
| `DASHBOARD_PASSWORD` | Mật khẩu đăng nhập Web Console (**tối thiểu 16 ký tự**) |
| `PROVIDER` | Mã provider upstream mặc định |
| `PROVIDER_PRIORITY` | Thứ tự failover phân tách bằng dấu phẩy |
| `OPENROUTER_API_KEY` / `NVIDIA_API_KEY` | Khóa API provider upstream (và các khóa khác qua Console) |
| `FAILOVER_WEBHOOK_URL` | Webhook tùy chọn báo failover (được ghim chống SSRF tới IP công khai) |

Xem [Lược đồ cấu hình](../reference/config-schema.md#3-các-khóa-môi-trường-của-custgravhub-packageshubsrcconfigts) để biết đầy đủ các biến.

## 3. Khởi chạy Hub

Chạy hub dưới dạng dịch vụ nền hoặc chạy trực tiếp ở foreground:

```bash
# Chạy nền:
custgrav hub start

# Chạy ở foreground:
custgrav hub start --foreground
```

> **Lưu ý:** Chạy `custgrav hub` trần (hoặc `npm run hub` trần) chỉ in hướng dẫn CLI rồi thoát mà **không** khởi động máy chủ. Khi dùng alias npm ở thư mục gốc, luôn truyền subcommand sau `--`:
>
> ```bash
> npm run hub -- start --foreground
> ```

Các lệnh vòng đời hữu ích: `custgrav hub status`, `custgrav hub health`, `custgrav hub stop`, `custgrav hub config [get KEY | set KEY VALUE]` và `custgrav hub logs [list]`.

Mở URL Dashboard cục bộ hiển thị trên terminal (mặc định `http://127.0.0.1:51001`) bằng trình duyệt và đăng nhập qua `login.html`.

## 4. Kiến trúc Web Console & Kiểm soát bảo mật

Tài nguyên tĩnh nằm trong `packages/hub/console/`:

- `index.html` và `login.html` — khung tài liệu HTML ngữ nghĩa trả kèm header chặt `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` và `Cache-Control: no-store`
- `console.css` — hệ thống thiết kế CustGrav Slate & Teal (`#080c10` / `#14b8a6`, phông chữ hệ thống cục bộ)
- `logo.png` — biểu trưng CustGrav đóng gói sẵn
- `js/{core,activity,config,models,providers,analytics,operations,init}.js` — 8 module JavaScript thuần tách biệt
- `vendor/chart.umd.js` — **Chart.js v4.4.7** đóng gói cục bộ (`MIT`, ghi nhận bản quyền trong [THIRD_PARTY_LICENSES/chartjs.MIT](../../../THIRD_PARTY_LICENSES/chartjs.MIT))

Các lớp bảo vệ tích hợp sẵn của Console API:

- **Đổi mật khẩu (`POST /api/auth/configure`):** Khi xoay vòng thông tin đăng nhập từ phiên cookie, bắt buộc cung cấp `currentPassword` (mật khẩu mới tối thiểu **16 ký tự**) và hệ thống tự động thu hồi mọi phiên đang hoạt động khác.
- **Giới hạn tần suất chống brute-force (`429`):** Đăng nhập (`/api/auth/login`) và Basic Auth áp dụng giới hạn theo IP dạng cửa sổ trượt (`10` lần sai / `5` phút), trả về HTTP `429` kèm `Retry-After`.
- **Phân trang có chặn trên:** Các endpoint tìm kiếm lịch sử request/phiên/log kẹp chặt `per_page` (`DEFAULT = 20`, `MAX = 50`), chặn truy vấn `LIMIT` âm hoặc không giới hạn trên SQLite.
- **Cô lập đường dẫn tĩnh:** Mọi đường dẫn tĩnh yêu cầu phải nằm chặt trong `packages/hub/console/` và thỏa mãn `fs.statSync(filePath).isFile()` trước khi phục vụ.

## 5. Trỏ Runtime CustGrav vào Hub

Thêm một mô hình tùy chỉnh trong `custom_models.json` (qua overlay Desktop, giao diện trình duyệt, hoặc `custgrav models add`) với `apiUrl` trỏ tới endpoint của hub và `apiFormat` đặt là `openai`, `openai-responses`, `anthropic` hoặc `google`.

Kiểm tra nhanh toàn tuyến `runtime proxy -> hub -> upstream` trong bản mã nguồn:

```bash
npm run test:integration
```

## 6. Nguyên tắc khi mở truy cập từ xa (Bắt buộc TLS)

- **Mặc định chỉ bind loopback** (`127.0.0.1`).
- **Cảnh báo HTTP không mã hóa khi `AG_GATEWAY_REMOTE=true`:** `@custgrav/hub` lắng nghe **HTTP thuần (plain HTTP)** ở tầng nội bộ và ghi log cảnh báo lúc khởi động mỗi khi bind địa chỉ ngoài loopback. Vì bearer token của proxy và thông tin đăng nhập Web Console sẽ truyền không mã hóa nếu lộ trực tiếp, bạn **BẮT BUỘC** phải đặt hub từ xa phía sau **reverse proxy kết thúc TLS hoặc đường hầm mã hóa** (như Caddy, nginx, WireGuard, Tailscale hoặc Cloudflare Tunnel) và không bao giờ mở thẳng cổng HTTP của hub ra mạng không tin cậy.
- Luôn cấu hình `DASHBOARD_USER`, `DASHBOARD_PASSWORD` (`>= 16` ký tự) và `AG_GATEWAY_TOKEN` (`>= 16` ký tự) mạnh.
- Thiết lập `RATE_LIMIT_GLOBAL`, `RATE_LIMIT_PROVIDER` và `RATE_LIMIT_WINDOW_MS` để kiểm soát chi phí upstream.

## Tài liệu liên quan

- [Lược đồ cấu hình](../reference/config-schema.md)
- [Mô hình bảo mật](../architecture/security-model.md)
- [Nhà cung cấp & Danh mục mô hình](../guides/providers-and-models.md)
