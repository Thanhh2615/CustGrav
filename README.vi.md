<p align="center">
  <img src="assets/custgrav-logo.png" width="128" height="128" alt="Logo CustGrav" style="border-radius: 24px;">
</p>

<h1 align="center">CustGrav</h1>

<p align="center">
  <strong>Proxy Model AI Tùy Biến, Multi-Provider Gateway &amp; Trình Quản Lý Model cho Antigravity</strong><br>
  Kết nối OpenAI, Anthropic, Gemini, OpenRouter, Cloudflare Workers AI và LLM cục bộ trực tiếp vào Antigravity Desktop &amp; Antigravity IDE.
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>Tiếng Việt</strong>
</p>

<p align="center">
  <a href="#bắt-đầu-nhanh"><strong>Bắt đầu nhanh</strong></a> ·
  <a href="#tính-năng-cốt-lõi">Tính năng</a> ·
  <a href="#kiến-trúc">Kiến trúc</a> ·
  <a href="#công-cụ-cli--mcp">CLI &amp; MCP</a> ·
  <a href="#web-gateway-tùy-chọn">Gateway</a> ·
  <a href="#tài-liệu">Tài liệu</a>
</p>

---

**CustGrav** là proxy chuyển đổi giao thức cục bộ, trình quản lý model và web gateway tùy chọn viết bằng TypeScript dành cho Antigravity Desktop và Antigravity IDE. Bạn có thể thêm các nhà cung cấp API bên ngoài hoặc server chạy model nội bộ song song với model mặc định, quản lý ngay trong Settings hoặc qua terminal (`models:cli`), và theo dõi hiệu năng/token qua máy chủ MCP tích hợp.

> [!IMPORTANT]
> **Desktop và IDE:** Bản Antigravity Desktop dùng bộ cài `scripts/deploy.mjs` có sao lưu theo phiên bản và tự rollback khi lỗi. Bản Antigravity IDE (nền VS Code) dùng bộ adapter cấu hình có thể hoàn tác (`scripts/ide.mjs`) kèm proxy độc lập. Xem [docs/compatibility.md](docs/compatibility.md) trước khi cài.

> [!WARNING]
> **Lưu ý Điều khoản Dịch vụ:** CustGrav là công cụ cộng đồng độc lập, không liên kết hay được Google bảo trợ. Công cụ định tuyến lưu lượng Cloud Code cục bộ để nạp model tùy biến và chuyển tiếp yêu cầu tới provider bên ngoài. Hãy cân nhắc điều khoản sử dụng hiện hành của Antigravity và tự chịu trách nhiệm khi sử dụng.

---

## Tính năng cốt lõi

| Phân hệ | Khả năng của CustGrav |
| --- | --- |
| **Protocol Translators** | Dịch hai chiều giao thức Gemini của Antigravity sang **OpenAI Chat Completions**, **OpenAI Responses API**, **Anthropic Messages** và **Gemini-compatible** (hỗ trợ streaming, tool calling, prompt cache key affinity, vision/ảnh). |
| **Reasoning &amp; Sanitization** | Giữ mạch reasoning nhiều lượt, định tuyến effort, làm sạch thought signature (`thoughtSignatureSanitizer.ts`) và chuẩn hóa payload AICode Mendel. |
| **Độ bền &amp; Bảo mật** | Circuit breaker theo từng model với probe permit, retry &amp; fallback chain, bảo vệ loopback (`loopbackSecurity.ts`), lưu trữ khóa file nguyên tử và mã hóa credential bằng OS keychain / AES-256-GCM. |
| **Subagent &amp; Role Routing** | Định tuyến cô lập cho `invoke_subagent` (hỗ trợ `/btw` và hội thoại fork), tùy chọn đăng ký vai trò Orchestrator/Executor (`nativeRoles`) và ủy quyền qua MCP. |
| **Discovery &amp; Diagnostics** | Quét catalog từ provider, tự phát hiện server local (Ollama, LM Studio, vLLM, llama.cpp), probe kiểm thử sinh văn bản và thống kê độ trễ/token. |
| **CLI &amp; MCP Servers** | Quản lý model qua CLI (`models:cli`), chẩn đoán (`doctor`), MCP theo dõi telemetry (`telemetry:mcp`) và MCP ủy quyền model (`model:mcp`). |
| **Web Gateway tùy chọn** | Gateway chạy độc lập kèm giao diện web, lịch sử request/session, replay, fallback và ước tính chi phí. |

---

## Kiến trúc

