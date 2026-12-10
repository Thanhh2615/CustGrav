<p align="center">
  <img src="brand/logo.png" alt="Logo CustGrav" width="96" height="96">
</p>

<h1 align="center">CustGrav</h1>

<p align="center">
  <strong>Proxy giao thức đa nhà cung cấp, hub định tuyến và trình quản lý host desktop/IDE độc lập cho Google Antigravity.</strong>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>Tiếng Việt</strong> · <a href="docs/vi/index.md">Tài liệu</a> · <a href="CHANGELOG.md">Nhật ký thay đổi</a> · <a href="SECURITY.md">Bảo mật</a>
</p>

<p align="center">
  <code>Node &gt;= 22.13</code> · <code>npm workspaces</code> · <code>Apache-2.0 (Hub: MIT)</code> · <code>v2.0.0</code>
</p>

---

CustGrav kết nối **OpenAI Chat Completions**, **OpenAI Responses**, **Anthropic Messages**, **Google Cloud Code / Gemini**, **Ollama**, **Cloudflare Workers AI**, **OpenRouter** và các endpoint tương thích OpenAI/Anthropic vào client Google Antigravity với không có telemetry bên thứ ba. Dự án được phát hành dưới dạng **một gói npm `custgrav` tự chứa duy nhất** kèm sẵn các bundle runtime và hub đã biên dịch (`@custgrav/kernel` không có phụ thuộc runtime bên ngoài).

## Kiến trúc tổng quan

CustGrav v2 được tổ chức dưới dạng monorepo `npm` workspace gồm 4 package với hướng phụ thuộc một chiều chặt chẽ:

```mermaid
flowchart LR
  CLI["@custgrav/cli<br/>CLI thống nhất, patcher &amp; MCP"] --> RT["@custgrav/runtime<br/>Proxy engine, vault, fleet &amp; overlay"]
  CLI --> HUB["@custgrav/hub<br/>Hub định tuyến HTTP &amp; Web Console"]
  RT --> K["@custgrav/kernel<br/>Codec thuần, capability &amp; compat cache"]
  HUB --> K
```

| Workspace | Vai trò | Sản phẩm build | Giấy phép |
| --- | --- | --- | --- |
| [`packages/kernel`](packages/kernel/package.json) | Codec giao thức thuần (không I/O), nhận diện năng lực mô hình, ánh xạ mức reasoning effort, làm sạch chữ ký tư duy, chuẩn hóa usage và LRU compat cache hậu-2xx | Song song ESM + CJS (`strict: true`) | Apache-2.0 |
| [`packages/runtime`](packages/runtime/package.json) | Proxy wire Gemini nội bộ, circuit breaker, chuyển mạch cụm tài khoản Google, kho lưu cấu hình mã hóa, overlay giao diện chạy trong sandbox và hook host | `packages/runtime/dist/` tự chứa + `manifest.json` SHA-256 | Apache-2.0 |
| [`packages/hub`](packages/hub/package.json) | Hub định tuyến đa nhà cung cấp có xác thực, lịch sử request/session bằng SQLite, replay, thống kê chi phí và Web Console mô-đun hóa | `packages/hub/dist/` tự chứa (vendor ESM kernel) + `packages/hub/console/` | MIT |
| [`packages/cli`](packages/cli/package.json) | Bộ điều phối lệnh `custgrav` duy nhất, trình patch ASAR dạng giao dịch, cấu hình IDE, chẩn đoán và máy chủ MCP stdio | `packages/cli/bin.mjs` | Apache-2.0 |

## Tính năng nổi bật

