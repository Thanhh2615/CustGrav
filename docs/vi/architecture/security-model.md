# Mô hình bảo mật

[English](../../architecture/security-model.md) · **Tiếng Việt** · [Trang chủ tài liệu](../index.md)

CustGrav vận hành theo các ranh giới tin cậy cục bộ nghiêm ngặt, bao phủ khóa bí mật, IPC handler Electron, endpoint HTTP loopback, đọc tệp cục bộ, xử lý token CLI, kết nối đầu ra và xác thực trên `@custgrav/hub`. Để xem chính sách báo cáo lỗ hổng và phiên bản được hỗ trợ, đọc [SECURITY.md](../../../SECURITY.md).

## 1. Lưu trữ bí mật & Chống giải mã lậu (`vault/crypto-store.ts`, `vault/model-store.ts`)

- API key và Google OAuth refresh/access token lưu qua giao diện hoặc CLI đều được mã hóa cục bộ trước khi ghi xuống đĩa (`~/.gemini/antigravity/`), sử dụng Electron `safeStorage` khi khả dụng hoặc kho AES-256-GCM cục bộ (`{ authTagLength: 16 }`), có thể chọn qua `CUSTGRAV_CREDENTIAL_MODE` (`auto`, `portable` hoặc `safe-storage`).
- Khi đăng ký mô hình bằng CLI, người dùng truyền tên biến môi trường qua `custgrav models add --api-key-env <ENV_VAR>` để khóa gốc không bao giờ lọt vào lịch sử shell hay tham số tiến trình, hoặc dùng chế độ OAuth theo phiên (`codex-local` / Google OAuth) mà không cần API key tĩnh.
- **Chặn decrypt oracle:** `resolveGateway()`, `resolveProbe()` (`catalog/model-management.ts`) và `model-store.ts` từ chối mọi giá trị bí mật do caller truyền lên có tiền tố bản mã nội bộ (`enc:`, `local-gcm:`, `fallback:` hoặc `DECRYPTION_FAILED`); hệ thống chỉ giải mã từ bản ghi đã lưu trên đĩa.
- **Kiểm soát chuyển đổi thông tin xác thực:** `validateCredentialTransition()` ngăn tái sử dụng bí mật đã lưu (bao gồm `googleAccounts`) khi đổi provider, origin endpoint hoặc chế độ xác thực nếu không nhập khóa mới. Lời gọi Google OAuth trong runtime production từ chối endpoint loopback HTTP thuần và các cổng khác 443 trên host HTTPS chính thức.
- **Ghi nguyên tử quyền `0600`:** Mọi thao tác ghi dùng khóa tệp (`vault/file-lock.ts`) và ghi tạm rồi đổi tên nguyên tử (thư mục `0700` / tệp `0600` cho `custom_models.json` tự tạo trong `server.ts`, cùng `writeFileAtomic(..., 0o600)` trong `@custgrav/hub` cho `.env`, `models.json`, `pricing.json`, `blocklist.json`, `local-providers.json` và `runtime.json`).
- **Ẩn bí mật & lọc query string trong log:** Các điểm log của runtime proxy gọi `sanitizeUrlForLog()` (lược/che tham số query như `?key=`, `?access_token=`) và gắn hook toàn cục `installLogRedactionHook()` (`engine/http-helpers.ts`) che `Bearer`, `x-api-key`, `sk-`, `AIza`, `ya29.`, `gh*` và các khóa object nhạy cảm. `@custgrav/hub` áp dụng `scrubSecrets()` (`packages/hub/src/logger.ts`) cho log SQLite, tệp log, console và luồng SSE.

## 2. Xác thực nguồn gửi IPC Electron (`host/ipc-bridge.ts`)

- Mọi kênh IPC đặc quyền đều kiểm tra người gọi qua `isAllowedIpcSender(event, options?)`:
  - Từ chối frame/sender đã tách rời hoặc bị hủy, subframe (`senderFrame !== sender.mainFrame`, `parent` khác `null`, `top !== senderFrame`), guest renderer `<webview>`, URL có nhúng thông tin đăng nhập, và ký tự `..` (dạng thô hoặc percent-encoded) trong `file://`.
  - Hỗ trợ ghim tường minh `allowedOrigin` (hoặc biến môi trường `WINDOW_ORIGIN`) và `allowedWebContentsIds`. Ở chế độ desktop, `host/desktop-hook.ts` theo dõi `webContents.id` của các `BrowserWindow` thuộc host Electron (`BrowserWindow.getAllWindows()`, `browser-window-created` và dọn khi `'destroyed'`) và đăng ký IPC handler với `{ allowedWebContentsIds, requireMainFrame: true }`. Khi không đặt `WINDOW_ORIGIN` (để tương thích các origin cục bộ động của Antigravity), chỉ cho phép main-frame từ HTTP(S) trên `127.0.0.1` / `localhost`, `file://` không phải UNC và không chứa traversal, `app:` và `vscode-file:`.
