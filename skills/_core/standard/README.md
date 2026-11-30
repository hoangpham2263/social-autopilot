# Project skill standard

Tài liệu chuẩn cho skill content song ngữ (VN + EN-US) nhiều thương hiệu.
Chỉ có MỘT skill: `brand-content-skills/` (tên skill `brand-content-skills`). Mỗi thương hiệu là MỘT thư mục `brand-content-skills/brands/<id>/` (mọi thứ của thương hiệu ở đó) (hiện có `dreamyvows`, `grenheim`). Skill này là nguồn duy nhất của quy tắc chung: không còn bản sao lõi, không còn `core/`, `skeleton/`, `update-skill`, `pull-core`, `sync-core`.

## Thư mục này gồm
- `README.md`: file này (mô tả chuẩn và khuôn `brand.json`).
- `creator/SKILL.md`: skill "creating-project-skills" để Claude/Codex tự tạo thương hiệu mới và bảo trì chuẩn.

## Lưu lên GitHub
Đẩy lõi (skill) và trong mỗi `brands/<id>/`: `project/`, `posts/`, `published/`, `covers/`, `catalog.json`, `context.md`. `brands/<id>/local/` (runs, archive, tmp) chỉ ở máy (.gitignore gốc repo: `brand-content-skills/brands/*/local/`).

## Tạo thương hiệu mới
1. Từ `brand-content-skills/`: `node scripts/skill/new-brand.mjs "<Tên thương hiệu>"` → tạo thư mục thương hiệu `brands/<slug>/` trong skill (project/ và dữ liệu trống).
2. Lệnh tự tạo đủ cây (brief.md khuôn 13 mục, brand.json `enabled: false`, cùng thư mục với dữ liệu làm việc trống), chạy `manifest.mjs` và `check-skill.mjs`.
3. Sau đó: lưu website vào `brands/<id>/sources/`, điền `brief.md` (xem `creator/SKILL.md`).

## Sửa chuẩn
- Sửa thẳng trong `brand-content-skills/` (SKILL.md, `references/`, `scripts/`, `templates/`, README.md); mọi thương hiệu dùng ngay.
- Không ghi ví dụ riêng sản phẩm vào lõi. Quy tắc riêng nằm ở mục 10 của `brands/<id>/brief.md`.
- Cây A-Z của skill và của một thương hiệu: `brand-content-skills/README.md`.

## Lõi và phần riêng
- Lõi (một bản): `SKILL.md`, `agents/`, `references/`, `scripts/`, `templates/`, `README.md`.
- Riêng thương hiệu: MỘT thư mục `brands/<id>/` (trong skill) chứa hồ sơ `project/` và dữ liệu làm việc. Không trộn thương hiệu.
- Script chạy ở gốc skill kèm `--brand <id>`; bỏ `--brand` chỉ được khi `brands/` có đúng một thương hiệu.

