# Cài đặt Host Desktop

[English](../../start/desktop-host.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Hướng dẫn này trình bày cách patch, kiểm tra, chuẩn bị cập nhật và khôi phục sạch bản cài đặt **Google Antigravity** desktop bằng CLI thống nhất `custgrav`.

> **Điều kiện tiên quyết:** Biên dịch runtime trước bằng `npm run build` để tạo và xác thực `packages/runtime/dist/manifest.json` cùng `packages/runtime/dist/overlay.js`.

## 1. Kiểm tra chạy thử (`--check`)

Kiểm tra đường dẫn cài đặt được phát hiện, cấu trúc archive và chữ ký hook của vendor mà không sửa bất kỳ tệp nào:

```bash
node packages/cli/bin.mjs host --check
```

Nếu Google Antigravity nằm ở thư mục không mặc định, truyền `--resources <path>` (hoặc đặt `ANTIGRAVITY_IDE_RESOURCES` / `ANTIGRAVITY_INSTALL_ROOT`):

```bash
node packages/cli/bin.mjs host --check --resources "C:\path\to\Antigravity\resources"
```

## 2. Áp dụng patch cho Desktop

Đóng toàn bộ cửa sổ Google Antigravity trước khi patch, sau đó chạy:

```bash
node packages/cli/bin.mjs host
```

Quy trình `custgrav host` thực hiện:

1. Xác minh từng tệp trong `packages/runtime/dist/manifest.json` bằng mã băm SHA-256 và từ chối mọi đường dẫn path-traversal.
2. Sao lưu bản `app.asar` gốc của vendor vào thư mục trạng thái cục bộ của hệ điều hành (`custgrav`, có thể ghi đè bằng `CUSTGRAV_STATE_DIR`).
3. Giải nén archive vào thư mục tạm, chèn đúng ba hook vendor tối giản (`main.js`, `languageServer.js`, `preload.js`), sao chép runtime tự chứa vào `dist/custgrav/` và đóng gói lại `app.asar`.
4. Giữ nguyên `~/.gemini/antigravity/custom_models.json` nếu đã tồn tại.

### Tùy chọn: Nhân bản ứng dụng an toàn trên macOS

Để không chỉnh sửa trực tiếp bundle gốc `/Applications/Antigravity.app` đã ký trên macOS, hãy clone và patch một bản sao riêng:

```bash
node packages/cli/bin.mjs host clone-mac --source /Applications/Antigravity.app --target ~/Applications/Antigravity-CustGrav.app
```

Thêm cờ `--sign` / `--verify` nếu chính sách ký mã cục bộ yêu cầu (xem [Tham chiếu CLI](../reference/cli.md)).

### Tùy chọn: Patch binary Language Server

Với các bản host cần điều chỉnh định tuyến cấp binary, kiểm tra và bật tường minh bằng `--patch-language-server`:

```bash
node packages/cli/bin.mjs host --check --patch-language-server
node packages/cli/bin.mjs host --patch-language-server
```

## 3. Mở trình quản lý mô hình trong ứng dụng

Khởi chạy Google Antigravity và bấm nút **CustGrav** được gắn cạnh bộ chọn mô hình. Trong overlay, bạn có thể:

- Thêm, sửa, bật/tắt hoặc probe kiểm tra các mô hình tùy chỉnh.
- Quản lý API key đã mã hóa lưu cục bộ trong `~/.gemini/antigravity/`.
- Quản lý pool tài khoản Google OAuth và thời gian cooldown theo hạn mức.

## 4. Cập nhật Host an toàn

Trước khi cho Google Antigravity tự cập nhật, kiểm tra và chuẩn bị archive:

```bash
node packages/cli/bin.mjs host update check
node packages/cli/bin.mjs host update prepare
```

Sau khi vendor cập nhật xong, chạy lại `node packages/cli/bin.mjs host --check` rồi `node packages/cli/bin.mjs host`.

## 5. Khôi phục bản Host gốc

Đóng Google Antigravity và khôi phục bản `app.asar` đã sao lưu:

```bash
node packages/cli/bin.mjs host --restore
```

Chạy `node packages/cli/bin.mjs doctor` sau đó để xác nhận trạng thái host.

## Tài liệu liên quan

- [Điểm chèn Host (Injection Seam)](../architecture/host-injection-seam.md)
- [Nhà cung cấp & Danh mục mô hình](../guides/providers-and-models.md)
- [Cài đặt Host IDE](ide-host.md)
