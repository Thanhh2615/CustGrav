# Tài liệu CustGrav

[English](../index.md) · **Tiếng Việt** · [Trang chủ dự án](../../README.vi.md)

Tài liệu CustGrav được tổ chức theo mô hình **Diátaxis** giúp bạn truy cập nhanh vào hướng dẫn bắt đầu, thao tác theo tác vụ, giải thích kiến trúc hoặc tra cứu thông số kỹ thuật chính xác.

## Bắt đầu (Hướng dẫn từng bước)

- [Bắt đầu nhanh](start/quickstart.md) — Cài đặt, build toàn bộ workspace và kiểm chứng môi trường trong dưới hai phút.
- [Cài đặt Host Desktop](start/desktop-host.md) — Patch, kiểm tra, chuẩn bị cập nhật hoặc khôi phục nguyên trạng bản cài đặt Google Antigravity desktop.
- [Cài đặt Host IDE](start/ide-host.md) — Kết nối host IDE Antigravity qua proxy loopback độc lập mà không cần patch file ASAR.
- [Hub tập trung & từ xa](start/remote-hub.md) — Chạy `@custgrav/hub` với lịch sử SQLite có xác thực, định tuyến failover và Web Console.

## Hướng dẫn tác vụ (How-To)

- [Nhà cung cấp & Danh mục mô hình](guides/providers-and-models.md) — Cấu hình OpenAI, Anthropic, Gemini, Ollama, OpenRouter và các endpoint tương thích.
- [Reasoning Effort & Prompt Caching](guides/reasoning-and-cache.md) — Tinh chỉnh adaptive thinking, effort riêng cho compaction, TTL cache Anthropic và prompt cache key OpenAI.
- [Cụm tài khoản Google (Fleet)](guides/google-fleet.md) — Gom nhiều tài khoản Google OAuth với chính sách failover theo hạn mức và thời gian chờ.
- [Cloudflare Workers AI](guides/workers-ai.md) — Chạy trình thiết lập tương tác và kiểm tra định dạng URL tài khoản Workers AI.
- [Nâng cấp lên v2.0.0](guides/upgrading-to-v2.md) — Chuyển đổi từ CustGrav v1 sang cấu trúc workspace v2 và namespace runtime mới.

## Kiến trúc (Giải thích chuyên sâu)

- [Tổng quan hệ thống](architecture/overview.md) — Đồ thị 4 package workspace, pipeline build và bất biến runtime tự chứa.
- [Giao thức wire & Kernel Codec](architecture/wire-protocols.md) — Dịch request/response, chuẩn hóa tool call, phát lại chữ ký tư duy và cache opt-out hậu-2xx.
- [Điểm ghép vào Host](architecture/host-injection-seam.md) — Ba hook tối thiểu trên runtime vendor, đóng gói overlay sandbox và kiểm tra manifest SHA-256.
- [Mô hình bảo mật](architecture/security-model.md) — Mã hóa API key, phòng thủ loopback, xác thực IPC sender, ghim IP chống SSRF và chặn symlink.

## Tham chiếu (Reference)

- [Tham chiếu CLI](reference/cli.md) — Toàn bộ cây lệnh `custgrav`, tham số và alias script `npm` ở thư mục gốc.
- [Schema cấu hình](reference/config-schema.md) — Các trường của `custom_models.json`, khóa `.env` của Hub và biến môi trường runtime.
- [Công cụ MCP](reference/mcp-tools.md) — Cách khởi chạy máy chủ stdio và schema công cụ cho `telemetry` và `delegation`.
- [Ma trận tương thích](reference/compatibility-matrix.md) — Hệ điều hành, phiên bản Node.js, bố cục host và bảng tính năng theo giao thức.

## Ghi nhận & Cảm ơn

Được xây dựng dựa trên kiến trúc proxy-patch gốc và nguồn cảm hứng từ [vahapogut/antigravity-add-model](https://github.com/vahapogut/antigravity-add-model) của tác giả [Abdulvahap Ogut (`@vahapogut`)](https://github.com/vahapogut) (Apache-2.0), cùng các module hub tùy biến từ [12errh/antigravity-proxy](https://github.com/12errh/antigravity-proxy) (MIT). Xem [NOTICE](../../NOTICE) để biết đầy đủ thông tin ghi nhận dự án nguồn.
