<p align="center">
  <img src="brand/logo.png" alt="Logo CustGrav" width="96" height="96">
</p>

<h1 align="center">CustGrav</h1>

<p align="center">
  <strong>Proxy giao thức đa nhà cung cấp, hub định tuyến và trình quản lý host desktop/IDE độc lập cho Google Antigravity.</strong>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>Tiếng Việt</strong> · <a href="docs/vi/index.md">Tài liệu</a> · <a href="CHANGELOG.md">Nhật ký thay đổi</a>
</p>

<p align="center">
  <code>Node &gt;= 22.13</code> · <code>npm workspaces</code> · <code>Apache-2.0</code> · <code>v2.0.0</code>
</p>

---

CustGrav kết nối **OpenAI Chat Completions**, **OpenAI Responses**, **Anthropic Messages**, **Google Cloud Code / Gemini**, **Ollama**, **Cloudflare Workers AI**, **OpenRouter** và các endpoint tương thích OpenAI/Anthropic vào client Google Antigravity — không gửi telemetry bên thứ ba và không thêm phụ thuộc runtime ngoài lockfile workspace duy nhất.

## Kiến trúc tổng quan

CustGrav v2 được tổ chức dưới dạng monorepo `npm` workspace gồm 4 package với hướng phụ thuộc một chiều chặt chẽ:

```mermaid
flowchart LR
  CLI["@custgrav/cli<br/>CLI thống nhất, patcher &amp; MCP"] --> RT["@custgrav/runtime<br/>Proxy engine, vault, fleet &amp; overlay"]
  CLI --> HUB["@custgrav/hub<br/>Hub định tuyến HTTP &amp; Web Console"]
  RT --> K["@custgrav/kernel<br/>Codec thuần, capability &amp; compat cache"]
  HUB --> K
```

| Workspace | Vai trò | Sản phẩm build |
| --- | --- | --- |
| [`packages/kernel`](packages/kernel/package.json) | Codec giao thức thuần (không I/O), nhận diện năng lực mô hình, ánh xạ mức reasoning effort, làm sạch chữ ký tư duy, chuẩn hóa usage và LRU compat cache hậu-2xx | Song song ESM + CJS (`strict: true`) |
| [`packages/runtime`](packages/runtime/package.json) | Proxy wire Gemini nội bộ, circuit breaker, chuyển mạch cụm tài khoản Google, kho lưu cấu hình mã hóa, overlay giao diện chạy trong sandbox và hook host | `packages/runtime/dist/` tự chứa + `manifest.json` SHA-256 |
| [`packages/hub`](packages/hub/package.json) | Hub định tuyến đa nhà cung cấp có xác thực, lịch sử request/session bằng SQLite, replay, thống kê chi phí và Web Console mô-đun hóa hoạt động offline | `packages/hub/dist/` + `packages/hub/console/` |
| [`packages/cli`](packages/cli/package.json) | Bộ điều phối lệnh `custgrav` duy nhất, trình patch ASAR dạng giao dịch, cấu hình IDE, chẩn đoán và máy chủ MCP stdio | `packages/cli/bin.mjs` |

## Tính năng nổi bật

- **Dịch giao thức đa chiều:** Hỗ trợ đầy đủ streaming SSE và JSON giữa Gemini/Cloud Code, OpenAI Chat Completions, OpenAI Responses, Anthropic Messages (adaptive thinking, `output_config.effort`, prompt caching, khối PDF/ảnh) và Ollama.
- **Vệ sinh reasoning & chữ ký tư duy:** Phát lại `thinking` / `redacted_thinking` có chữ ký hợp lệ, gom `signature_delta` theo block index có giới hạn, lọc thẻ `<think>` nội tuyến chưa ký và tách riêng mức effort cho tác vụ compaction.
- **Bền bỉ & bảo mật mặc định:** Circuit breaker theo từng mô hình, chuỗi retry/fallback, giải nén stream/lỗi có giới hạn dung lượng, kiểm tra host/origin loopback, mã hóa API key (`crypto-store`) và webhook chống SSRF ghim IP DNS.
- **Tích hợp host dạng giao dịch (transactional):** Kiểm tra SHA-256 của `packages/runtime/dist/manifest.json` trước khi patch, giữ bản sao lưu khôi phục ngoài thư mục cài đặt tại `CUSTGRAV_STATE_DIR`, hỗ trợ nhân bản `.app` trên macOS và từ chối symlink/path traversal.
- **Web Console mô-đun hóa offline-first:** Quản lý API key nhà cung cấp, ma trận bí danh mô hình, reasoning effort, chuỗi failover, log SSE trực tiếp, replay lịch sử SQLite và ước tính chi phí tại chỗ mà không tải font từ CDN bên ngoài.
- **Máy chủ MCP tích hợp:** Cung cấp `custgrav mcp telemetry` (chỉ số proxy và usage) cùng `custgrav mcp delegation` (`list_custom_models`, `delegate_to_model`).

