# Font của CRM

Các font được lưu cùng mã nguồn để build production không cần kết nối tới Google Fonts. `layout.tsx` dùng `next/font/local` và giữ các biến CSS, họ chữ, độ đậm, kiểu nghiêng đang dùng.

Nguồn: [google/fonts, revision ff5f6bca9517e1875f133deba6cc680c1212a936](https://github.com/google/fonts/tree/ff5f6bca9517e1875f133deba6cc680c1212a936/ofl).

| Tệp | Nguồn trong `ofl/` |
| --- | --- |
| `be-vietnam-pro-semibold.woff2` | `bevietnampro/BeVietnamPro-SemiBold.ttf` |
| `be-vietnam-pro-bold.woff2` | `bevietnampro/BeVietnamPro-Bold.ttf` |
| `inter.woff2` | `inter/Inter[opsz,wght].ttf` |
| `source-serif-4.woff2` | `sourceserif4/SourceSerif4[opsz,wght].ttf` |
| `source-serif-4-italic.woff2` | `sourceserif4/SourceSerif4-Italic[opsz,wght].ttf` |
| `dm-mono-regular.woff2` | `dmmono/DMMono-Regular.ttf` |
| `dm-mono-medium.woff2` | `dmmono/DMMono-Medium.ttf` |

Các tệp gốc được nén WOFF2 bằng FontTools, giữ toàn bộ bộ chữ. Với Inter và Source Serif 4, giữ trục `wght` và cố định `opsz` ở giá trị mặc định, tương ứng cách tải Google Fonts trước đây. Be Vietnam Pro, Inter và Source Serif 4 có bộ chữ tiếng Việt; DM Mono dùng cho chuỗi ASCII.

Mỗi họ chữ kèm giấy phép SIL Open Font License 1.1 trong tệp `*-OFL.txt` tương ứng. Không cần cài công cụ chuyển đổi hoặc tải lại font khi build.
