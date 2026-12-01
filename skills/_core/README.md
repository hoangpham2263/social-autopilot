# Skills in social-autopilot: the standard

Một CORE dùng chung (`skills/_core/`) và MỘT bộ chuẩn cho mỗi thương hiệu (`skills/brands/<id>/`). CORE giữ mọi mẫu, tiêu chuẩn viết, quy tắc bài/ảnh, quy trình và bài mẫu; thư mục thương hiệu chỉ giữ THÔNG TIN và PHONG CÁCH của thương hiệu đó. Skill chạy trong tool: tool chọn thương hiệu, giữ bài, ảnh làm ra, lịch và trạng thái duyệt trong `workspace/` (không bao giờ trong skill).

## Bộ chuẩn của một thương hiệu

```text
skills/brands/<id>/
├── brief.md                    THÔNG TIN + PHONG CÁCH, 13 mục theo templates/brief.md
├── brand.json                  cấu hình cho tool (kênh, ngôn ngữ, nhịp, research, product_images...), khuôn: standard/README.md
├── rules/
│   ├── manual.md               luật viết tay của thương hiệu: Scan latest KHÔNG BAO GIỜ đụng tới
│   └── website-products.json   luật chọn sản phẩm từ website (allow_types, deny_*, price_in_caption)
├── sources/                    dữ liệu Scan latest làm mới
│   ├── brand/                  NN-topic-<vn|en>.txt: story, about, FAQ... (chữ trích nguyên văn, dòng đầu là URL nguồn)
│   │                           + style-samples.txt (tuỳ chọn): caption/link người dùng dán tay, độ tin cậy cao nhất, scan chỉ đọc
│   ├── policies/               NN-topic-<vn|en>.txt: shipping, returns, warranty, terms...
│   ├── website/<ngày>/         bản lưu HTML + manifest.json (URL, mã HTTP)
│   ├── website-products.json   danh sách sản phẩm + collection của website
│   └── manifest.json           SHA-256 mọi file trong sources/ và assets/ (scripts/skill/manifest.mjs)
└── assets/                     logo/, social/<kênh>/ (avatar, cover đang dùng), photos/ (ảnh sản phẩm thật), banner/...
```

Chỉ mục tuỳ chọn, KHÔNG vào git: `sources/inputs/` (ảnh tham chiếu tạm theo từng việc, không nằm trong `product_images.sources`) và `local/` (`skills/.gitignore`).

Skill không bao giờ tham chiếu đường dẫn ngoài tool; ảnh nguồn của sản phẩm nằm ở `assets/photos/` của thương hiệu.

Không thuộc thư mục thương hiệu (đã có ở CORE hoặc ở tool): khuôn caption, kiểu viết, anti-LLM, hướng dẫn ảnh, góc chụp, kiểm tra đầu ra, quy trình viết/sửa/ảnh (`_core/SKILL.md`, `_core/references/`); khuôn hồ sơ (`_core/templates/`); danh sách bài, catalog, thư mục bài, bài đã đăng/chờ duyệt, ảnh đã làm, lịch (`workspace/` của tool); file "trạng thái hiện tại" kiểu `context.md`.