## Bắt đầu nhanh

```bash
# 1. Cài đặt phụ thuộc workspace (yêu cầu Node.js >= 22.13)
npm ci --ignore-scripts

# 2. Build kernel, runtime tự chứa (+ manifest.json) và hub định tuyến
npm run build
npm run hub:build

# 3. Xem danh sách lệnh CLI và chạy chẩn đoán chỉ đọc
node packages/cli/bin.mjs --help
node packages/cli/bin.mjs doctor
```

Bước tiếp theo:
- **Host ứng dụng Desktop:** `node packages/cli/bin.mjs host --check`, sau đó đóng ứng dụng và chạy `node packages/cli/bin.mjs host` ([hướng dẫn](docs/vi/start/desktop-host.md)).
- **Host IDE:** `node packages/cli/bin.mjs ide apply` và `node packages/cli/bin.mjs proxy start` ([hướng dẫn](docs/vi/start/ide-host.md)).
- **Hub tập trung + Web Console:** `node packages/cli/bin.mjs hub start --foreground` ([hướng dẫn](docs/vi/start/remote-hub.md)).

## Kiểm chứng

```bash
npm test                 # Bộ test Vitest (@custgrav/kernel + @custgrav/runtime)
npm run hub:test         # Bộ test Node độc lập (@custgrav/hub)
npm run lint             # ESLint trên packages/{kernel,runtime}
npm run test:integration # Smoke test đầu-cuối proxy -> hub -> provider
```

## Trung tâm tài liệu

| Mục | Tiếng Việt | English |
| --- | --- | --- |
| Bắt đầu | [docs/vi/index.md](docs/vi/index.md) · [Bắt đầu nhanh](docs/vi/start/quickstart.md) | [docs/index.md](docs/index.md) · [Quickstart](docs/start/quickstart.md) |
| Cài đặt host | [Desktop](docs/vi/start/desktop-host.md) · [IDE](docs/vi/start/ide-host.md) · [Hub từ xa](docs/vi/start/remote-hub.md) | [Desktop](docs/start/desktop-host.md) · [IDE](docs/start/ide-host.md) · [Remote Hub](docs/start/remote-hub.md) |
| Hướng dẫn tác vụ | [Nhà cung cấp](docs/vi/guides/providers-and-models.md) · [Reasoning & Cache](docs/vi/guides/reasoning-and-cache.md) · [Google Fleet](docs/vi/guides/google-fleet.md) · [Workers AI](docs/vi/guides/workers-ai.md) · [Nâng cấp lên v2](docs/vi/guides/upgrading-to-v2.md) | [Providers](docs/guides/providers-and-models.md) · [Reasoning & Cache](docs/guides/reasoning-and-cache.md) · [Google Fleet](docs/guides/google-fleet.md) · [Workers AI](docs/guides/workers-ai.md) · [Upgrading to v2](docs/guides/upgrading-to-v2.md) |
| Kiến trúc | [Tổng quan](docs/vi/architecture/overview.md) · [Giao thức wire](docs/vi/architecture/wire-protocols.md) · [Điểm ghép host](docs/vi/architecture/host-injection-seam.md) · [Bảo mật](docs/vi/architecture/security-model.md) | [Overview](docs/architecture/overview.md) · [Wire Protocols](docs/architecture/wire-protocols.md) · [Host Seam](docs/architecture/host-injection-seam.md) · [Security](docs/architecture/security-model.md) |
| Tham chiếu | [CLI](docs/vi/reference/cli.md) · [Schema cấu hình](docs/vi/reference/config-schema.md) · [Công cụ MCP](docs/vi/reference/mcp-tools.md) · [Tương thích](docs/vi/reference/compatibility-matrix.md) | [CLI](docs/reference/cli.md) · [Config Schema](docs/reference/config-schema.md) · [MCP Tools](docs/reference/mcp-tools.md) · [Compatibility](docs/reference/compatibility-matrix.md) |

## Giấy phép & Ghi nhận

Phát hành theo **Apache License 2.0** ([LICENSE](LICENSE)). Thông tin ghi nhận thành phần bên thứ ba và toàn văn giấy phép MIT đi kèm nằm trong [NOTICE](NOTICE) và thư mục `THIRD_PARTY_LICENSES/`.