```mermaid
flowchart LR
    Client["Antigravity Desktop / IDE"] --> Proxy["CustGrav Local Proxy"]
    Proxy --> Translators["Translators &amp; Sanitizers<br/>(OpenAI Chat/Responses · Anthropic · Gemini)"]
    Proxy --> Native["Model Google gốc (Passthrough)"]
    Translators --> Cloud["API đám mây<br/>(OpenAI · Anthropic · OpenRouter · Workers AI)"]
    Translators --> Local["Server cục bộ<br/>(Ollama · LM Studio · vLLM · llama.cpp)"]
    Proxy --> Gateway["CustGrav Gateway (tùy chọn)"]
    Gateway --> Cloud
    Gateway --> Local
    Dashboard["Web Dashboard &amp; Lịch sử"] --- Gateway
    Tools["CLI (models:cli) &amp; MCP (telemetry:mcp)"] -.-> Proxy
```

---

## Bắt đầu nhanh

### Yêu cầu
- **Node.js 22.13+** và **Git**
- **Antigravity Desktop** hoặc **Antigravity IDE**

### 1. Clone &amp; Build

```sh
git clone https://github.com/Thanhh2615/CustGrav.git
cd CustGrav
npm ci --ignore-scripts
npm run build
```

### 2. Cài cho Antigravity Desktop

Đóng hoàn toàn Antigravity và language server trước khi chạy:

```sh
node scripts/deploy.mjs --check
node scripts/deploy.mjs
```

Nếu không tự tìm thấy thư mục cài đặt, truyền thêm `--resources "/path/to/Antigravity/resources"`.

### 3. Cài cho Antigravity IDE

```sh
npm run ide:check -- --resources "/path/to/Antigravity IDE/resources"
npm run ide:apply -- --resources "/path/to/Antigravity IDE/resources"
npm run proxy:start -- --open
npm run ide:launch -- --resources "/path/to/Antigravity IDE/resources"
```

---

## Công cụ CLI &amp; MCP

| Lệnh | Chức năng |
| --- | --- |
| `npm run doctor` | Kiểm tra bản build, file cấu hình model và dịch vụ cục bộ (hỗ trợ `--json`) |
| `npm run models:cli` | Xem, bật/tắt và quản lý custom model ngay trên terminal |
| `npm run telemetry:mcp` | Chạy MCP server cung cấp chẩn đoán proxy và tổng quan token |
| `npm run model:mcp` | Chạy MCP server ủy quyền tác vụ cho custom model |
| `npm run workers-ai:setup -- wizard` | Trình hướng dẫn cấu hình Cloudflare Workers AI |
| `npm run patch:check` / `npm run patch:restore` | Kiểm tra tương thích hoặc khôi phục bản sao lưu gốc |
| `npm run update:check` / `npm run update:prepare` | Kiểm tra và chuẩn bị an toàn trước khi cập nhật Antigravity |
| `npm run proxy:start` / `proxy:stop` / `proxy:status` | Điều khiển tiến trình proxy nền |

---

## Web Gateway tùy chọn

```sh
npm run gateway:install
npm run gateway:build
npm run gateway -- setup --non-interactive
npm run gateway -- start
```

Mở **http://127.0.0.1:51001** để quản lý provider và alias model, sau đó kết nối Desktop tới `http://127.0.0.1:51000` bằng token sinh ra khi setup. Xem chi tiết tại [gateway/README.md](gateway/README.md).

---

## Bảo mật &amp; Lưu trữ

- **Model Store an toàn:** Lưu tại `~/.gemini/antigravity/custom_models.json` với khóa file ngăn xung đột ghi đồng thời.
- **Mã hóa Credential:** API key, custom header, gateway token và OAuth credential được mã hóa qua OS keychain hoặc AES-256-GCM (`~/.gemini/antigravity/.model-credentials-key`).
- **Export không lộ khóa:** Xuất cấu hình tự động loại bỏ toàn bộ secret để chia sẻ an toàn.

---

## Tài liệu

- [docs/configuration.md](docs/configuration.md) — Cấu hình model, reasoning, compaction và credential
- [docs/providers.md](docs/providers.md) — Danh sách provider, discovery và fallback chain
- [docs/ide.md](docs/ide.md) — Tích hợp Antigravity IDE và MCP delegation
- [docs/compatibility.md](docs/compatibility.md) — Tương thích phiên bản, backup và khắc phục sự cố
- [docs/workers-ai-setup.md](docs/workers-ai-setup.md) — Thiết lập Cloudflare Workers AI
- [gateway/README.md](gateway/README.md) — Hướng dẫn Gateway và truy cập từ xa
- [CHANGELOG.md](CHANGELOG.md) — Lịch sử phiên bản

---

## Giấy phép

Phát hành theo **[Apache License 2.0](LICENSE)**. Các thành phần gateway bên thứ ba giữ nguyên [giấy phép MIT](gateway/LICENSE.upstream) và ghi nhận nguồn tại [gateway/UPSTREAM.md](gateway/UPSTREAM.md).
