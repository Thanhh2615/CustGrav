# Ma trận tương thích

[English](../../reference/compatibility-matrix.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

## Hỗ trợ nền tảng & môi trường chạy

| Mục tiêu | Tối thiểu / Được hỗ trợ | Ghi chú |
| --- | --- | --- |
| **Node.js** | `>= 22.13.0` | Bắt buộc cho `node:sqlite` tích hợp sẵn trong `@custgrav/hub` |
| **npm** | `>= 10.x` | Một lockfile gốc duy nhất với `workspaces` (`packages/*`) |
| **Windows** | Windows 10 / 11 (x64, arm64) | Kiểm thử trên CI (`windows-latest`); tệp `dist/` bắt buộc chuẩn LF (`\n`) |
| **Linux** | Ubuntu 22.04+ / bản phân phối hiện đại | Kiểm thử trên CI (`ubuntu-latest`) |
| **macOS** | macOS 13+ (Apple Silicon & Intel) | Kiểm thử trên CI (`macos-latest`); hỗ trợ `custgrav host clone-mac` nhân bản an toàn |

## Các chế độ tích hợp Host

| Chế độ Host | Có patch `app.asar`? | Overlay trong app | UI trình duyệt độc lập | Quản lý qua CLI | MCP Server |
| --- | --- | --- | --- | --- | --- |
| **Host Desktop (`custgrav host`)** | Có (`dist/custgrav/` + 3 hook tối giản) | Có (`dist/overlay.js`) | Tùy chọn | Có | Telemetry (`desktop-readonly`); delegation cần `proxy start` |
| **Host nhân bản macOS (`custgrav host clone-mac`)** | Chỉ trên bản `.app` sao chép | Có | Tùy chọn | Có | Telemetry (`desktop-readonly`); delegation cần `proxy start` |
| **Host IDE (`custgrav ide` + `custgrav proxy`)** | Không | Không | Có (`--open`) | Có | Có (`ide mcp`, khóa `"custom-models"`) |
| **IDE Zero-Patch (`custgrav zero-patch`)** | Không (không sửa file nhị phân/JS IDE) | Không | Có (`--open`) | Có | Có (`ide mcp`, khóa `"custom-models"`) |
| **Hub tập trung (`custgrav hub start`)** | Không | Không | Có (Web Console) | Có | Kết hợp với runtime |

## Ma trận tính năng theo giao thức

| Tính năng | `openai` | `openai-responses` | `anthropic` | `ollama` | `google` (Gốc / Fleet) |
| --- | --- | --- | --- | --- | --- |
| Streaming SSE / NDJSON | Có | Có | Có | Có | Có |
| Gọi tool gốc (native) | Có | Có | Có | Có | Có |
| Dự phòng tool suy giảm (`codecs/degraded-tools.ts`) | Có | Có | Có | Có | Không áp dụng |
| Đính kèm ảnh nội tuyến | Có | Có | Có | Có | Có |
| Reasoning effort (`VALID_REASONING_EFFORTS`) | Có | Có | Có | Tùy mô hình | Tùy mô hình |
| Tách `<think>` nội tuyến (`inline-think.ts`) | Có | Không áp dụng | Không áp dụng | Có | Không áp dụng |
| Phát lại `thoughtSignature` & `redactedThinking` | Tùy mô hình | Tùy mô hình | Có | Không | Có |
| Prompt cache key / breakpoints | `prompt_cache_key` (miền v2) | `prompt_cache_key` (miền v2) | `cache_control` + cache opt-out sau 2xx | Do provider quản lý | Gốc |
| Chuẩn hóa token usage (`usage.ts`) | Có | Có | Có | Có | Có |
| Lọc khung keepalive | Có | Có | Có | Có | Có |

## Ghi nhận bản quyền & giấy phép bên thứ ba

| Thành phần | Giấy phép | Tệp bản quyền |
| --- | --- | --- |
| CustGrav (gói gốc, `@custgrav/kernel`, `@custgrav/runtime`, `@custgrav/cli`) | Apache-2.0 | `LICENSE`, `NOTICE` |
| `@custgrav/hub` (`packages/hub/`) | MIT | `packages/hub/LICENSE`, `NOTICE` |
| `12errh/antigravity-proxy` (`457d0490ffdca79cce99b4c0acfb059aa83426b9`) | MIT | `THIRD_PARTY_LICENSES/antigravity-proxy.MIT` |
| Chart.js `v4.4.7` (đóng gói cục bộ trong Web Console) | MIT | `THIRD_PARTY_LICENSES/chartjs.MIT` |

## Tài liệu liên quan

- [Tổng quan hệ thống](../architecture/overview.md)
- [Giao thức truyền tải & Kernel Codecs](../architecture/wire-protocols.md)
- [Nâng cấp lên v2.0.0](../guides/upgrading-to-v2.md)
