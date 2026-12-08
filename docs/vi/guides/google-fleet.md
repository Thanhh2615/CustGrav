# Đội tài khoản Google (Fleet)

[English](../../guides/google-fleet.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Phân hệ **Google Fleet** (`packages/runtime/src/fleet/` và `engine/google-pool-failover.ts`) cho phép đăng ký nhiều tài khoản Google OAuth cho lưu lượng Google Cloud Code / Gemini gốc và tự động chuyển dự phòng (failover) khi một tài khoản gặp giới hạn tốc độ, hết quota hoặc lỗi truy cập tạm thời.

## Các module chính

| Module | Vai trò |
| --- | --- |
| `fleet/google-oauth.ts` | Luồng xác thực OAuth qua loopback và làm mới token |
| `fleet/google-onboarding.ts` | Khám phá tài khoản ban đầu, xác định project và kiểm tra onboarding |
| `fleet/google-accounts.ts` | Sổ đăng ký tài khoản bền vững dùng `vault/crypto-store.ts` và `vault/file-lock.ts` |
| `fleet/google-native-client.ts` | Client gọi trực tiếp endpoint generation gốc của Google |
| `fleet/google-pool-policy.ts` | Thứ tự chọn tài khoản, định tuyến dính (sticky) và tính thời gian cooldown |
| `fleet/google-access-errors.ts` | Phân loại lỗi 429 hết quota, thu hồi xác thực và từ chối quyền |
| `engine/google-pool-failover.ts` | Vòng lặp thử lại và failover tài khoản trong quá trình thực thi request |
| `overlay/google-fleet-panel.ts` | Mục thu gọn **Google account fleet** trong overlay Desktop và console trình duyệt độc lập |

## Thêm & quản lý tài khoản

1. Mở **Settings → Models & Usage** trong Google Antigravity (hoặc chạy proxy độc lập bằng `custgrav proxy start --open`) và đảm bảo đã cấu hình ít nhất một mô hình `google-cloudcode`.
2. Tìm mục **Google account fleet** (`Google Account Pool`, `#agy-google-account-pool-section`, tự động ẩn khi chưa có mô hình `google-cloudcode`) và chọn mô hình đích nếu có nhiều pool.
3. Bấm **`+ Add Account`** để hoàn tất luồng OAuth loopback cục bộ trên trình duyệt (có thể bấm **Refresh quotas** để làm mới quota theo yêu cầu).
4. Sau khi onboarding xong, token được mã hóa cục bộ qua `vault/crypto-store.ts` và không bao giờ ghi log dạng văn bản thuần.

## Cơ chế Failover & Cooldown

- **Ưu tiên ổn định (sticky):** Khi tài khoản đang hoạt động tốt, request tiếp tục dùng tài khoản đó để hạn chế đổi phiên không cần thiết.
- **Cooldown khi gặp 429 / hết quota:** `google-pool-policy.ts` đặt tài khoản vào cửa sổ cooldown có giới hạn (ưu tiên gợi ý thời gian retry từ máy chủ nếu có) và tự chuyển sang tài khoản khỏe mạnh tiếp theo.
- **Tài khoản bị thu hồi / không đủ điều kiện:** Các lỗi xác thực hoặc onboarding được `google-access-errors.ts` phân loại và hiển thị rõ trên giao diện để bạn xác thực lại hoặc tắt riêng tài khoản đó mà không ảnh hưởng phần còn lại của pool.
- **Cạn toàn bộ pool:** Nếu mọi tài khoản đều đang cooldown, CustGrav trả về lỗi chuẩn hóa kèm mốc hồi phục sớm nhất thay vì lặp vô hạn.

## Lưu ý bảo mật

- Listener callback OAuth luôn bind chặt trên loopback (`127.0.0.1`) kèm kiểm tra `state` riêng cho từng phiên.
- Tuyệt đối không sao chép hay commit tệp vault mã hóa hoặc refresh token lên kho mã nguồn chung.
- Để giữ nguyên bắt tay xác thực với host, CustGrav không can thiệp vào các token giao thức gốc của Google Antigravity (`ANTIGRAVITY_AUTH_SUCCESS_APP`, `ANTIGRAVITY_SERVER_CSRF_TOKEN`).

## Tài liệu liên quan

- [Cài đặt Host Desktop](../start/desktop-host.md)
- [Mô hình bảo mật](../architecture/security-model.md)
- [Nhà cung cấp & Danh mục mô hình](providers-and-models.md)
