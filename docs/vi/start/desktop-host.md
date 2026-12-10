# Cài đặt Host Desktop

[English](../../start/desktop-host.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Hướng dẫn này trình bày cách patch, kiểm tra, chuẩn bị cập nhật và khôi phục sạch bản cài đặt **Google Antigravity** desktop bằng CLI thống nhất `custgrav`.

> **Điều kiện tiên quyết:** Nếu cài từ **npm** (`npm i -g custgrav`), `packages/runtime/dist/` đã được biên dịch sẵn. Nếu chạy từ **mã nguồn**, hãy biên dịch runtime trước bằng `npm run build` để tạo và xác thực `packages/runtime/dist/manifest.json` cùng `packages/runtime/dist/overlay.js`.

## 1. Kiểm tra chạy thử (`--check`)

Kiểm tra đường dẫn cài đặt được phát hiện, cấu trúc archive và chữ ký hook của vendor mà không sửa bất kỳ tệp nào:

```bash
custgrav host --check
```

Nếu Google Antigravity nằm ở thư mục không mặc định, truyền tường minh cờ `--resources <path>`:

```bash
custgrav host --check --resources "C:\path\to\Antigravity\resources"
```

## 2. Áp dụng patch cho Desktop

Đóng toàn bộ cửa sổ Google Antigravity trước khi patch, sau đó chạy một lệnh tổng hợp hoặc gọi trực tiếp `host`:

```bash
custgrav up --mode desktop
# Hoặc vừa patch vừa mở ngay ứng dụng Desktop được phát hiện:
custgrav up --mode desktop --launch
# Hoặc gọi trực tiếp:
custgrav host
```

Quy trình `custgrav host` thực hiện:

1. Xác minh từng tệp trong `packages/runtime/dist/manifest.json` bằng mã băm SHA-256 và từ chối mọi đường dẫn path-traversal.
2. Sao lưu bản `app.asar` gốc của vendor vào thư mục trạng thái cục bộ của hệ điều hành (`custgrav`, có thể ghi đè bằng `CUSTGRAV_STATE_DIR`).
3. Giải nén archive vào thư mục tạm, chèn đúng ba hook vendor tối giản (`main.js`, `languageServer.js`, `preload.js`), sao chép runtime tự chứa vào `dist/custgrav/` và đóng gói lại `app.asar`.
4. Giữ nguyên `~/.gemini/antigravity/custom_models.json` nếu đã tồn tại.

### Tùy chọn: Nhân bản ứng dụng an toàn trên macOS

Để không chỉnh sửa trực tiếp bundle gốc `/Applications/Antigravity.app` đã ký trên macOS, hãy clone và patch một bản sao riêng:

```bash
custgrav host clone-mac --source /Applications/Antigravity.app --target ~/Applications/Antigravity-CustGrav.app
```

`clone-mac` hỗ trợ các cờ `--source <app>`, `--target <app>`, `--help` và tự động ký ad-hoc lại bản sao chép (xem [Tham chiếu CLI](../reference/cli.md)).

### Tùy chọn: Patch binary Language Server

Với các bản host cần điều chỉnh định tuyến cấp binary, kiểm tra và bật tường minh bằng `--patch-language-server`:

```bash
custgrav host --check --patch-language-server
custgrav host --patch-language-server
```

## 3. Mở trình quản lý mô hình trong ứng dụng

Khởi chạy Google Antigravity và mở **Settings → Models & Usage**, nơi CustGrav nhúng giao diện **Custom Models** gọn nhẹ kèm tooltip hướng dẫn chi tiết:

- Bấm nút **Restart** ở góc trên bên phải bất kỳ lúc nào để khởi chạy lại Google Antigravity cho danh mục, runtime và vai trò mới có hiệu lực ngay.
- Thêm, sửa, bật/tắt hoặc nhân bản mô hình; rê chuột vào các nút để xem tooltip mô tả/chi phí thay vì phải mở modal thừa.
- Thực thi trực tiếp bằng 1 chạm ngay trên từng dòng khi bật **Configuration tools**: **Test**, **Test generation**, **Test tools**, **Sync** (đồng bộ mức thinking, hỗ trợ ảnh và giới hạn token từ provider), nút gạt vai trò **Orchestrator** / **Executor**, nhãn **Swarm** và nút gạt **Swarm** (opt-in), **Effort variants**, cùng **Discover local** không mở modal khi trống và hộp thoại **Roles & Swarm** gồm 4 tab (**Models**, **Swarm**, **Advanced**, **Preview**; gợi ý Swarm tùy chỉnh chỉ trộn bổ sung khi upstream trả về `native-swarm-suggested-models`).
- Quản lý API key đã mã hóa lưu cục bộ trong `~/.gemini/antigravity/`.
- Quản lý pool tài khoản Google OAuth và thời gian cooldown theo hạn mức trong mục **Google account fleet** (tự hiện khi có ít nhất một mô hình `google-cloudcode`).

### Tùy chọn: Kiểm tra cập nhật CustGrav trên Overlay

Bên trong **Configuration tools**, thẻ `CustGrav` (`Thanhh2615/CustGrav · main`) cung cấp cơ chế kiểm tra cập nhật **opt-in** (`storage:check-upstream-update` / `storage:apply-upstream-update`):

- **`Check update`:** Chỉ gửi yêu cầu tới `https://api.github.com/repos/Thanhh2615/CustGrav/commits/main` khi bạn bấm, không sửa tệp cục bộ.
- **`Auto-check`:** Hộp kiểm opt-in (**tắt mặc định**). Khi bật, tự kiểm tra GitHub mỗi 6 giờ trong lúc mở **Settings → Models & Usage**.
- **`Update now`:** Chỉ khả dụng khi `~/.gemini/antigravity/custgrav_install.json` (do `custgrav up` ghi) trỏ tới một **bản clone mã nguồn GitHub** hợp lệ (có `.git`). Công cụ sẽ fetch `origin/main`, cập nhật fast-forward, tự động chạy `npm ci --ignore-scripts` nếu `package-lock.json` thay đổi so với bản đang chạy (chỉ báo lỗi `LOCKFILE_INSTALL_FAILED` kèm lệnh dự phòng nếu bước cài đặt thất bại), build lại và chạy script nền chờ Antigravity thoát, áp dụng lại `custgrav up --mode desktop --no-build --no-doctor` (giữ nguyên `--patch-language-server`), và chỉ mở lại ứng dụng khi quá trình patch thoát với mã `0`.
- **Bản cài từ npm:** Bản npm biên dịch sẵn không có thư mục `.git`, nên tự động `git pull` bị tắt và giao diện hướng dẫn bạn nâng cấp bằng `npm i -g custgrav@latest`.

## 4. Cập nhật Host an toàn (Chỉ Windows)

Trước khi cho Google Antigravity tự cập nhật trên **Windows**, kiểm tra và chuẩn bị archive với cờ bắt buộc `--resources <path>`:

```bash
custgrav host update check --resources "C:\path\to\Antigravity\resources"
custgrav host update prepare --resources "C:\path\to\Antigravity\resources"
```

> **Giới hạn nền tảng:** `custgrav host update check|prepare` dựa trên kiểm tra tiến trình Windows nên **chỉ hỗ trợ Windows** — chạy trên macOS hoặc Linux sẽ báo lỗi `PROCESS_CHECK_UNAVAILABLE`. Trên macOS/Linux, hãy đóng ứng dụng thủ công, chạy `custgrav host --restore` trước khi cập nhật Antigravity rồi patch lại sau khi cập nhật xong.

Sau khi vendor cập nhật xong, chạy lại `custgrav host --check` rồi `custgrav host`.

## 5. Khôi phục bản Host gốc

Đóng Google Antigravity và khôi phục bản `app.asar` đã sao lưu:

```bash
custgrav host --restore
```

Chạy `custgrav doctor` sau đó để xác nhận trạng thái host.

## Tài liệu liên quan

- [Điểm chèn Host (Injection Seam)](../architecture/host-injection-seam.md)
- [Nhà cung cấp & Danh mục mô hình](../guides/providers-and-models.md)
- [Cài đặt Host IDE](ide-host.md)
