# Bắt đầu nhanh

[English](../../start/quickstart.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Hướng dẫn này giúp bạn cài đặt CustGrav từ **npm** (một gói tự chứa biên dịch sẵn) hoặc từ **mã nguồn**, xác minh bản build và chạy thiết lập chỉ với một lệnh.

## Yêu cầu hệ thống

- **Node.js `>= 22.13.0`** (tích hợp sẵn `node:sqlite` cho `@custgrav/hub`)
- **npm `>= 10`** (hỗ trợ `workspaces` khi build từ mã nguồn)
- **Git** (chỉ bắt buộc khi clone từ mã nguồn)

Kiểm tra phiên bản Node trước khi bắt đầu:

```bash
node -v
```

## Cách A: Cài đặt từ npm (Khuyến nghị)

`custgrav` được đóng gói thành **một gói npm tự chứa duy nhất** gồm sẵn sản phẩm runtime (`packages/runtime/dist/` + `manifest.json` SHA-256) và hub (`packages/hub/dist/` đã vendor ESM `@custgrav/kernel`):

```bash
# Cài đặt toàn cục
npm i -g custgrav
custgrav --version

# Tự nhận diện host Antigravity, nạp cấu hình, khởi động lại proxy và tóm tắt kết quả doctor
custgrav up

# Hoặc mở menu chọn số tương tác bất kỳ lúc nào trong terminal:
custgrav menu
```

Chạy nhanh không cần cài toàn cục:

```bash
npx custgrav
```

> **Lưu ý gói biên dịch sẵn:** Trong bản cài từ npm, `custgrav up` bỏ qua bước kiểm tra mtime mã nguồn để tự build và từ chối cờ `--build` với mã lỗi `PREBUILT_PACKAGE`. Khi muốn nâng cấp, hãy chạy `npm i -g custgrav@latest`.

## Cách B: Cài đặt từ mã nguồn

### 1. Clone và cài đặt phụ thuộc

Clone kho mã nguồn và cài từ lockfile gốc duy nhất với lifecycle scripts bị tắt:

```bash
git clone https://github.com/Thanhh2615/CustGrav.git
cd CustGrav
npm ci --ignore-scripts
```

Cả bốn workspace (`@custgrav/kernel`, `@custgrav/runtime`, `@custgrav/hub`, `@custgrav/cli`) dùng chung một cây `node_modules/` ở thư mục gốc.

### 2. Biên dịch workspace

Build protocol kernel và runtime tự chứa (tự động tạo `packages/runtime/dist/overlay.js`, `packages/runtime/dist/build-info.js` tất định cùng `packages/runtime/dist/manifest.json` chứa SHA-256 checksum):

```bash
npm run build
```

Build thêm `@custgrav/hub` (biên dịch TypeScript và vendor ESM `@custgrav/kernel` vào `packages/hub/dist/kernel/`):

```bash
npm run hub:build
```

### 3. Liên kết `custgrav` 1 lần & Áp dụng bằng 1 lệnh

Chạy `npm link --ignore-scripts` một lần để gõ trực tiếp `custgrav` ở mọi nơi thay vì `node packages/cli/bin.mjs`:

```bash
npm link --ignore-scripts
custgrav --version
```

Dùng một lệnh duy nhất để tự kiểm tra/build lại khi mã nguồn mới hơn, tự nhận diện bản cài đặt IDE, Desktop hoặc Zero-Patch, nạp cấu hình, khởi động lại proxy đang chạy và in báo cáo chẩn đoán:

```bash
custgrav up
# Hoặc dùng alias npm khi chưa link:
npm run up
```

Nếu không muốn nhớ bất kỳ cờ nào, chỉ cần gõ `custgrav` trống (hoặc `custgrav menu` / `npm run menu`) trong terminal để mở menu chọn số tương tác (nạp cấu hình, mở Antigravity, mở giao diện web, gán vai trò Orchestrator/Executor, chạy `doctor`).

### 4. Chạy bộ kiểm thử (bản mã nguồn)

```bash
npm test                 # Unit & integration test của kernel + runtime
npm run hub:test         # Bộ test cô lập của hub & Web Console
npm run lint             # ESLint trên packages/{kernel,runtime}
npm run format:check     # Kiểm tra định dạng Prettier
npm run test:integration # Smoke test đầu-cuối proxy -> hub -> upstream
```

## Chẩn đoán chỉ đọc

Bất cứ lúc nào, bạn có thể xác minh mọi module đã biên dịch khớp với `manifest.json` và kiểm tra cấu hình mô hình hiện có mà không ghi sửa tệp nào:

```bash
custgrav doctor
custgrav doctor --json
```

(Nếu chạy từ mã nguồn chưa link, thay `custgrav` bằng `node packages/cli/bin.mjs`.)

## Chọn chế độ triển khai

| Chế độ | Phù hợp khi | Tài liệu tiếp theo |
| --- | --- | --- |
| Patch Host Desktop | Nhúng overlay quản lý mô hình và hook proxy trực tiếp vào Google Antigravity desktop | [Cài đặt Host Desktop](desktop-host.md) |
| Host IDE độc lập | Định tuyến IDE qua cổng proxy loopback cố định mà không cần sửa ASAR | [Cài đặt Host IDE](ide-host.md) |
| IDE Zero-Patch dự phòng | Định tuyến IDE thuần qua `settings.json` và biến môi trường lúc khởi chạy, không sửa file IDE | [Cài đặt Host IDE](ide-host.md#chế-độ-zero-patch-dự-phòng-opt-in) |
| Hub tập trung | Chia sẻ API key, ma trận fallback, lịch sử SQLite và Web Console cho nhiều client | [Hub tập trung & từ xa](remote-hub.md) |

## Miễn trừ trách nhiệm, Bảo mật & Giấy phép

CustGrav là dự án mã nguồn mở độc lập, **không liên kết, không được xác nhận và không được tài trợ bởi** Google LLC, OpenAI hay Anthropic. Việc patch host cục bộ chỉnh sửa tệp ứng dụng đã cài (có thể khôi phục bằng `custgrav host --restore`); luôn tuân thủ Điều khoản dịch vụ (ToS) của Google Antigravity và mọi nhà cung cấp AI upstream.

- Chính sách bảo mật: [SECURITY.md](../../../SECURITY.md)
- Phạm vi giấy phép: Gói gốc / CLI / kernel / runtime theo **Apache-2.0** ([LICENSE](../../../LICENSE)); `packages/hub` (`@custgrav/hub`) theo **MIT** ([packages/hub/LICENSE](../../../packages/hub/LICENSE)). Ghi nhận bên thứ ba: [NOTICE](../../../NOTICE) và [THIRD_PARTY_LICENSES/](../../../THIRD_PARTY_LICENSES/).
