# Bắt đầu nhanh

[English](../../start/quickstart.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

Hướng dẫn này giúp bạn cài đặt phụ thuộc, biên dịch toàn bộ workspace và xác minh bản build CustGrav sẵn sàng hoạt động.

## Yêu cầu hệ thống

- **Node.js `>= 22.13.0`** (tích hợp sẵn `node:sqlite` cho `@custgrav/hub`)
- **npm `>= 10`** (hỗ trợ `workspaces`)
- **Git** (tùy chọn, khi clone mã nguồn)

Kiểm tra phiên bản Node trước khi bắt đầu:

```bash
node -v
```

## 1. Cài đặt phụ thuộc

Cài từ lockfile gốc duy nhất và tắt lifecycle scripts để tăng an toàn:

```bash
npm ci --ignore-scripts
```

Cả bốn workspace (`@custgrav/kernel`, `@custgrav/runtime`, `@custgrav/hub`, `@custgrav/cli`) dùng chung một cây `node_modules/` ở thư mục gốc.

## 2. Biên dịch workspace

Build protocol kernel và runtime tự chứa (tự động tạo `packages/runtime/dist/overlay.js` cùng `packages/runtime/dist/manifest.json` chứa SHA-256 checksum):

```bash
npm run build
```

Nếu bạn dùng hub định tuyến tập trung hoặc Web Console, build thêm `@custgrav/hub`:

```bash
npm run hub:build
```

## 3. Chạy chẩn đoán chỉ đọc

Xác minh mọi module đã biên dịch khớp với `manifest.json` và kiểm tra cấu hình mô hình hiện có mà không ghi sửa tệp nào:

```bash
node packages/cli/bin.mjs doctor
```

Xuất định dạng JSON cho automation:

```bash
node packages/cli/bin.mjs doctor --json
```

## 4. Liên kết lệnh `custgrav` (tùy chọn)

Nếu muốn gõ trực tiếp `custgrav` thay vì `node packages/cli/bin.mjs`:

```bash
npm link --ignore-scripts
custgrav --version
```

## 5. Chạy bộ kiểm thử

```bash
npm test                 # Unit & integration test của kernel + runtime
npm run hub:test         # Bộ test cô lập của hub & Web Console
npm run test:integration # Smoke test đầu-cuối proxy -> hub -> upstream
```

## Chọn chế độ triển khai

| Chế độ | Phù hợp khi | Tài liệu tiếp theo |
| --- | --- | --- |
| Patch Host Desktop | Nhúng overlay quản lý mô hình và hook proxy trực tiếp vào Google Antigravity desktop | [Cài đặt Host Desktop](desktop-host.md) |
| Host IDE độc lập | Định tuyến IDE qua cổng proxy loopback cố định mà không cần sửa ASAR | [Cài đặt Host IDE](ide-host.md) |
| Hub tập trung | Chia sẻ API key, ma trận fallback, lịch sử SQLite và Web Console cho nhiều client | [Hub tập trung & từ xa](remote-hub.md) |
