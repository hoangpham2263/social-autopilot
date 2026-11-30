# brand-content-skills

MỘT skill viết content song ngữ (VN + EN-US) cho nhiều thương hiệu. Quy trình và quy tắc: SKILL.md. Mỗi thương hiệu là MỘT thư mục `brands/<id>/` ngay trong skill (hiện có `dreamyvows`, `grenheim`); tài liệu chuẩn ở `standard/`. Agent chọn thương hiệu TRƯỚC, chỉ đọc thư mục của thương hiệu đó, không trộn thương hiệu trong một lượt.

## Cấu trúc A-Z

```text
brand-content-skills/
├── SKILL.md                  Chọn thương hiệu (brands/<id>) rồi quy trình A-H (viết, sửa, ảnh, nhập nguồn, kiểm tra, đã đăng, video, bảo trì)
├── README.md                 File này
├── agents/openai.yaml        Tên hiển thị khi cài vào Codex
├── references/               QUY TẮC CHUNG, một bản duy nhất (không ghi ví dụ riêng sản phẩm)
│   ├── facebook.md           Khuôn caption, story, CTA
│   ├── writing-styles.md     Danh sách style viết
│   ├── anti-llm.md           Biên tập câu chữ tự nhiên
│   ├── image-guide.md        Tạo/sửa ảnh
│   ├── output-check.md       3 bước kiểm tra bắt buộc
│   └── camera-angles/        Thư viện góc chụp
├── scripts/                  clean-image, manifest, check-post, mark-published, check-skill (kiểm tra chuẩn),
│                             new-brand (tạo thương hiệu mới), _brand (chọn thương hiệu, dùng chung); mọi script nhận --brand <id>
├── templates/                brief.md (khuôn 13 mục), catalog.json trống, brand.json
├── standard/                 Tài liệu chuẩn: README.md (khuôn brand.json...), creator/SKILL.md (skill tạo thương hiệu)
└── brands/<id>/              MỖI THƯƠNG HIỆU MỘT THƯ MỤC, MỌI THỨ CỦA NÓ (đường dẫn trong brand.json và catalog.json tính từ đây)
    ├── project/                  HỒ SƠ DỰ ÁN (chỉ đọc khi viết bài)
    │   ├── brief.md            13 mục: nhận diện, thương hiệu, giọng, khách, sản phẩm, điều kiện bán,
    │   │                         liên hệ, content Facebook, hình ảnh, quy tắc riêng sản phẩm, lưu ý,
    │   │                         tài liệu gốc, còn thiếu
    │   ├── brand.json           Khai báo social cho tool social-autopilot (enabled: false tới khi điền)
    │   └── sources/              Tài liệu gốc, không sửa nội dung
    │       ├── brand/            NN-topic-<vn|en>.txt: brand story, logo, about, FAQ...
    │       ├── policies/         NN-topic-<vn|en>.txt: shipping, refund, warranty...
    │       ├── website/<ngày>/   HTML lưu từ web + manifest.json (URL, mã HTTP)
    │       ├── inputs/<id-việc>/ Ảnh/tài liệu người dùng gửi theo từng việc
    │       ├── assets/           logo/ (file gốc, biến thể), social/<kênh>/ (avatar, cover đang dùng; chỉ tạo kênh đã có), photos/ (ảnh thật)
    │       └── manifest.json     SHA-256 mọi file nguồn (scripts/skill/manifest.mjs)

├── posts/<TYPE>-<slug>/      Bài chưa đăng (content-vn.txt, content-en.txt, ảnh sạch)
├── published/                Bài đã đăng (mark-published.mjs)
├── covers/                   Ảnh bìa đang làm
├── local/                    CHỈ Ở MÁY, không đẩy GitHub: runs/ (nháp, ảnh AI gốc, prompt), archive/ (bản cũ), tmp/
├── catalog.json              Chỉ mục bài, trạng thái duyệt (đường dẫn tính từ brands/<id>/)
└── context.md                Trạng thái hiện tại
```

Chạy script từ gốc skill: `node scripts/skill/check-skill.mjs --brand dreamyvows`. Bỏ `--brand` chỉ được khi `brands/` có đúng một thương hiệu, nếu không script báo lỗi kèm danh sách thương hiệu. Script đọc/ghi ở `<gốc skill>/brands/<id>/` (đổi bằng biến môi trường `BRANDS_ROOT`, thư mục chứa `<id>/`).

## Tạo thương hiệu mới
1. `node scripts/skill/new-brand.mjs "<Tên thương hiệu>"` (tạo `brands/<slug>/` gồm `project/` từ `templates/` và cấu trúc dữ liệu trống, chạy `manifest.mjs` và `check-skill.mjs`)
2. Lấy thông tin từ website: lưu HTML vào `brands/<id>/sources/website/<ngày>/`, trích chữ trang chính vào `brand/` và `policies/` theo tên `NN-topic-<vn|en>.txt`.
3. Điền `brands/<id>/brief.md` theo 13 mục; ô (*) là bắt buộc trước khi viết bài. Mục "Còn thiếu" liệt kê phần cần hỏi người dùng.
4. Ghi cảnh dùng, cách phối, chi tiết ảnh riêng của sản phẩm vào mục "Quy tắc riêng sản phẩm". Không sửa `references/` cho riêng một thương hiệu.
5. `node scripts/skill/manifest.mjs --brand <id>` rồi `node scripts/skill/check-skill.mjs --brand <id>`.
6. `brand.json` mới luôn có `research.sources: []` và `research.discovery.enabled: false` (không link mẫu): danh sách nguồn crawl do người dùng thêm trong tool (social-autopilot, Overview > Edit); Discovery chỉ do `research.discovery.enabled` quyết định (tool tự chạy sau các nguồn khi `true`); `check-skill` chấp nhận danh sách rỗng, không LỖI, không CẢNH BÁO.
6. Khi muốn đăng tự động: điền `brands/<id>/brand.json` (kênh, ngôn ngữ, nhịp), rồi mới đặt `enabled: true`. Xem còn thiếu gì: `node scripts/skill/check-skill.mjs --brand <id> --tool-ready`.

## Lưu lên GitHub
- Đẩy: SKILL.md, README.md, `agents/`, `references/`, `scripts/`, `templates/`, `standard/`, `brands/<id>/` (hồ sơ, tài liệu gốc, inputs, logo/ảnh kênh), `brands/<id>/{posts,published,covers}`, `catalog.json`, `context.md`.
- Chỉ ở máy (đã chặn bằng .gitignore gốc repo, `brand-content-skills/brands/*/local/`): `local/runs/` (ảnh AI gốc, prompt, nháp, video trung gian), `local/archive/` (bản cũ; lịch sử git đã giữ), `local/tmp/`.
- Thứ gì cần giữ lâu dài phải nằm ở thư mục được đẩy: ảnh chốt vào thư mục bài, tài liệu gốc vào `sources/`. Không để kết quả cuối chỉ trong `runs/`.

## Lõi và phần riêng
- Lõi (MỘT bản, dùng chung): SKILL.md, `agents/`, `references/`, `scripts/`, `templates/`, README.md. Sửa thẳng tại đây, mọi thương hiệu dùng ngay; không có bước đồng bộ.
- Riêng thương hiệu: toàn bộ `brands/<id>/` (hồ sơ `project/` và dữ liệu làm việc, trong skill). Quy tắc chỉ đúng cho một thương hiệu ghi ở mục 10 của `brief.md` của thương hiệu đó.