- **CLI thân thiện & Giao diện thao tác nhanh:** Chạy đúng 1 lệnh `custgrav up` để tự nhận diện host IDE/Desktop, nạp cấu hình, khởi động lại proxy và chạy `doctor` (tự kiểm tra build cũ khi chạy từ mã nguồn), hoặc gõ `custgrav` / `custgrav menu` để mở menu chọn số tương tác. Ngay trong **Settings → Models & Usage** hỗ trợ nút **Restart** nhanh, tooltip chú thích rõ ràng, nút bấm 1 chạm `Sync` / `Orchestrator` / `Executor` / `Swarm` kèm nhãn `Swarm` trên từng dòng, kiểm thử nội tuyến và kiểm tra cập nhật opt-in.
- **Tổng hợp vai trò bản địa & Gợi ý Swarm:** Hợp nhất các mô hình tùy chỉnh đã đăng ký vào bộ chọn vai trò gốc của cả Cloud Code (`listExperiments`) lẫn AICode Mendel (`:fetchConfig`) theo catalog thực tế; hỗ trợ opt-in `swarmSuggestedModels` (chỉ trộn bổ sung vào cờ `native-swarm-suggested-models` đã tồn tại từ upstream và giữ nguyên selector `/swarm` tường minh) cùng `swarmDefaultWorkerModel`, tùy biến sâu qua `orchestrator_roles_config.json`, cờ CLI `--swarm-models` và hộp thoại **Roles & Swarm** gồm 4 tab (**Models**, **Swarm**, **Advanced**, **Preview**).
- **Phát hiện Thinking Effort 3 lớp & Dịch đa giao thức:** Hỗ trợ đầy đủ OpenAI Chat Completions, OpenAI Responses (kèm bộ bảo vệ mức reasoning cho tác vụ nền), Anthropic Messages (`output_config.effort`, adaptive thinking, prompt caching, PDF/ảnh), Ollama và **Codex CLI local OAuth (`codex-local`)**, tự động suy diễn và loại bỏ các mức effort trùng nhau theo wire thực tế mà không fix cứng model.
- **Vệ sinh reasoning & chữ ký tư duy:** Phát lại `thinking` / `redacted_thinking` có chữ ký hợp lệ, gom `signature_delta` theo block index có giới hạn, lọc thẻ `<think>` nội tuyến chưa ký và tách riêng mức effort cho tác vụ compaction.
- **Bền bỉ & bảo mật mặc định:** Circuit breaker theo từng mô hình, chuỗi retry/fallback, giải nén stream/lỗi có giới hạn dung lượng, kiểm tra host/origin loopback, mã hóa API key (`crypto-store`), kiểm soát chặt đường dẫn/symlink/MIME cho `file://`, lọc bí mật trong log, mặc định ẩn `#token=` trên CLI (truyền `--show-token` nếu cần) và webhook chống SSRF ghim IP DNS.
- **Tích hợp host dạng giao dịch & Zero-Patch dự phòng:** Kiểm tra SHA-256 của `packages/runtime/dist/manifest.json` trước khi patch, giữ bản sao lưu khôi phục ngoài thư mục cài đặt tại `CUSTGRAV_STATE_DIR`, hỗ trợ nhân bản `.app` trên macOS và chế độ IDE Zero-Patch opt-in (`custgrav zero-patch`).
- **Web Console mô-đun hóa:** Quản lý API key nhà cung cấp, ma trận bí danh mô hình, reasoning effort, chuỗi failover, log SSE trực tiếp, replay lịch sử SQLite và ước tính chi phí tại chỗ mà không tải font từ CDN bên ngoài, dùng Chart.js `v4.4.7` đóng gói sẵn (icon SVG nhà cung cấp tùy chọn được ghim phiên bản `simple-icons@16.40.0` kèm `referrerpolicy="no-referrer"`).
- **Máy chủ MCP tích hợp:** Cung cấp `custgrav mcp telemetry` (chỉ số proxy và usage) cùng `custgrav mcp delegation` (`list_custom_models`, `delegate_to_model`).

## Bắt đầu nhanh

Yêu cầu **Node.js `>= 22.13.0`**.

### Cách A: Cài đặt từ npm (Khuyến nghị)

```bash
# Cài toàn cục dưới dạng một gói tự chứa duy nhất
npm i -g custgrav

# Tự nhận diện host Antigravity, nạp cấu hình, khởi động lại proxy và chạy chẩn đoán
custgrav up

# Hoặc mở menu chọn số tương tác bất kỳ lúc nào trong terminal
custgrav menu
# (hoặc chạy nhanh không cần cài toàn cục qua `npx custgrav`)
npx custgrav
```

### Cách B: Cài đặt từ mã nguồn

```bash
# 1. Clone kho mã nguồn
git clone https://github.com/Thanhh2615/CustGrav.git
cd CustGrav

# 2. Cài đặt phụ thuộc workspace với lifecycle scripts bị tắt
npm ci --ignore-scripts

# 3. Biên dịch kernel, runtime tự chứa (+ manifest.json) và hub
npm run build
npm run hub:build

# 4. Chạy thiết lập 1 lệnh (hoặc liên kết toàn cục bằng `npm link --ignore-scripts`)
npm run up
```

Chế độ chuyên biệt:
- **Host ứng dụng Desktop:** `custgrav host --check`, sau đó đóng ứng dụng và chạy `custgrav host` (hoặc `custgrav up --mode desktop --launch`) ([hướng dẫn](docs/vi/start/desktop-host.md)).
- **Host IDE:** `custgrav up --mode ide --launch` (hoặc `custgrav ide apply` + `custgrav proxy restart`, cùng chế độ `custgrav zero-patch`) ([hướng dẫn](docs/vi/start/ide-host.md)).
- **Hub tập trung + Web Console:** `custgrav hub start` hoặc `custgrav hub start --foreground` ([hướng dẫn](docs/vi/start/remote-hub.md)).

