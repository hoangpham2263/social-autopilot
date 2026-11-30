---
name: brand-content-skills
description: Writes and revises bilingual (Vietnamese + US English) Facebook posts, brand stories, product images and video posts for one brand at a time (one folder per brand under this skill's brands/ folder) from that brand's project profile and source documents. Use when the user asks for brand content (new or revised post, caption, image, video post, brand story) for DreamyVows, GRENHEIM or another brand in brands/, imports source documents or website info into a brand, or marks a post as published.
---

> **Trong social-autopilot (skills nằm trong tool):** đường dẫn `brands/<id>/...` tính từ thư mục `skills/` của tool; CORE (file này, `references/`, `templates/`) ở `skills/_core/`; script ở `scripts/skill/` của tool (chạy từ thư mục tool, luôn kèm `--brand <id>`).
> Một thương hiệu gồm `brand.json`, `brief.md`, `rules/` (`manual.md` là luật viết tay, không bao giờ bị ghi đè), `context.md`, `sources/`, `assets/`.
> Bài (`posts/`, `published/`, `covers/`, `catalog.json`, `local/`) KHÔNG nằm trong skill: là dữ liệu chạy của tool ở `workspace/`; bỏ qua các dòng nhắc `brands/<id>/posts|published|covers|local|catalog.json` và làm bước đó bằng script của tool.

# Content skill nhiều thương hiệu

Một skill dùng chung cho mọi thương hiệu. Quy trình và quy tắc chung nằm ở gốc skill (SKILL.md, `references/`, `scripts/`, `templates/`); mọi thứ của một thương hiệu (hồ sơ và dữ liệu) nằm trong MỘT thư mục `brands/<id>/` ngay trong skill (`<id>` là tên thư mục: `dreamyvows`, `grenheim`...). Tài liệu chuẩn (khuôn brand.json, skill tạo thương hiệu) ở `standard/`.

## Bước 0 (làm TRƯỚC mọi việc): chọn thương hiệu
1. Xác định thương hiệu từ yêu cầu và chọn thư mục `brands/<id>/`. Không rõ thì hỏi người dùng, không đoán.
2. CHỈ đọc file của thương hiệu đó (hồ sơ `brands/<id>/`, dữ liệu làm việc `brands/<id>/posts|published|covers|local`...). Mọi thứ của thương hiệu nằm trong `brands/<id>/`; không bao giờ trộn thương hiệu. Không bao giờ đọc, sao chép hay lấy ví dụ từ thư mục thương hiệu khác.
3. Không trộn thương hiệu trong một lượt làm việc: nhiều thương hiệu thì làm lần lượt, mỗi thương hiệu một lượt riêng.
4. Mọi script chạy từ gốc skill kèm `--brand <id>` (vd `node scripts/skill/check-skill.mjs --brand dreamyvows`). Bỏ `--brand` chỉ chạy được khi `brands/` có đúng một thương hiệu.
5. Đường dẫn bên trong file thương hiệu: `brand.json` (`project/...`) và `catalog.json` (`posts/...`, `published/...`, `covers/...`, `local/...`, cả các trường trỏ `project/...`) đều tính từ thư mục thương hiệu `brands/<id>/`.

Đường dẫn ở các mục dưới tính từ thư mục chứa SKILL.md (gốc skill): `brands/<id>/...`, `references/`, `scripts/`, `templates/` (đổi thư mục chứa `<id>/` bằng biến môi trường `BRANDS_ROOT`). Dữ kiện thương hiệu chỉ lấy từ `brands/<id>/`, không hard-code trong skill.

## Cấu trúc

| Thư mục | Chứa |
|---|---|
| `brands/<id>/brief.md` | Thông tin dự án, ngắn, mỗi dòng một ý |
| `brands/<id>/sources/` | Tài liệu gốc đang dùng: `brand/`, `policies/`, `website/<ngày>/`, `inputs/<id-việc>/`, `assets/` (logo, ảnh đại diện/bìa đang dùng, ảnh thật). Chỉ đọc |
| `references/` | Quy tắc chung: `website-products.md` (nguồn bổ sung từ sản phẩm website), `facebook.md`, `anti-llm.md`, `image-guide.md`, `output-check.md`, `camera-angles/` |
| `scripts/` | `clean-image.mjs`, `manifest.mjs`, `check-post.mjs`, `sync-product-links.mjs`, `product-source.mjs`, `mark-published.mjs`, `new-brand.mjs`, `check-skill.mjs`, `_brand.mjs` (chọn thương hiệu), mọi script nhận `--brand <id>` |
| `templates/` | `brief.md`, `brand.json`, `catalog.json` trống cho thương hiệu mới |
| `brands/<id>/` | Mọi kết quả: `posts/` (chưa đăng), `published/` (đã đăng), `covers/`, `local/` (`runs/`, `archive/`, `tmp/`), `catalog.json`, `context.md`, `products.json` (trang sản phẩm website, do `sync-product-links.mjs` tạo). Lên GitHub: `posts/`, `published/`, `covers/`, `catalog.json`, `context.md`; `local/` chỉ ở máy |

## Bước 1: Mỗi lần bắt đầu
1. Đọc `brands/<id>/brief.md`, `brands/<id>/context.md`, `brands/<id>/catalog.json`.
2. Xem mục "Còn thiếu" trong brief.md. Việc cần ô (*) còn trống (ví dụ hashtag cho caption) thì hỏi người dùng hoặc bỏ khối đó, không tự điền. Dòng "Tagline VN/EN" trong brief.md mục 2 ghi "chưa có" (hoặc trống) = thương hiệu chưa có slogan: bỏ khối tagline, không hỏi, không tự đặt; có nguyên văn thì dùng đúng nguyên văn.
3. Xác định loại việc rồi làm theo quy trình A-H bên dưới.

## A. Viết bài Facebook mới
0. Thiếu nguồn: Library có ít bài sẵn sàng hơn số bài yêu cầu, hoặc research trả về ít hơn mục tiêu, thì lấy phần thiếu từ sản phẩm trên website của chính thương hiệu: `node scripts/skill/product-source.mjs --brand <id> --limit <số thiếu>`, rồi ghép với bài sẵn có trong Library. Ứng viên là nguồn riêng `website-products` (`kind: own-site`, không phải bài đối thủ), bài viết từ đó dùng link sản phẩm. Chi tiết: `references/website-products.md`.
1. Đọc `references/facebook.md`, `references/anti-llm.md` và `references/writing-styles.md`. Chọn style theo yêu cầu/bối cảnh; danh sách style mở, không lấy lần sửa mới nhất làm khuôn cho mọi bài.
2. Đọc mục "Quy tắc riêng sản phẩm" trong brief.md và file gốc liên quan trong `brands/<id>/sources/` (brand story, policy, ảnh trong inputs). Có thể xem 1-2 bài cũ để nắm giọng.
3. Lấy ID kế tiếp trong catalog (`BR-NN` thương hiệu, `POST-NN` bài ảnh, `VID-NN` video). Tạo `brands/<id>/posts/<TYPE>-<english-slug>/`: giữ tiền tố phân loại `BR-` (thương hiệu), `POST-` (bài ảnh thông thường), `VID-` (video), bỏ số thứ tự. Ví dụ `BR-logo-meaning`, `POST-live-edge-bathroom-vanity`. ID có số chỉ giữ trong catalog để tra cứu.
4. Đối chiếu bộ ảnh cuối rồi viết `content-vn.txt` và `content-en.txt` theo sơ đồ khối và mục "Story, thơ và phong cách nội thất" trong `references/facebook.md`: câu chuyện rõ, liền mạch; thơ mở bài và gợi cách phối khi hợp cảnh, không ép khuôn. CTA theo mục "Lời mời cuối bài": câu đầy đủ, mềm, sát câu chuyện; không hỏi cụt hoặc lặp một câu nhắn tin cho mọi bài. Link dòng `🌐 Website:`: bài về sản phẩm có trang trên website thì dùng trang sản phẩm (catalog `product_url`), không thì website chính; xem mục Link trong `references/facebook.md`.
5. Có ảnh: làm theo quy trình C.
E
6. Kiểm tra đầu ra (quy trình E), lưu đủ file cuối vào thư mục bài và thêm vào catalog với trạng thái `awaiting_review`. Chạy `node scripts/skill/check-post.mjs --brand <id> <ID>`; sửa lỗi thiếu file/đường dẫn trước khi bàn giao. Không coi ảnh hiện trong chat hoặc chỉ có trong `brands/<id>/local/runs/` là đã lưu bài.

## B. Sửa bài đã có
1. Tìm bài trong catalog. Người dùng gọi số cũ thì đối chiếu `legacy_id`. Bài có `published`: báo người dùng rằng sửa file không đổi bài trên Facebook, chỉ sửa khi được yêu cầu rõ.
2. Chép bản hiện tại vào `brands/<id>/local/archive/<ID>-<mô-tả>-<yyyymmdd>/`.
3. Sửa đúng phạm vi yêu cầu, giữ phần người dùng đã thích. Sửa một ngôn ngữ thì cập nhật bản còn lại cho khớp dữ kiện.
4. Kiểm tra đầu ra (quy trình E). Cập nhật catalog: trạng thái về `awaiting_review` cho phần đã sửa.

## C. Tạo hoặc sửa ảnh
1. Đọc `references/image-guide.md`, mục "Quy tắc riêng sản phẩm" trong brief.md và skill imagegen hiện hành. Nhiều ảnh trong một lượt: làm song song, xem mục "Tạo nhiều ảnh song song" trong image-guide.md. Chọn góc trong `references/camera-angles/`.
2. Ảnh người dùng gửi: lưu nguyên vào `brands/<id>/sources/inputs/<id-việc>/`.
3. Ảnh gốc AI, prompt, bản nháp: lưu vào `brands/<id>/local/runs/<id-việc>-<yyyymmdd>/`.
4. Ảnh có chữ: làm đủ bản VN và EN.
5. Xuất ảnh: `node scripts/skill/clean-image.mjs <ảnh-trong-runs> brands/<id>/posts/<TYPE>-<slug>/image.png`.
6. Ảnh cũ bị thay: chuyển vào `brands/<id>/local/archive/` trước.
7. Chép ảnh từ nơi công cụ trả về vào `brands/<id>/local/runs/`, chạy clean-image để xuất vào đúng thư mục bài. Đọc lại file xuất và kích thước thật; ghi nhận vai trò nguồn, prompt đã dùng và hash. Không chỉ lưu đường dẫn ảnh trong chat.

## D. Nhập tài liệu gốc hoặc cập nhật thông tin dự án
1. Đặt tên tiếng Anh theo dạng `NN-topic-<vn|en>.<đuôi>`, lưu vào đúng thư mục trong `brands/<id>/sources/`. Không sửa nội dung file.
2. Thay bản cũ: chuyển bản cũ sang `brands/<id>/local/archive/sources-replaced-<yyyymmdd>/<thư-mục>/`, giữ nguyên tên.
3. Lấy từ website: lưu HTML vào `brands/<id>/sources/website/<yyyy-mm-dd>/` kèm `manifest.json` (URL, mã HTTP). Trang lỗi thì không lưu, báo rõ.
4. Chạy `node scripts/skill/manifest.mjs --brand <id>`.
5. Cập nhật `brands/<id>/brief.md`: chỉ ý chính nhìn thấy trong nguồn, thay dòng cũ. Ô chưa có để trống. Không suy địa chỉ, điện thoại từ tên miền, ảnh hay thị trường. Hai nguồn mâu thuẫn thì ghi vào "Lưu ý riêng" và hỏi người dùng. Giữ đủ các mục và thứ tự của `templates/brief.md`; cập nhật mục "Còn thiếu" sau mỗi lần bổ sung. Ví dụ, cảnh dùng, chi tiết ảnh riêng của sản phẩm ghi vào mục "Quy tắc riêng sản phẩm", không ghi vào `references/`.
6. Chạy `node scripts/skill/check-skill.mjs --brand <id>` để kiểm tra hồ sơ đủ mục.

## E. Kiểm tra đầu ra (bắt buộc, mọi việc)
Làm theo `references/output-check.md`:
1. Song ngữ: đủ bản VN và EN (US).
2. Anti-LLM: rà cả hai bản, đối chiếu dữ kiện với brief.md và file gốc.
3. Ảnh: chạy `clean-image`, chỉ báo sạch khi script in `SẠCH`.
4. Với bài mới/sửa bài: chạy `node scripts/skill/check-post.mjs --brand <id> <ID>` sau khi cập nhật catalog. Script kiểm tra file, đường dẫn, quy tắc tên, caption hai ngôn ngữ và metadata; không thay việc đọc lại nội dung/kiểm tra hình. Rà toàn bộ khi đổi cấu trúc bằng `node scripts/skill/check-post.mjs --brand <id> --all`. Chỉ cảnh báo lệch trạng thái đăng, không tự suy đã đăng từ vị trí thư mục.

Bàn giao:
1. Gửi đủ caption cả hai ngôn ngữ trong chat, không chỉ gửi đường dẫn.
2. Báo kết quả 3 bước kiểm tra.
3. Cập nhật `brands/<id>/catalog.json` và `brands/<id>/context.md`.
4. Gửi link tuyệt đối đến thư mục bài và hai file caption; nếu vừa đổi tên thư mục thì dùng đường dẫn mới. Mọi bài mới lưu trong `brands/<id>/posts/<TYPE>-<slug>/`, không tự tạo thêm một thư mục post bên ngoài `brands/<id>/`.

## F. Bài đã đăng
Khi người dùng báo đã đăng một bài:
1. Chạy `node scripts/skill/mark-published.mjs --brand <id> <ID> <yyyy-mm-dd> [url] [--lang vn,en]`. Script chuyển thư mục bài từ `brands/<id>/posts/` sang `brands/<id>/published/` (giữ tên), ghi `published` (ngày, link, ngôn ngữ) vào catalog và đặt caption đã đăng là `approved`.
2. Cập nhật `brands/<id>/context.md`: thêm ✅ và ngày đăng vào dòng của bài.
3. Phân biệt: `posts/` = chưa đăng, `published/` = đã đăng.
4. Từ đây bài bị khóa (vẫn ở `published/` kể cả khi sửa): không tự sửa caption/ảnh. Sửa theo yêu cầu thì làm quy trình B, bản đã đăng vào `brands/<id>/local/archive/<ID>-published-<yyyymmdd>/`, bản sửa ghi `revised_after_publish` trong catalog.
5. Bài đã đăng được dùng để tham khảo giọng khi viết bài mới, nhưng không lặp câu mở/kết.

Không tự đăng. Chỉ ghi `published` khi người dùng xác nhận. Việc hẹn lịch/đăng lên mạng xã hội do tool social-autopilot làm (theo `brands/<id>/brand.json`). social-autopilot **không bao giờ ghi vào skill**: nó chỉ đọc skill (luật, ảnh sản phẩm, dữ kiện thương hiệu) và giữ bài của nó trong sổ bài riêng của tool; catalog của skill chỉ có bài của skill.

## G. Bài cho video từ Product Video
App Product Video chỉ dựng video; mỗi video có `ho-so.json` cạnh nó: sản phẩm, đường dẫn video, nhạc, khổ, độ dài, ảnh bìa (khung sạch do Codex vẽ) và từng cảnh (góc, máy chạy, kiểu chuyển cảnh, khung hình), có thể có lời phụ đề. Người dùng gửi đường dẫn video hoặc hồ sơ ("viết bài cho video ...").
1. Lưu đầu vào vào `brands/<id>/sources/inputs/vid-<english-slug>-<yyyymmdd>/`: chép `ho-so.json` (giữ nguyên) và ghi `source.json` (đường dẫn video gốc, ngày). Không chép video vào inputs.
2. Đọc hồ sơ và XEM các khung hình (`cover`, `shots[].frame`) để biết video thật sự cho thấy gì: sản phẩm, phòng, ánh sáng, góc. Tên sản phẩm trong hồ sơ do người dùng gõ khi tạo video; vật liệu/kích thước/xuất xứ chỉ nói khi có trong brief.md hoặc nguồn, không suy từ tên hay hình.
3. Lấy ID kế tiếp trong catalog (`VID-NN`), tạo `brands/<id>/posts/VID-<english-slug>/`: chép video cuối thành `video.mp4` (bản có nhạc, giữ nguyên file), xuất ảnh bìa bằng `node scripts/skill/clean-image.mjs <cover> brands/<id>/posts/VID-<slug>/cover.png`.
4. Viết `content-vn.txt` và `content-en.txt` theo quy trình A bước 4 (`references/facebook.md`, `anti-llm.md`): story theo những gì video cho thấy, không kể lại từng cảnh hay nói về cách dựng (máy chạy, chuyển cảnh, AI). CTA theo câu chuyện của video.
5. Catalog: `group: "video"`, `video: "video.mp4"`, `video_status`, `image: "cover.png"` (ảnh bìa), `source` trỏ tới ho-so.json trong inputs, `video_brief` (độ dài, khổ, nhạc). Trạng thái `awaiting_review`.
6. Kiểm tra đầu ra (quy trình E); `check-post.mjs` kiểm tra thêm `video.mp4` là MP4. Video không qua clean-image; không hứa nền tảng không gắn nhãn AI.

## H. Bảo trì skill
Chỉ có MỘT bản quy tắc chung: SKILL.md (thân), `references/`, `scripts/`, `templates/`, README.md ở gốc skill; sửa một lần là mọi thương hiệu dùng ngay. Riêng từng thương hiệu chỉ nằm trong `brands/<id>/`.
1. Kiểm tra: `node scripts/skill/check-skill.mjs --brand <id>` (frontmatter, link, đủ mục brief.md, ô (*) còn trống).
2. Thương hiệu mới: `node scripts/skill/new-brand.mjs "<Tên thương hiệu>"` (tạo `brands/<slug>/` từ `templates/`) rồi làm quy trình D.

## Quy tắc lưu file

| Loại file | Lưu ở |
|---|---|
| Thông tin dự án | `brands/<id>/brief.md` |
| Tài liệu gốc đang dùng | `brands/<id>/sources/<brand\|policies\|website>/` |
| Logo, ảnh đại diện/bìa đang dùng, ảnh thật | `brands/<id>/assets/logo/`, `assets/social/<kênh>/avatar.<đuôi>` + `cover.<đuôi>` (vd `social/facebook/cover.png`; chỉ tạo thư mục cho kênh đã có), `assets/photos/` |
| File người dùng gửi theo việc | `brands/<id>/sources/inputs/<id-việc>/` |
| Bài chưa đăng | `brands/<id>/posts/<TYPE>-<slug>/` (chỉ `content-vn.txt`, `content-en.txt`, ảnh đã làm sạch; bài video thêm `video.mp4` và `cover.png`) |
| Bài đã đăng | `brands/<id>/published/<TYPE>-<slug>/` (chuyển bằng `mark-published.mjs`) |
| Ảnh bìa đang làm (bản nháp, bản thiết kế) | `brands/<id>/covers/<NN>-<slug>/`; bản chốt đang dùng chép vào `brands/<id>/assets/social/<kênh>/`, bản cũ thì xoá |
| Nháp, prompt, ảnh gốc AI, file trung gian | `brands/<id>/local/runs/<id-việc>-<yyyymmdd>/` |
| Bản cũ, file bỏ, tài liệu gốc bị thay | `brands/<id>/local/archive/<mô-tả>-<yyyymmdd>/` (không xóa) |
| File tạm | `brands/<id>/local/tmp/` |
| Chỉ mục, trạng thái | `brands/<id>/catalog.json`, `brands/<id>/context.md` |

- Tên file/thư mục: tiếng Anh, gạch nối, không chứa tên dự án. Phần tên nội dung viết thường; riêng tiền tố phân loại bài giữ chữ hoa `BR-`, `POST-`, `VID-`, không kèm số thứ tự.
- Ảnh: `image.png`; nhiều ảnh `image-01.png`, `image-02.png`... (`image-01` là ảnh chính). Chữ trên ảnh luôn tiếng Anh, không làm bản tiếng Việt. Bài video: `video.mp4` + ảnh bìa `cover.png`. Bản tiếng Việt chỉ có ở `content-vn.txt`.
- Không lưu kết quả vào `brands/<id>/`, `references/` hay gốc skill.
- Catalog: đường dẫn tính từ thư mục thương hiệu `brands/<id>/`. Trạng thái duyệt ghi riêng VN, EN, ảnh trong catalog. Không ghi trạng thái vào tên thư mục; đã đăng thì nằm trong `published/`.
- context.md: chỉ trạng thái hiện tại, sửa dòng cũ, không nối thêm.

## Nguyên tắc
- Yêu cầu mới nhất của người dùng ưu tiên hơn mẫu cũ.
- Không bịa đánh giá, trải nghiệm khách, vật liệu, kích thước, xuất xứ, thâm niên, liên hệ.
- Chỉ đánh dấu duyệt khi người dùng xác nhận.
- Không tự đăng Facebook/website, không nhắn cho người khác.