## Khai báo social (`brands/<id>/brand.json`, cho tool social-autopilot)
Đường dẫn trong file này (`project/...`) tính từ thư mục thương hiệu `brands/<id>/`. Đường dẫn trong `brands/<id>/catalog.json` (`posts/...`, `published/...`, `covers/...`, `local/...`) tính từ `brands/<id>/` (cả trường trỏ `project/...`).
Mọi thương hiệu khai cùng một khuôn (`brand-content-skills/templates/brand.json`); tool chỉ đọc các tên trường dưới, không có nhánh riêng thương hiệu. Skill mới được tạo sẵn file này với `enabled: false`.
Không chứa token, mật khẩu, cookie (check-skill báo LỖI). Trường bắt đầu bằng `_` (`_help`, `_todo`) là ghi chú, tool bỏ qua.

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| `version` | 1 | Phiên bản khuôn |
| `brand` | chuỗi | Phải trùng "Tên thương hiệu" ở brief.md mục 1 |
| `enabled` | bool | Tool chỉ chạy thương hiệu `true`. `true` thì mọi mục "thiếu" của `--tool-ready` thành LỖI |
| `research.fb_account` | chuỗi | Tài khoản Facebook dùng để xem trang (tên gợi nhớ, không mật khẩu) |
| `research.sources[]` | mảng | **Luôn có mặt và có thể RỖNG (`[]`, mặc định của khuôn và của `new-brand.mjs`; không có link mẫu).** Danh sách nguồn crawl là của người dùng và nằm TRONG TOOL (social-autopilot: Overview > Edit thêm tên tuỳ chọn + link, xoá, tick nguồn nào chạy), không phải trong skill; không trường nào ở đây là bắt buộc cho `--tool-ready`, danh sách rỗng không gây LỖI hay CẢNH BÁO. Nếu vẫn khai: `id` (a-z0-9-, không trùng), `name`, `platform` (vd facebook), `url`, `enabled`, `what_to_take` (lấy gì: ảnh, caption...), `notes`; tool gộp chúng với danh sách của người dùng (id của người dùng thắng). Mỗi nguồn được crawl thông minh theo sổ đăng ký của tool (mới/dở: tới hết trang, tiếp tục được; xong: chỉ kiểm đầu trang) |
| `research.discovery` | object | **Tìm thêm; chỉ `enabled` quyết định** (tab Run của tool không có lựa chọn Discovery: `true` thì tool tự chạy sau các nguồn của người dùng, dùng đúng `platforms`, `keywords`, `hashtags`, (không có `max_per_platform`: mọi bài hợp sản phẩm đều được giữ, mục tiêu của lượt là trần duy nhất; không giới hạn thời gian theo nguồn, không giới hạn theo ngày/nền tảng/truy vấn) ở đây; `false` thì không chạy. Khuôn mới có `enabled: false`): sau các nguồn, khi chưa đủ số bài của lượt: agent (Claude Code / Codex, Playwright MCP trên Chrome đã đăng nhập của người dùng) tìm theo từ khoá/hashtag, xoay vòng các nền tảng. `enabled` (bool); `platforms[]` `{ id, enabled, notes }`, `id` thuộc `google` (tìm ảnh Google Images theo từ khoá, EN/Mỹ, không cần đăng nhập; là nghiên cứu tự động khi tab Run không tick nguồn nào), `instagram`, `pinterest`, `facebook` (tìm bài + nhóm công khai), `etsy`, `houzz` (chỉ thương hiệu nội thất/nhà), không trùng; `keywords[]` (tiếng Anh, theo thị trường, vd Mỹ); `hashtags[]` (không có `#`, chỉ chữ/số/_); `max_per_platform` (số nguyên >= 1: tối đa bài giữ mỗi nền tảng mỗi lượt) |
| `research.discovery.product_fit` | object | **Bắt buộc cho `--tool-ready`**, áp cho MỌI bài tham khảo (nguồn của người dùng lẫn tìm thêm): `types[]` = loại sản phẩm thương hiệu thật sự bán (theo brief.md mục 5; mỗi bài giữ phải ghi đúng một loại trong danh sách này), `must_have[]` = điều kiện phải thấy (vd "bảng neon có trong ảnh và là chủ thể", "đồ gỗ tự nhiên là chủ thể"), `must_not[]` = không lấy (vd "đèn LED dây, hộp đèn", "đồ kim loại/nhựa, ván ép MDF"). Bài sai loại bị bỏ ngay lúc lấy (không tải, không lưu) và lần nữa ở bước lọc. Bài tìm thêm chỉ để học ý; scene-swap chỉ từ ảnh sản phẩm cùng loại |
| `channels[]` | mảng | Kênh đăng: `network` (facebook, instagram, tiktok, pinterest, youtube, linkedin, x, threads, bluesky, twitch, gbp), `account` (username/trang), `url`, `lang` (mảng con của `vn`, `en`), `enabled` |
| `language_policy.mode` | chuỗi | `one-post-bilingual` (một bài hai thứ tiếng), `separate-posts` (mỗi ngôn ngữ một bài), `single` (một ngôn ngữ theo `channels[].lang`); `note` ghi lý do |
| `language_policy.review_langs` | mảng, tuỳ chọn | Ngôn ngữ chỉ để người duyệt ĐỌC, không bao giờ đăng (mảng con của `vn`, `en`, không trùng ngôn ngữ đăng ở `channels[].lang`; mặc định `[]`). Tool viết và kiểm `content-<lang>.txt` cho các ngôn ngữ này như mọi caption, hiện khi duyệt, nhưng không đưa vào bài đăng, bản xem trước, caption đăng trong catalog (ghi ở `review_captions`) hay CSV Metricool |
| `product_images.sources[]` | mảng | Nơi có ảnh/mockup sản phẩm CỦA thương hiệu: `kind`, `path` (tính từ thư mục thương hiệu như `assets/photos/`, hoặc từ gốc skill như `brands/<id>/local/import/`, đường tuyệt đối ngoài skill, hoặc URL), `note` |
| `product_images.ai_scenes_allowed` | bool, tuỳ chọn | Cảnh dựng bằng AI: BẬT mặc định cho mọi thương hiệu (thiếu/`null` = `true`); chỉ `false` mới tắt |