- Script nền hỗ trợ cập nhật Desktop phân giải `node` thành đường dẫn tuyệt đối (bỏ qua mục `PATH` tương đối, đặt `NoDefaultCurrentDirectoryInExePath: '1'` trên Windows), chờ host thoát / mở khóa `app.asar` theo backoff có giới hạn, giữ nguyên `--patch-language-server`, và **chỉ** khởi chạy lại Antigravity khi bước patch thoát với mã `0` và không có lỗi/signal.

## 3. Phòng vệ HTTP Loopback, Ẩn Token CLI & Vệ sinh đầu vào

- Cả runtime proxy và giao diện quản lý độc lập mặc định chỉ bind trên `127.0.0.1`.
- Endpoint quản lý yêu cầu bearer/session token loopback (băm SHA-256 trước khi gọi `crypto.timingSafeEqual`, lưu trong `sessionStorage["custgrav-session-token"]` cho phiên trình duyệt) kèm kiểm tra chặt `Host` và `Origin` để chống DNS rebinding và CSRF. Xác thực `/metrics` tùy chọn đọc `CUSTGRAV_PROXY_TOKEN`.
- **Mặc định ẩn `#token=` trên CLI (`--show-token`):** `custgrav proxy`, `custgrav zero-patch` và `custgrav up` lược bỏ chuỗi `/_addon/#token=<64-hex>` khỏi stdout mặc định và đầu ra `--json`, trừ khi truyền tường minh `--show-token`.
- Nội dung phản hồi giải nén từ upstream có giới hạn dung lượng cứng (`DecompressedResponseLimitError`) để chặn bom nén gzip/deflate.
- **Chống prototype pollution & quote PowerShell:** Kiểm tra `extraBody` (`schema-validator.ts`) và `deepMergeObjects()` (`request-options.ts`) đệ quy từ chối/bỏ qua `__proto__`, `constructor` và `prototype`. Hàm quote `Set-Location` PowerShell (`translators/utils.ts`) từ chối `\0`, `\r`, `\n` và escape dấu nháy đơn Unicode (`U+2018`–`U+201B`) cùng `'`.

## 4. Bảo vệ tệp cục bộ & tài nguyên tĩnh

