# Điểm chèn Host (Injection Seam)

[English](../../architecture/host-injection-seam.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav chủ đích **không lưu bất kỳ bản sao Electron shell nào của vendor** trong kho mã nguồn. Thay vào đó, tích hợp Desktop chỉ chèn đúng ba hook tối giản, có thể hoàn tác vào `app.asar` đã cài của Google Antigravity và đặt toàn bộ runtime đã biên dịch trong một thư mục cô lập duy nhất: `dist/custgrav/`.

## Ba điểm hook Vendor

Được triển khai trong `packages/cli/patcher/runtime-patch.mjs` và xác minh trước khi ghi:

| Điểm vào Vendor (trong `app.asar`) | Hành vi được chèn |
| --- | --- |
| `dist/main.js` | Nạp `./custgrav/host/desktop-hook.js` để khởi động loopback proxy và đăng ký các IPC handler đã gia cố (`ipc-bridge.ts`). |
| `dist/languageServer.js` | Điều hướng các cờ upstream của language server (`--cloud`, `--api`, `--inference`, `--csrf`) về cổng proxy `127.0.0.1` tạm thời của CustGrav. |
| `dist/preload.js` | Nạp `./custgrav/host/context-usage-preload.js` và chèn gói giao diện overlay an toàn trong sandbox (`./custgrav/overlay.js`). |

Toàn bộ tên tệp của vendor (`dist/main.js`, `dist/languageServer.js`, `dist/preload.js`, `dist/lsDefaults.js`) và các biến/token giao thức thực của Google Antigravity (`ANTIGRAVITY_SERVER_CSRF_TOKEN`, `ANTIGRAVITY_SELF_PID`, `ANTIGRAVITY_VSCODE_HOST`, `ANTIGRAVITY_INTERNAL_ONLY`, `ANTIGRAVITY_AUTH_SUCCESS_APP`, `antigravity-multi-conversation-layout-v3-`) được giữ nguyên vì chúng thuộc hợp đồng host bên ngoài.

## Build Manifest SHA-256 (`dist/manifest.json`)

Thay vì duy trì danh sách tệp tĩnh dễ lệch, `packages/cli/build/bundle-overlay.mjs` tự sinh tất định chuẩn LF hai tệp `packages/runtime/dist/build-info.js` (`{ version, commit: "", branch: "" }` trừ khi truyền opt-in `CUSTGRAV_RELEASE_COMMIT` / `CUSTGRAV_RELEASE_BRANCH`) và `packages/runtime/dist/manifest.json`:

```json
{
  "version": 1,
  "files": [
    { "path": "catalog/catalog-manifest.js", "sha256": "..." },
    { "path": "host/desktop-hook.js", "sha256": "..." },
    { "path": "overlay.js", "sha256": "..." }
  ]
}
```

Trước khi sao chép vào `app.asar` (và khi chạy `custgrav doctor`), `verifyBuildManifest()` (đặt tại `packages/cli/commands/manifest.mjs` không phụ thuộc, được `host.mjs` re-export) kiểm tra:

1. `manifest.json` tồn tại, parse hợp lệ và khai báo `version: 1`.
2. Mọi `path` đều là đường dẫn tương đối chuẩn hóa, không thoát khỏi `packages/runtime/dist/` (từ chối `..`, đường dẫn tuyệt đối và ký tự null).
3. Mọi tệp khai báo đều tồn tại trên đĩa và khớp chính xác mã băm SHA-256.

Ngoài ra, `bundle-overlay.mjs` **ném lỗi ngay lúc build** nếu phát hiện thư mục `packages/runtime/dist/overlay/` dư thừa (toàn bộ UI renderer nằm gọn trong `dist/overlay.js`), và CI độc lập kiểm tra cả việc vắng mặt `dist/overlay/` lẫn khớp 1:1 danh sách tệp + SHA-256 giữa đĩa và `manifest.json`.

## Bất biến xuống dòng & tự chứa

- Mọi tệp JS và JSON trong `packages/runtime/dist/` chỉ dùng **LF (`\n`)** để checksum và bản build đồng nhất trên Windows, Linux và macOS.
- Không còn lệnh `require("@custgrav/kernel...")` nào trong `packages/runtime/dist/`; mọi tham chiếu đều trỏ tới bản vendor tại `packages/runtime/dist/kernel/`.

## Sao lưu, kiểm tra trước & khôi phục

- Bản sao lưu `app.asar` gốc nằm trong thư mục trạng thái cục bộ `custgrav` của HĐH (ghi đè qua `CUSTGRAV_STATE_DIR`), tách ngoài kho mã nguồn.
- `custgrav host --check` kiểm tra đầy đủ chữ ký hook mà không ghi đĩa.
- `custgrav host update check --resources <path>` / `prepare --resources <path>` phát hiện sai lệch phiên bản vendor trước khi cập nhật tại chỗ (**chỉ Windows**; trả về `PROCESS_CHECK_UNAVAILABLE` trên macOS/Linux).
- `custgrav host --restore` khôi phục bản sao lưu vendor đã xác minh.
- Trên macOS, `custgrav host clone-mac` cô lập việc patch trên một bản sao `.app` riêng để giữ nguyên bundle gốc.

## Tài liệu liên quan

- [Cài đặt Host Desktop](../start/desktop-host.md)
- [Tổng quan hệ thống](overview.md)
- [Mô hình bảo mật](security-model.md)
