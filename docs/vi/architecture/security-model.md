# Mô hình bảo mật

[English](../../architecture/security-model.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav vận hành theo các ranh giới tin cậy cục bộ nghiêm ngặt, bao phủ khóa bí mật, IPC handler, endpoint HTTP loopback, đọc tệp cục bộ và webhook gửi ra ngoài.

## 1. Lưu trữ bí mật (`vault/crypto-store.ts`)

- API key và Google OAuth refresh token lưu qua giao diện hoặc CLI đều được mã hóa cục bộ trước khi ghi xuống đĩa (`~/.gemini/antigravity/`).
- Nếu không muốn lưu bí mật trên đĩa, bạn có thể gắn mô hình với biến môi trường (`apiKeyEnv`).
- Mọi thao tác ghi đều dùng khóa tệp (`vault/file-lock.ts`) và cơ chế ghi tạm rồi đổi tên nguyên tử (`support.ts` / `model-store.ts`) để tránh hỏng dữ liệu hoặc ghi dở dang.
- Log tự động lọc bỏ authorization header, token và API key, không in bí mật dạng văn bản thuần.

## 2. Xác thực nguồn gửi IPC Electron (`host/ipc-bridge.ts`)

- Mọi kênh IPC đặc quyền đều kiểm tra `event.senderFrame` qua `isAllowedIpcSender()` theo hợp đồng `WINDOW_ORIGIN` đã ghim.
- Các origin lạ, subframe tách rời hoặc URL ngoài tải trong Electron webview đều bị từ chối.

## 3. Phòng vệ HTTP Loopback (`engine/loopback-security.ts`, `host/loopback-service.ts`)

- Cả runtime proxy và giao diện quản lý độc lập mặc định chỉ bind trên `127.0.0.1`.
- Endpoint quản lý yêu cầu session token tạm thời (lưu trong `sessionStorage["custgrav-session-token"]` với giao diện trình duyệt độc lập) kèm kiểm tra chặt `Host` và `Origin` để chống DNS rebinding và CSRF.
- Nội dung phản hồi giải nén từ upstream có giới hạn dung lượng cứng (`DecompressedResponseLimitError`) để chặn bom nén gzip/deflate.

## 4. Bảo vệ tệp cục bộ & tài nguyên tĩnh

- **Đính kèm tệp cục bộ (`engine/file-resolver.ts`):** Chuẩn hóa đường dẫn thực, chặn thoát thư mục qua symlink và kiểm tra giới hạn kích thước/MIME (`LocalFileValidationError`).
- **Tệp tĩnh Web Console (`packages/hub/src/console-api.ts`):** Giới hạn đường dẫn chặt trong `packages/hub/console/` và kiểm tra `fs.statSync(filePath).isFile()` trước khi đọc.
- **UI chạy offline:** Không import font bên thứ ba hay tải script từ CDN ngoài trong `packages/hub/console/`.
- **Xác minh Build Manifest (`packages/cli/commands/host.mjs`):** Đối chiếu mã băm SHA-256 cho từng tệp runtime triển khai và từ chối mọi đường dẫn path-traversal.

## 5. Chống SSRF & ghim Webhook đầu ra

- `FAILOVER_WEBHOOK_URL` trong `@custgrav/hub` phân giải DNS và chặn kết nối tới dải loopback, mạng nội bộ RFC 1918, link-local và IP metadata.
- Account ID của Cloudflare Workers AI bị giới hạn đúng 32 ký tự hex (`^[0-9a-f]{32}$`), ngăn chèn đường dẫn hoặc ghi đè host.

## 6. Cô lập MCP Delegation (`packages/cli/mcp/delegation.mjs`)

- Từ chối mọi khóa tham số không nằm trong danh sách cho phép để caller không thể chèn URL, API key hoặc định nghĩa tool tùy ý.
- Từ chối phản hồi nếu mô hình con trả về `functionCall` (ủy quyền thuần văn bản; không cho mô hình con đọc tệp, chạy terminal hay gọi tool).
- Giới hạn tổng prompt + context ở `65.536` byte UTF-8 và timeout `120` giây.

## 7. Xác thực & Giới hạn tốc độ trong `@custgrav/hub`

- Phiên đăng nhập Console (`packages/hub/src/auth.ts`) so sánh thông tin xác thực an toàn theo thời gian hằng (timing-safe) và dùng cookie phiên HttpOnly.
- Bộ giới hạn tốc độ cấu hình được (`RATE_LIMIT_GLOBAL`, `RATE_LIMIT_PROVIDER`, `RATE_LIMIT_WINDOW_MS`) bảo vệ hạn mức upstream.

## 8. Vệ sinh chuỗi cung ứng

- Cài đặt phụ thuộc bằng `npm ci --ignore-scripts`.
- Không chứa tệp làm rối mã (obfuscated) ở bất kỳ đâu trong kho; mọi bản JS biên dịch đều đọc được và được CI xác minh.
- Ghi nhận bản quyền mã nguồn mở đầy đủ trong `LICENSE` (`Apache-2.0`), `NOTICE` và `THIRD_PARTY_LICENSES/`.

## Tài liệu liên quan

- [Điểm chèn Host (Injection Seam)](host-injection-seam.md)
- [Hub tập trung & từ xa](../start/remote-hub.md)
- [Công cụ MCP](../reference/mcp-tools.md)