Không gắn nhãn AI khi đăng: tool và skill không bao giờ thêm nhãn/công bố AI vào bài đăng (quyết định của người dùng, 2026-11-09), và không có trường nào để bật nhãn. Caption có nhãn AI ("tạo bằng AI", "made with AI", "#AIgenerated"...) bị tool chặn. Trường `ai_disclosure` trong catalog chỉ là ghi chép nội bộ ảnh có dùng AI hay không.

| `product_images.watermark` | object, tuỳ chọn | Logo phủ riêng lên ảnh SAU khi tạo, không bao giờ trên sản phẩm (xem `references/image-guide.md`, mục "Logo thương hiệu"): `enabled` (mặc định `false` = ảnh không logo), `position` (`top-left`, `top-right`, `bottom-left`, `bottom-right`; mặc định `bottom-right`), `opacity` (0-1, vd 0.6), `file` (đường trong skill tới logo nền trong, bắt buộc có thật khi `enabled: true`) |
| `product_images.sign_text_mode` | chuỗi, tuỳ chọn | Không cần khai: social-autopilot BẬT MẶC ĐỊNH bối cảnh + chữ trên sản phẩm khi brief.md mục 10 có khối "### Sign wording rules" có bảng, và đọc chế độ theo TÊN CỘT: `scene_type | sign wording | allowed | forbidden` = `scene` (chữ MỚI hợp cảnh mỗi bài, `sign_text`, không placeholder); `product (handle) | design | placeholder | scene` = `placeholder` (đúng chữ giữ chỗ của dòng sản phẩm). Chỉ khai để ghi đè: `"scene"`, `"placeholder"`, `"none"` (tắt). `product_images.custom_text: true` (cũ) vẫn hiểu là `scene` (references/image-guide.md, "Kích thước thật và chữ trên sản phẩm") |
| `product_images.size_source` | chuỗi | Nơi lấy kích thước thật của sản phẩm để đặt đúng cỡ trong ảnh (`product_size`): vd "brief.md mục 10, Kích thước", "trang sản phẩm trên web (inch/cm)", "sources/products.csv cột …" |
| `product_images.size_limits` | object | Tuỳ chọn: giới hạn tỉ lệ ảnh, % chiều ngang: `object_pct_max` (sản phẩm ÷ món đồ so sánh, mặc định 60), `wall_pct_max` (÷ mảng tường, 40), `frame_pct_min`/`frame_pct_max` (÷ khung ảnh, 20-35), `margin_top_pct` (tường trống phía trên ÷ chiều cao sản phẩm, 20); `null` = bỏ giới hạn đó. Tool đưa vào prompt và dùng cho bước đo `draft.mjs size-check` (references/image-guide.md, "Tỉ lệ trong khung hình") |
| `product_images.reference_redraw` | object, tuỳ chọn | Chế độ "scene-swap" (opt-in): tool lấy ảnh sản phẩm từ bài tham khảo (research, đối thủ) và CHỈ đổi cảnh; người dùng đã chấp nhận rủi ro bản quyền/bị báo cáo. `enabled` (mặc định `false`), `require_logo_removal` (phải `true` khi bật: bỏ logo shop, watermark, nhãn size, số điện thoại, chữ phủ), `only_if_brand_can_produce` (bool, chỉ dùng mẫu thương hiệu làm được). Xem `references/image-guide.md`, mục "Vẽ lại từ ảnh tham khảo" |
| `caption_rules.project_md_sections` | mảng | Mục brief.md tool đọc khi viết caption (không chép lại ở đây): giọng và từ cấm (3), website và kênh (1, 7), hashtag và CTA (8), quy tắc riêng (10, 11) |
| `cadence.posts_per_day` | số nguyên >= 1 | Số bài mỗi ngày (mặc định 1). Thương hiệu đăng mỗi ngày; skill cũ chỉ có `posts_per_week` thì tool lấy `ceil(posts_per_week / 7)` |
| `cadence.timezone` | chuỗi IANA | mặc định `America/New_York` cho mọi brand (người dùng 2026-11-21); brand mới cũng đặt múi giờ này trong Metricool |
| mặc định ngôn ngữ | | mọi brand: `channels[].lang` = `["en"]`, `language_policy` = `single` + `review_langs: ["vn"]` (chỉ đăng tiếng Anh, tiếng Việt chỉ để người duyệt đọc) |
| `cadence.slots[]` | đã bỏ | Không đặt giờ tay: social-autopilot chọn giờ mỗi ngày theo giờ tốt nhất của Metricool cho brand, không có thì bảng nghiên cứu (social-autopilot `docs/metricool.md` mục 3). `slots` cũ bị bỏ qua |
| `approval` | đã bỏ | Khối `approval` cũ trong brand.json bị bỏ qua; nên xoá. Người duyệt từng bài trong app social-autopilot; bài đã duyệt nằm trong sổ bài của tool, không vào skill |
| `metricool` | object | `brand_name` (nhãn brand trong Metricool), `blog_id` (blogId, dùng cho MCP `createScheduledPost`), `user_id`, `timezone` (múi giờ brand trong Metricool). Không token |

