---
name: creating-project-skills
description: Creates and maintains brands inside the shared brand-content-skills skill (bilingual Vietnamese + US English content per brand). Use when the user asks to add a new brand, set up its project profile, or maintain the shared content standard.
---

# Tạo thương hiệu mới và bảo trì chuẩn

Chỉ có một skill dùng chung: `brand-content-skills/` trong repo vaniecom-workspace; mỗi thương hiệu là `brand-content-skills/brands/<id>/`. Chạy các lệnh từ thư mục `brand-content-skills/`. Chi tiết: `brand-content-skills/standard/README.md` và `brand-content-skills/README.md`.

## Lệnh
- Tạo thương hiệu mới: `node scripts/skill/new-brand.mjs "<Brand>"` (tạo `brands/<slug>/` với `project/` và cấu trúc dữ liệu trống)
- Kiểm tra: `node scripts/skill/check-skill.mjs --brand <id>`; `--tool-ready` để xem còn thiếu gì cho social-autopilot
- Manifest nguồn: `node scripts/skill/manifest.mjs --brand <id>`

Quy tắc:
- Mã thương hiệu (`<id>`) = slug(Brand). Dữ liệu làm việc của thương hiệu (bài, đã đăng, ảnh bìa, catalog, runs...) nằm ở `brand-content-skills/brands/<id>/` (cùng thư mục với hồ sơ `project/`); dữ liệu lớn chỉ ở máy để trong `brands/<id>/local/` (git-ignored).
- Sửa quy tắc chung (SKILL.md, `references/`, `scripts/`, `templates/`) ngay tại `brand-content-skills/`; không có bản sao để đồng bộ.
- Khi làm việc cho một thương hiệu chỉ đọc trong `brands/<id>/` của nó, không trộn thương hiệu.
- Không sửa `references/` cho riêng một thương hiệu.

## Sau khi tạo thương hiệu mới
1. Lưu website:
   - HTML từng trang vào `brands/<id>/sources/website/<yyyy-mm-dd>/`.
   - Ghi `manifest.json` cùng thư mục: URL, mã HTTP, tên file mỗi trang.
   - Trang không trả 200: ghi vào manifest, không lưu HTML, không dùng.
2. Trích chữ:
   - Chép nguyên văn chữ trang chính, không viết lại, không tóm tắt.
   - Brand story, about, FAQ, logo → `brands/<id>/sources/brand/`.
   - Shipping, refund, warranty, privacy, terms → `brands/<id>/sources/policies/`.
   - Tên file `NN-topic-<vn|en>.txt` (vd `01-about-en.txt`).
3. Điền `brands/<id>/brief.md` theo đúng 13 mục của khuôn:
   - Chỉ ghi dữ kiện thấy trong nguồn, ghi nguồn trong ngoặc.
   - Không có nguồn thì để trống, không đoán.
   - Ô (*) còn trống và câu cần hỏi → liệt kê ở mục "Còn thiếu".
   - Quy tắc riêng sản phẩm (cảnh dùng, cách phối, chi tiết ảnh) chỉ ghi ở mục 10.
4. Trong `brand-content-skills/`:
   - `node scripts/skill/manifest.mjs --brand <id>`
   - `node scripts/skill/check-skill.mjs --brand <id>` → phải ĐẠT. Cảnh báo ô (*) trống là bình thường cho tới khi người dùng bổ sung.
5. Báo người dùng: đường dẫn `brands/<id>/`, nguồn đã lưu, các mục "Còn thiếu".