## Kiểm chứng

```bash
npm test                 # Bộ test Vitest (@custgrav/kernel + @custgrav/runtime)
npm run hub:test         # Bộ test Node độc lập (@custgrav/hub)
npm run lint             # ESLint trên packages/{kernel,runtime}
npm run format:check     # Kiểm tra định dạng Prettier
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

## Tuyên bố miễn trừ trách nhiệm

CustGrav là một **dự án mã nguồn mở độc lập**, **không liên kết, không được xác nhận và không được tài trợ bởi** Google LLC, OpenAI hay Anthropic. Mọi tên sản phẩm, logo và nhãn hiệu đều thuộc sở hữu của chủ sở hữu tương ứng.

- **Rủi ro khi patch host cục bộ:** Chế độ Desktop chỉnh sửa gói `app.asar` đã cài trên máy của bạn (có thể làm mất hiệu lực chữ ký số cho tới khi khôi phục bằng `custgrav host --restore` hoặc cô lập qua `custgrav host clone-mac` trên macOS). Hãy dùng chế độ IDE độc lập hoặc Zero-Patch nếu bạn không muốn sửa tệp archive của ứng dụng desktop.
- **Điều khoản dịch vụ (ToS) của nhà cung cấp:** Bạn tự chịu trách nhiệm tuân thủ Điều khoản dịch vụ, chính sách sử dụng hợp lệ, hạn mức quota và điều khoản thanh toán của Google Antigravity cũng như mọi nhà cung cấp AI hoặc phiên OAuth mà bạn kết nối.

## Bảo mật & Báo cáo lỗ hổng

Xem [SECURITY.md](SECURITY.md) để biết các phiên bản được hỗ trợ, ranh giới tin cậy và hướng dẫn báo cáo riêng tư qua GitHub Security Advisories.

## Ghi nhận & Cảm ơn

Chân thành cảm ơn các tác giả mã nguồn mở đã xây dựng kiến trúc nền tảng và truyền cảm hứng để **CustGrav** được phát triển:

- **[vahapogut/antigravity-add-model](https://github.com/vahapogut/antigravity-add-model)** của tác giả **[Abdulvahap Ogut (`@vahapogut`)](https://github.com/vahapogut)** *([Apache License 2.0](https://github.com/vahapogut/antigravity-add-model/blob/main/LICENSE))* — CustGrav là một dự án phái sinh độc lập, được xây dựng dựa trên kiến trúc proxy-patch gốc của `vahapogut/antigravity-add-model` (proxy cục bộ chặn Cloud Code API nội bộ, điểm ghép host tối thiểu và tích hợp nhà cung cấp LLM tùy chỉnh/cục bộ). Chân thành cảm ơn tác giả gốc và các cộng tác viên đã tiên phong thiết kế ban đầu và chia sẻ cho cộng đồng. Tuân thủ **Điều 4 giấy phép Apache-2.0**, kho mã nguồn này giữ nguyên bản sao [Apache-2.0](LICENSE), ghi nhận đầy đủ nguồn gốc và liệt kê các thay đổi trọng yếu (tái cấu trúc monorepo v2 gồm 4 workspace, CLI `custgrav` hợp nhất, gia cố bảo mật, shared protocol kernel, tích hợp hub, nâng cấp UI vai trò/effort và tài liệu song ngữ) tại [NOTICE](NOTICE) và [CHANGELOG.md](CHANGELOG.md). CustGrav không trực thuộc và không được xác nhận bởi tác giả gốc.
- **[12errh/antigravity-proxy](https://github.com/12errh/antigravity-proxy)** *(MIT License)* — Một số module định tuyến HTTP hub, quét provider, dashboard, lịch sử và bảng giá trong `packages/hub` được tùy biến từ dự án nguồn này.
- **[Chart.js](https://github.com/chartjs/Chart.js)** v4.4.7 *(MIT License)* — Thư viện biểu đồ phân tích đi kèm trong Web Console.

## Giấy phép & Ghi nhận

- Gói gốc, `@custgrav/kernel`, `@custgrav/runtime` và `@custgrav/cli`: **Apache License 2.0** ([LICENSE](LICENSE)).
- `@custgrav/hub` (`packages/hub/`): **MIT License** ([packages/hub/LICENSE](packages/hub/LICENSE)).
- Đầy đủ thông tin ghi nhận dự án gốc, thành phần bên thứ ba và toàn văn giấy phép MIT đi kèm: [NOTICE](NOTICE) và [THIRD_PARTY_LICENSES/](THIRD_PARTY_LICENSES/).
