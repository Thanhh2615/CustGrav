# Công cụ MCP

[English](../../reference/mcp-tools.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav cung cấp sẵn hai máy chủ Model Context Protocol (**stdio**) cục bộ xây dựng trên `@modelcontextprotocol/sdk`:

1. **`custgrav-telemetry`** (`packages/cli/mcp/telemetry.mjs`) — kiểm tra trạng thái, thống kê usage và bản đồ định tuyến ở chế độ chỉ đọc.
2. **`custgrav-delegation`** (`packages/cli/mcp/delegation.mjs`) — ủy quyền tác vụ thuần văn bản độc lập cho các mô hình tùy chỉnh đang bật.

Cả hai máy chủ chỉ giao tiếp qua loopback (`127.0.0.1`) với proxy CustGrav cục bộ và **không bao giờ trả về thông tin xác thực API**.

## 1. Telemetry Server (`custgrav-telemetry`)

### Khởi chạy

```bash
custgrav mcp telemetry [--data-dir <path>] [--proxy-port <n>]
# hoặc dùng alias (bản mã nguồn):
npm run telemetry:mcp
```

### Các công cụ cung cấp (chỉ đọc, không nhận tham số)

Mọi công cụ đều đặt `additionalProperties: false` và từ chối nếu truyền bất kỳ khóa tham số nào.

| Công cụ | Annotations | Mô tả |
| --- | --- | --- |
| `byom_status` | `readOnlyHint: true`, `idempotentHint: true` | Trạng thái proxy: chế độ (`standalone`, `desktop-readonly` hoặc `offline`), endpoint, uptime, request đang chạy, chỉ số, circuit breaker và số lượng mô hình đã lưu. |
| `byom_stats` | `readOnlyHint: true`, `idempotentHint: true` | Thống kê usage: tổng hợp token/cache, mô hình gần đây và tối đa 25 request gần nhất đã lọc sạch dữ liệu nhạy cảm. Không trả về nội dung prompt/response hay API key. |
| `byom_routes` | `readOnlyHint: true`, `idempotentHint: true` | Bản đồ định tuyến: danh sách mô hình đã lưu, định dạng giao thức, chuỗi fallback, vai trò gốc và cảnh báo định tuyến. |

## 2. Delegation Server (`custgrav-delegation`)

### Khởi chạy hoặc đăng ký vào IDE

```bash
custgrav mcp delegation [--data-dir <path>]
# hoặc tự động đăng ký dưới khóa "custom-models" trong ~/.gemini/config/mcp_config.json của IDE:
custgrav ide mcp apply
custgrav ide mcp status
custgrav ide mcp restore
```

> **Lưu ý quan trọng:** `custgrav ide mcp apply` đăng ký `packages/cli/mcp/delegation.mjs` dưới khóa JSON **`"custom-models"`** (không phải `"custgrav-delegation"`). Delegation tìm proxy đang chạy bằng cách đọc **`<dataDir>/.ide-proxy/state.json`**, nên **bắt buộc chạy loopback proxy độc lập (`custgrav proxy start`)** — **không** hỗ trợ host Desktop nhúng (`desktop-hook.ts` không tạo `.ide-proxy/state.json`). Delegation chỉ gửi một request **thuần văn bản** độc lập — **không** tạo subagent gốc của IDE và không cấp quyền đọc tệp, chạy terminal hay gọi tool cho mô hình con.

### `list_custom_models`

Trả về một trang tối đa **100** mô hình tùy chỉnh đã lưu và đang bật (không trả API key).

- **Annotations:** `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`
- **Input Schema (`additionalProperties: false`):**

| Thuộc tính | Kiểu | Bắt buộc | Mô tả |
| --- | --- | --- | --- |
| `cursor` | `integer` (`>= 0`) | Không | Giá trị `nextCursor` từ trang trước; bỏ trống cho trang đầu tiên. |

### `delegate_to_model`

Gửi một tác vụ thuần văn bản độc lập tới một mô hình tùy chỉnh đang bật (dùng đúng `name` do `list_custom_models` trả về).

- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: true`
- **Giới hạn cứng:**
  - Tổng `prompt` + `context`: tối đa **`65.536` byte UTF-8**
  - Thời gian chờ tối đa: **`120` giây**
  - Cấm gọi tool: nếu mô hình con trả về `functionCall`, máy chủ báo lỗi ngay mà không thực thi tool nào
- **Input Schema (`additionalProperties: false`):**

| Thuộc tính | Kiểu | Bắt buộc | Mô tả |
| --- | --- | --- | --- |
| `model` | `string` (`minLength: 1`) | Có | Tên mô hình chính xác trả về từ `list_custom_models` |
| `prompt` | `string` (`1..65536`) | Có | Yêu cầu độc lập cho mô hình con thuần văn bản |
| `context` | `string` (`<= 65536`) | Không | Ngữ cảnh văn bản tường minh tùy chọn gửi kèm yêu cầu |

Mọi khóa dư thừa (như URL, API key hoặc định nghĩa tool) đều bị từ chối ngay.

### Ví dụ cấu hình MCP phía Client

```json
{
  "mcpServers": {
    "custgrav-telemetry": {
      "command": "node",
      "args": ["/absolute/path/to/CustGrav/packages/cli/bin.mjs", "mcp", "telemetry"]
    },
    "custom-models": {
      "command": "node",
      "args": ["/absolute/path/to/CustGrav/packages/cli/bin.mjs", "mcp", "delegation"]
    }
  }
}
```

## Tài liệu liên quan

- [Cài đặt Host IDE](../start/ide-host.md)
- [Tham chiếu CLI](cli.md)
- [Mô hình bảo mật](../architecture/security-model.md)
