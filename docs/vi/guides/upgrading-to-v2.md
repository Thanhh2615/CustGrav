# Nâng cấp lên v2.0.0

[English](../../guides/upgrading-to-v2.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav v2.0.0 là bản phát hành tái cấu trúc cắt sạch (clean-break). Tệp cấu hình mô hình hiện có tại `~/.gemini/antigravity/custom_models.json` vẫn tương thích, trong khi thư mục trạng thái trình cài đặt, điểm vào CLI và các namespace runtime nội bộ đã được thống nhất dưới tên `custgrav`.

## Tóm tắt các thay đổi không tương thích ngược

| Hạng mục | v1.x | v2.0.0 |
| --- | --- | --- |
| Node.js tối thiểu | 20 / 22 | **22.13.0+** |
| Cấu trúc kho mã nguồn | Cây mã nguồn phẳng + thư mục gateway lồng bên trong | 4 workspace: `packages/{kernel,runtime,hub,cli}` |
| Lockfile | Lockfile gốc và lockfile gateway tách rời | Một `package-lock.json` duy nhất ở gốc |
| Đầu ra build runtime | Thư mục build gốc + danh sách tệp tĩnh | `packages/runtime/dist/` + `manifest.json` SHA-256 |
| Điểm vào CLI | Các script rời & wrapper theo từng hệ điều hành | `custgrav` (`packages/cli/bin.mjs`) |
| Ghi đè thư mục trạng thái | Biến môi trường addon cũ | `CUSTGRAV_STATE_DIR` |
| Thư mục trạng thái mặc định | Thư mục mang tiền tố vendor cũ | `custgrav` (trong thư mục local state/app-data của HĐH) |
| Thư mục module trong ASAR đã patch | `dist/modelPatch/` | `dist/custgrav/` |
| Miền khóa OpenAI prompt cache | Namespace v1 | `custgrav:openai-prompt-cache-key:v2` |
| Khóa token trình duyệt độc lập | Khóa `sessionStorage` cũ | `custgrav-session-token` |
| Tài nguyên Web Console | Tệp nguyên khối `dashboard/index.html` | Dạng module `packages/hub/console/` (`index.html`, `console.css`, `js/*.js`) |

## Hướng dẫn nâng cấp từng bước

### 1. Khôi phục bản patch Desktop v1 trước

Trước khi pull hoặc cài đặt v2, hãy khôi phục bản cài đặt Google Antigravity desktop bằng bản checkout **v1** để archive host trở về nguyên trạng vendor. (v2 không tự động đọc thư mục sao lưu của v1.)

### 2. Cập nhật Node.js và cài đặt phụ thuộc workspace

Đảm bảo `node -v` hiển thị từ `v22.13.0` trở lên, sau đó chạy:

```bash
npm ci --ignore-scripts
npm run build
npm run hub:build
```

### 3. Cập nhật biến môi trường & script tự động hóa

- Thay mọi biến ghi đè thư mục trạng thái cũ bằng `CUSTGRAV_STATE_DIR`.
- Thay các lệnh gọi script trực tiếp hoặc shell wrapper bằng `custgrav <command>` (hoặc các alias `npm run ...` liệt kê tại [Tham chiếu CLI](../reference/cli.md)).
- Nếu bạn đã đăng ký MCP server ủy quyền cho IDE ở v1, chạy lại `node packages/cli/bin.mjs ide mcp apply` để IDE trỏ tới `packages/cli/mcp/delegation.mjs`.

### 4. Áp dụng lại tích hợp Host

Với host Desktop:

```bash
node packages/cli/bin.mjs host --check
# Đóng Google Antigravity, sau đó chạy:
node packages/cli/bin.mjs host
```

Với host IDE:

```bash
node packages/cli/bin.mjs ide apply
node packages/cli/bin.mjs proxy start
```

### 5. Xác minh bằng Doctor

```bash
node packages/cli/bin.mjs doctor
```

Đảm bảo mục `build` báo toàn bộ module khớp checksum trong `manifest.json`.