Kiểm tra: `node scripts/skill/check-skill.mjs --brand <id>` (khuôn) và `node scripts/skill/check-skill.mjs --brand <id> --tool-ready` (in đúng những gì còn thiếu cho tool; thiếu thì exit 1). `--tool-ready` còn đòi brief.md có Website, Tính cách, Hashtag cố định, Hướng CTA ưu tiên; `product_images.size_source`; ở mục 10 dòng "Kích thước" có số đo cm, dòng "Loại sản phẩm ↔ bối cảnh" (chữ hoặc bảng ngay dưới) và, khi `custom_text: true`, dòng "Chữ hợp cảnh" (references/image-guide.md, mục "Sản phẩm hợp bối cảnh", "Kích thước thật và chữ trên sản phẩm", "Tỉ lệ trong khung hình", "Ảnh như đời thật" và "Bài học"; check-skill cũng báo LỖI khi image-guide thiếu các mục đó). `check-post.mjs` (khi `custom_text: true`) chặn caption còn chữ mẫu "Your Names"/"Your Logo"... và, khi catalog có `sign_text`, caption không nhắc đúng chữ đó.
**social-autopilot không bao giờ ghi vào skill (10/11/2026):** skill chỉ đọc đối với tool (luật, ảnh sản phẩm, dữ kiện thương hiệu, brand.json). Bài tool làm, id Metricool, lịch và ngày đăng nằm trong sổ bài riêng của tool (`<tool>/workspace/posts/<brand>/`), không bao giờ trong `brands/<id>/catalog.json` hay `brands/<id>/posts/` của thương hiệu. Các trường social dưới đây vẫn hợp lệ trong catalog của skill khi chính skill (người dùng) ghi chúng. Catalog bài: các trường social hợp lệ: `inspiration`, `schedule.<network>` (`date_time` ISO, `timezone`), `published.<network>` (`date`, `url`, `languages`), `ai_disclosure`, `media_url` (tuỳ chọn: link https công khai tới bản sao ảnh bài đã duyệt, do `host-image.mjs` ghi; trống/không có = chưa host), `video_url` và `video_thumbnail_url` (tuỳ chọn: link https công khai tới video MP4 đã duyệt, phục vụ với `Content-Type: video/mp4`, và ảnh bìa của nó; do `host-image.mjs` ghi), `metricool.<network>` (tuỳ chọn: bài Metricool đã tạo qua MCP, do `metricool-mcp.mjs record` ghi: `blog_id`, `id` (bắt buộc), `uuid`, `planner_url`, `publication` (ISO, theo `timezone`), `timezone`, `draft` true/false, `sent_at`; có `id` = đã gửi, tool không gửi lại); trạng thái thêm `scheduled` (khi Metricool đã hẹn giờ thật, kèm `schedule.<network>`). `check-post.mjs` kiểm các trường này.
