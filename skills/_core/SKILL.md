---
name: brand-content-skills
description: Writes and revises bilingual (Vietnamese + US English) Facebook captions, brand stories and product images for one brand at a time, using the shared rules in this CORE plus that brand's own folder (brief.md with brand info and style, rules/manual.md, sources/, assets/). Use when the social-autopilot tool or the user asks for brand content (a caption, a post image, a brand story) for any brand in brands/.
---

> Bố cục và chuẩn của một thương hiệu: `README.md` (cùng thư mục với file này). Skill chạy TRONG social-autopilot: tool chọn thương hiệu, giữ bài/lịch/ảnh làm ra trong `workspace/` (sổ bài của tool); skill chỉ chứa quy tắc chung (CORE, file này + `references/` + `templates/`) và, cho mỗi thương hiệu, thông tin + phong cách (`brands/<id>/`).

# Content skill nhiều thương hiệu

## Bước 0: một thương hiệu mỗi lượt
1. Prompt của tool ghi sẵn dòng `SKILL: <id> → <thư mục>`. Chỉ làm với thương hiệu đó, chỉ đọc thư mục của nó, không bao giờ đọc hay lấy ví dụ từ thương hiệu khác; nhiều thương hiệu thì làm lần lượt.
2. Đường dẫn `brands/<id>/...` tính từ thư mục `skills/` của tool. Script chạy từ thư mục tool, luôn kèm `--brand <id>` (`node scripts/skill/check-skill.mjs --brand <id>`).
3. Dữ kiện thương hiệu chỉ lấy từ `brands/<id>/`, không hard-code trong CORE. Quy tắc chỉ đúng cho một thương hiệu nằm ở `brief.md` mục 10 và 11 hoặc `rules/manual.md` của thương hiệu đó, không bao giờ trong `references/`.

## Bước 1: mỗi lần bắt đầu
1. Đọc `brands/<id>/brief.md` (thông tin + phong cách: nhận diện, giọng viết, khách hàng, sản phẩm, điều kiện bán, kênh, quy tắc riêng) và `brands/<id>/rules/manual.md` (luật viết tay, bắt buộc theo, không bao giờ sửa). Nguồn gốc khi cần đối chiếu: `brands/<id>/sources/` (`brand/`, `policies/`, `website-products.json`).
2. Xem mục 13 "Còn thiếu". Việc cần ô (*) còn trống (ví dụ hashtag cố định) thì hỏi người dùng hoặc bỏ khối đó, không tự điền. Tagline VN/EN "chưa có" hoặc trống = thương hiệu chưa có slogan: bỏ khối tagline, không hỏi, không tự đặt; có nguyên văn thì dùng đúng nguyên văn.
3. Giọng viết: lấy từ `brief.md` mục 3 (tính cách, xưng hô, nên/tránh, câu mẫu có nguồn) và mục 8 (hashtag, CTA). `references/writing-styles.md` chỉ là danh sách kiểu kể; brief.md quyết định giọng của thương hiệu.

## A. Viết caption
1. Đọc `references/facebook.md`, `references/anti-llm.md`, `references/writing-styles.md`. Chọn style theo yêu cầu và bối cảnh; danh sách style mở, không lấy bài mới sửa nhất làm khuôn cho mọi bài.
2. Đọc mục 10 "Quy tắc riêng sản phẩm" và file gốc liên quan trong `brands/<id>/sources/` (brand story, policy).
3. Viết `content-vn.txt` và `content-en.txt` theo sơ đồ khối và mục "Story, thơ và phong cách nội thất" trong `references/facebook.md`: câu chuyện rõ, liền mạch, theo ảnh cuối. CTA theo mục "Lời mời cuối bài": câu đầy đủ, mềm, sát câu chuyện; không hỏi cụt, không lặp một câu nhắn tin cho mọi bài. Link dòng `🌐 Website:` theo mục Link trong `references/facebook.md`.
4. Thiếu nguồn bài: lấy phần thiếu từ sản phẩm trên website của chính thương hiệu, `node scripts/skill/product-source.mjs --brand <id> --limit <số thiếu>` (chi tiết `references/website-products.md`).
5. Kiểm tra đầu ra (mục E) rồi giao cho tool lưu; không tạo thư mục bài, catalog hay trạng thái trong `brands/<id>/`.

## C. Tạo hoặc sửa ảnh
1. Đọc `references/image-guide.md`, mục 9-10 của `brief.md` (hình ảnh, quy tắc riêng sản phẩm) và chọn góc trong `references/camera-angles/`. Nhiều ảnh một lượt: làm song song, xem "Tạo nhiều ảnh song song" trong image-guide.md.
2. Ảnh có chữ: chữ luôn tiếng Anh. Logo chỉ là watermark phủ riêng sau khi tạo, khi `brand.json` bật (xem "Logo thương hiệu" trong image-guide.md).
3. Làm sạch metadata bằng `node scripts/skill/clean-image.mjs <ảnh-gốc> <ảnh-xuất>`; chỉ báo sạch khi script in `SẠCH`. Đọc lại file xuất và kích thước thật; không chỉ dựa vào ảnh trong chat.

## E. Kiểm tra đầu ra (bắt buộc, mọi việc)
Làm theo `references/output-check.md`: (1) song ngữ đủ VN và EN (US); (2) anti-LLM, đối chiếu dữ kiện với `brief.md` và file gốc; (3) ảnh sạch metadata. Chạy `node scripts/skill/check-skill.mjs --brand <id>` khi đổi hồ sơ thương hiệu. Bàn giao: caption cả hai ngôn ngữ trong chat (không chỉ đường dẫn) và kết quả 3 bước kiểm tra.

## Nguyên tắc
- Yêu cầu mới nhất của người dùng ưu tiên hơn mẫu cũ.
- Không bịa đánh giá, trải nghiệm khách, vật liệu, kích thước, xuất xứ, thâm niên, liên hệ.
- Không tự đăng, không hẹn lịch, không nhắn cho người khác: đăng và lịch là việc của tool (Metricool) sau khi người dùng duyệt.
- Không ghi vào CORE hay vào thương hiệu khác. Hồ sơ thương hiệu chỉ đổi qua Scan latest (phần tự động) hoặc do người dùng sửa tay (mục 10, 11, `rules/manual.md`).