### brief.md: 13 mục, ai ghi mục nào
| Mục | Nội dung | Ai cập nhật |
|---|---|---|
| 1 Nhận diện | tên, cách viết tên, website, ngành, thị trường, ngôn ngữ | Scan latest |
| 2 Thương hiệu | tagline, lời hứa, giá trị cốt lõi, ý nghĩa logo, màu, font | Scan latest |
| 3 Giọng viết (STYLE) | tính cách, xưng hô, nên/tránh, từ cấm, câu mẫu nguyên văn kèm nguồn, độ dài câu/bài, emoji, độ tin cậy | Scan latest |
| 4 Khách hàng | nhóm khách, dịp mua, nỗi lo | Scan latest |
| 5 Sản phẩm | danh mục, vật liệu, kích thước/giá tham chiếu | Scan latest |
| 6 Điều kiện bán | giao hàng, huỷ, đổi trả, bảo hành, thanh toán (mỗi dữ kiện có nguồn + ngày) | Scan latest |
| 7 Liên hệ và kênh | email, địa chỉ, điện thoại, các kênh | Scan latest |
| 8 Content Facebook | hashtag cố định/theo chủ đề, hướng CTA, dịp theo mùa | Scan latest |
| 9 Hình ảnh | logo, ảnh đại diện/bìa, ảnh thật có sẵn (đường dẫn trong `assets/`) | Scan latest |
| 10 Quy tắc riêng sản phẩm | chỉ điều RIÊNG thương hiệu: cảnh dùng, cách phối, chi tiết phải giữ, kích thước thật, loại sản phẩm ↔ bối cảnh, bảng "Sign wording rules" | người dùng |
| 11 Lưu ý riêng | điều không được nói, dữ kiện dễ nhầm, quyết định của người dùng, mâu thuẫn nguồn | người dùng |
| 12 Tài liệu gốc | file đã lưu trong `sources/` | Scan latest |
| 13 Còn thiếu | ô (*) trống, mâu thuẫn giữa nguồn, phần scan chưa phủ | Scan latest |

Quy tắc chung (cách viết caption, tỉ lệ ảnh, logo, Flow...) ở CORE; mục 8-11 chỉ ghi phần khác đi của thương hiệu. Ô (*) bắt buộc trước khi bật thương hiệu; trống = chưa có, không tự điền.

## Scan latest ghi gì, không đụng gì
Ghi (một lần quét, nhẹ: mẫu về giọng viết, không crawl cả site):
- `brief.md` mục 1-9, 12, 13 (toàn bộ thông tin thương hiệu + phong cách);
- `brand.json`: chỉ các trường trong `_generated` (mặc định `research.discovery.keywords`, `hashtags`, `product_fit`);
- `sources/website-products.json` (phần Products, áp ngay sau khi kiểm), `sources/brand/*.txt` và `sources/policies/*.txt` (trừ `style-samples.txt`), rồi chạy lại `manifest.json`.

Không bao giờ đụng: `rules/**` (cả `manual.md` và `website-products.json`), `brief.md` mục 10 và 11, mọi khối `<!-- manual:start -->` ... `<!-- manual:end -->`, các trường `brand.json` còn lại (`enabled`, `channels`, `cadence`, `metricool`, `product_images`, `caption_rules`...), `assets/`, `sources/inputs/`, `sources/brand/style-samples.txt`, `skills/_core/**`. Server khôi phục các phần này kể cả khi agent lỡ ghi. Một bản quét chỉ có hiệu lực sau khi Accept, và phải qua `check-skill`.

## Làm việc với skill
- Kiểm tra: `node scripts/skill/check-skill.mjs --brand <id>`; `--tool-ready` liệt kê còn thiếu gì để tool dùng được thương hiệu (thiếu thì exit 1; `enabled: true` thì thiếu thành LỖI). Chạy từ thư mục tool; bỏ `--brand` chỉ được khi `brands/` có đúng một thương hiệu.
- Manifest nguồn: `node scripts/skill/manifest.mjs --brand <id> [--check]`.
- Thương hiệu mới: nút Add brand hoặc Sync Metricool trong app (hoặc `node scripts/skill/new-brand.mjs "<Tên>" [--site <url>]`) tạo đúng bộ chuẩn trên từ `templates/` với `enabled: false`; sau đó Scan latest điền thông tin và phong cách; người dùng điền mục 10, 11 và `rules/manual.md`, rồi bật.
- Sửa quy tắc chung: sửa thẳng ở CORE (`SKILL.md`, `references/`, `templates/`), mọi thương hiệu dùng ngay; không ghi ví dụ riêng sản phẩm vào CORE.
- Khuôn và ý nghĩa từng trường `brand.json`: `standard/README.md`. Cách tool vận hành scan, nháp, Accept: `docs/SKILLS.md`.