- **Đính kèm tệp cục bộ (`engine/file-resolver.ts`, dùng chung cho `translators/images.ts`):**
  - Kiểm tra symlink từng đoạn bằng `lstatSync` bên dưới các thư mục gốc cho phép, chuẩn hóa bằng `realpathSync`, mở tệp với `O_RDONLY | O_NOFOLLOW` (chống `ELOOP`), đối chiếu thuộc tính tệp thường + chống TOCTOU bằng `fstatSync` (`dev`/`ino`/`size`/`mtimeMs`), và đọc theo chunk giới hạn tối đa `20 MiB`.
  - **Danh sách thư mục cho phép (allowlist):** `os.tmpdir()`, `~/.gemini/antigravity/{brain,artifacts,attachments,scratch}`, tùy chọn `CUSTGRAV_ALLOWED_FILE_DIRS`, `process.cwd()` khác root/home, và các thư mục workspace theo từng request được trích xuất từ `systemInstruction` (mục `Active Workspaces:` trong `<user_information>` — **không bao giờ** đọc từ `contents` của người dùng). Mặc định, đường dẫn workspace trong request được **giao (intersect) với các gốc đã xác minh từ host** đọc chỉ đọc từ tệp `storage.json` do Antigravity lưu (`User/globalStorage/storage.json`, kiểm tra symlink và giới hạn `4 MiB`) cùng `CUSTGRAV_ALLOWED_FILE_DIRS`, fail-closed (`[]`) khi không xác minh được; kiểm tra cả đường dẫn khai báo lẫn đích `realpathSync` để từ chối đường dẫn tương đối, UNC, `.`/`..`, gốc hệ thống tệp, `homeDir`, symlink và thư mục nhạy cảm. Có thể bật tùy chọn opt-in `CUSTGRAV_TRUST_REQUEST_WORKSPACES=1` (**mặc định TẮT**) để tin cậy trực tiếp workspace trong `systemInstruction` (vẫn áp dụng denylist hệ thống/nhạy cảm và chặn `contents`).
  - **Danh sách chặn nhạy cảm & thư mục hệ thống HĐH + bảo vệ tệp nhị phân:** chặn vô điều kiện các thư mục hệ thống HĐH/người dùng (`/etc`, `/private/etc`, `/usr`, `/proc`, `/sys`, `/dev`, `/boot`, `/root`, `C:\Windows`, `C:\ProgramData`, `C:\Program Files`, `C:\Program Files (x86)`, `~/Library/Keychains`, `~/Library/Application Support` và `~/AppData` ngoại trừ `os.tmpdir()` thật khi nằm trong `AppData`), thư mục nhạy cảm (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.azure`, `~/.config/gcloud`, `~/.codex`, `$CODEX_HOME`, `~/.kube`, `~/.docker`, `~/.npm`, `~/.pki`, `~/.gemini/antigravity` ngoài các thư mục con an toàn `brain`/`artifacts`/`attachments`/`scratch`, đoạn `.ide-proxy` / `.git`), tệp khóa/vault (`custom_models.json`, `gateway_connection.json`, `.model-credentials-key`, `auth.json`, `.env*`, khóa SSH), đuôi khóa/thực thi (`.pem`, `.key`, `.p12`, `.pfx`, `.kdbx`, `.exe`, v.v.), bắt buộc allowlist MIME + phần mở rộng có đối chiếu chéo (`LocalFileValidationError`), và chặn giải mã UTF-8 đối với đính kèm nhị phân PDF/audio/video (`isBinaryAttachment()`).
- **Tệp tĩnh Web Console (`packages/hub/src/console-api.ts`):** Giới hạn đường dẫn chặt trong `packages/hub/console/` và kiểm tra `fs.statSync(filePath).isFile()` trước khi đọc.
- **Tài nguyên & icon Web Console:** Không import font bên thứ ba hay tải script từ CDN ngoài trong `packages/hub/console/`; Chart.js `v4.4.7` được đóng gói cục bộ (`vendor/chart.umd.js`). Icon SVG thương hiệu nhà cung cấp tùy chọn được tải từ phiên bản **đã ghim** (`simple-icons@16.40.0`, không dùng `@latest`) kèm `referrerpolicy="no-referrer"` và header phản hồi `Referrer-Policy: no-referrer`.
- **Xác minh Build Manifest (`packages/cli/commands/manifest.mjs`, được `host.mjs` re-export):** Đối chiếu mã băm SHA-256 cho từng tệp runtime triển khai và từ chối mọi đường dẫn path-traversal. `bundle-overlay.mjs` ném lỗi nếu phát hiện `dist/overlay/` dư thừa, và CI xác minh vắng mặt thư mục này.

## 5. Chống SSRF, Ràng buộc Provider & Kiểm tra cập nhật tùy chọn

- `FAILOVER_WEBHOOK_URL` trong `@custgrav/hub` phân giải DNS và chặn kết nối tới dải loopback, mạng nội bộ RFC 1918, link-local và IP metadata (hỗ trợ giới hạn hostname qua `AG_GATEWAY_WEBHOOK_ALLOWLIST`).
- Account ID của Cloudflare Workers AI bị giới hạn đúng 32 ký tự hex (`^[0-9a-f]{32}$`), ngăn chèn đường dẫn hoặc ghi đè host. Tệp token (`--token-file` / `--bootstrap-file`) phải là tệp thường plain-text, không phải symlink, `<= 8192` byte với quyền Unix `0600`.
- `codex-local` (`openai-codex`) ghim cứng `apiUrl` tới `https://chatgpt.com/backend-api/codex/responses`, cấm `allowUnauthorized: true`, cấm ghi đè `Authorization` / `ChatGPT-Account-ID`, và trên Windows chỉ chạy `codex.exe` gốc (từ chối shim `.cmd` / `.bat`).
- **Kiểm tra cập nhật overlay opt-in:** CustGrav **không** gửi bất kỳ yêu cầu kiểm tra cập nhật nền nào theo mặc định. Yêu cầu tới `https://api.github.com/repos/Thanhh2615/CustGrav/commits/main` **chỉ** xảy ra khi người dùng bấm **Check update** hoặc chủ động bật hộp kiểm **Auto-check** (tắt mặc định; chu kỳ 6 giờ khi đang mở Settings).

## 6. Cô lập MCP Delegation (`packages/cli/mcp/delegation.mjs`)

- Từ chối mọi khóa tham số không nằm trong danh sách cho phép để caller không thể chèn URL, API key hoặc định nghĩa tool tùy ý.
- Từ chối phản hồi nếu mô hình con trả về `functionCall` (ủy quyền thuần văn bản; không cho mô hình con đọc tệp, chạy terminal hay gọi tool).
- Giới hạn tổng prompt + context ở `65.536` byte UTF-8 và timeout `120` giây.
- Đọc `<dataDir>/.ide-proxy/state.json` (chỉ hỗ trợ proxy độc lập `custgrav proxy start`).

## 7. Xác thực, Header & Gia cố trong `@custgrav/hub`

- **Xác thực & phiên (`packages/hub/src/auth.ts`, `console-api.ts`):** Băm SHA-256 trước `crypto.timingSafeEqual`, dùng cookie phiên HttpOnly, yêu cầu tối thiểu **16 ký tự** cho `DASHBOARD_PASSWORD` và `AG_GATEWAY_TOKEN`, giới hạn `SESSIONS` map (`MAX_SESSIONS = 1000`, dọn phiên hết hạn + đẩy FIFO), giới hạn tốc độ theo IP dạng cửa sổ trượt (`10` lần sai / `5` phút → HTTP `429` + `Retry-After`) cho `/api/auth/login` và Basic Auth, bắt buộc `currentPassword` (xác thực trên phiên cookie qua hàm dùng chung `verifyCurrentPasswordForRotation()`, không lưu xuống `.env`) và thu hồi mọi phiên hoạt động khác mỗi khi sửa `DASHBOARD_USER` hoặc `DASHBOARD_PASSWORD` qua **cả** `POST /api/auth/configure` **lẫn** `POST /api/config`.
- **Header bảo mật:** Trả trang Console, JSON API, cookie auth, SSE `/api/events` và redirect kèm `Content-Security-Policy` (`login.html` dùng hash script SHA-256, không `'unsafe-inline'`; `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` và `Cache-Control: no-store`.
- **Kiểm tra Origin & payload:** `secureOrigin()` từ chối các header `Host`/`Origin`/`Sec-Fetch-Site` trùng lặp và request thay đổi dữ liệu cross-origin. `collectBody()` giải mã UTF-8 an toàn bằng `Buffer.concat`, kèm timeout và xử lý abort.
- **Kiểm tra đầu vào API & chống chuyển hướng key:** `POST /api/pricing` và `POST /api/local/apply` kiểm tra chặt lược đồ và từ chối khóa prototype pollution trước khi cập nhật RAM/đĩa (template Console escape toàn bộ chuỗi nội suy kể cả `&#39;`). `POST /api/blocklist` từ chối regex lỗi/ReDoS (`400`) và escape ký tự đặc biệt regex cho glob model. Hàm dùng chung `writeSettings()` (`packages/hub/src/storage/settings.ts`) kiểm tra scheme của `*_BASE_URL` (bắt buộc `https:` cho host từ xa; `http:` chỉ cho loopback) và xóa API key provider đã lưu — gồm cả alias như `HF_TOKEN` — khi đổi origin trên **cả** CLI `custgrav hub config set` lẫn Console `POST /api/config` nếu không cung cấp key mới.
- **Phân trang có giới hạn & hạn mức upstream:** Các endpoint tìm kiếm kẹp `per_page` (`DEFAULT = 20`, `MAX = 50`) ở cả tầng API và truy vấn SQLite (`LIMIT`/`OFFSET` có `ORDER BY` tường minh). Bộ giới hạn tốc độ cấu hình được (`RATE_LIMIT_GLOBAL`, `RATE_LIMIT_PROVIDER`, `RATE_LIMIT_WINDOW_MS`) bảo vệ chi phí upstream.
- **Ranh giới TLS khi truy cập từ xa:** `@custgrav/hub` lắng nghe **HTTP thuần** và ghi cảnh báo rõ khi khởi động nếu `AG_GATEWAY_REMOTE=true` bind địa chỉ ngoài loopback. Mọi triển khai truy cập từ xa **bắt buộc** đặt sau reverse proxy kết thúc TLS hoặc đường hầm mã hóa.

## 8. Vệ sinh chuỗi cung ứng

- Cài đặt phụ thuộc từ mã nguồn bằng `npm ci --ignore-scripts`; CI chạy `npm audit --omit=dev --audit-level=high` trên mọi lượt kiểm tra.
- Không chứa tệp làm rối mã (obfuscated) ở bất kỳ đâu trong kho; mọi bản JS biên dịch đều tất định (`build-info.js`, `manifest.json`), chuẩn LF, đọc được và được CI xác minh.
- Ghi nhận bản quyền và giấy phép mã nguồn mở được duy trì tại [LICENSE](../../../LICENSE) (`Apache-2.0` cho gói gốc/kernel/runtime/CLI), [packages/hub/LICENSE](../../../packages/hub/LICENSE) (`MIT` cho `@custgrav/hub`), [NOTICE](../../../NOTICE) và [THIRD_PARTY_LICENSES/](../../../THIRD_PARTY_LICENSES/).

## Tài liệu liên quan

- [Điểm chèn Host (Injection Seam)](host-injection-seam.md)
- [Hub tập trung & từ xa](../start/remote-hub.md)
- [Công cụ MCP](../reference/mcp-tools.md)
