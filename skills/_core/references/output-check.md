# Kiểm tra đầu ra bắt buộc

Mọi đầu ra (caption, chữ trên ảnh, ảnh, tài liệu) phải qua đủ 3 bước trước khi giao cho tool lưu hoặc gửi người dùng. Báo kết quả từng bước khi bàn giao.

## 1. Song ngữ
- Luôn có bản Tiếng Việt và English (US), trừ khi người dùng chỉ định một ngôn ngữ.
- Caption: `content-vn.txt` + `content-en.txt`. Ảnh có chữ: `*-vn.png` + `*-en.png`.
- Hai bản đồng nghĩa về dữ kiện, viết tự nhiên theo từng ngôn ngữ, không dịch máy móc. Không thêm cam kết ở một bản.

## 2. Anti-LLM
- Rà cả hai bản theo [anti-llm.md](anti-llm.md): câu sáo, chồng tính từ, khuôn lặp, Markdown/ký tự ẩn, dữ kiện không có nguồn.
- Đối chiếu dữ kiện với brands/<id>/brief.md và file gốc trong brands/<id>/sources/.
- Đối chiếu story và CTA với bộ ảnh cuối. CTA đủ ý, mềm, thân thiện, theo đúng nội dung; không rút thành câu hỏi cụt, không lặp câu chung, không suy hoạt động từ đạo cụ khó nhận diện. Khi rà nhiều bài, đọc các CTA cạnh nhau để tránh một khuôn lặp. Việc này cần đọc và xem ảnh, không dựa riêng vào script.

## 3. Xóa metadata ảnh
- Mọi ảnh xuất ra: `node scripts/skill/clean-image.mjs <ảnh-gốc> <ảnh-xuất>`. Script bỏ EXIF/GPS, XMP, IPTC, text chunk, C2PA/JUMBF, giữ pixel và màu ICC. Chỉ hỗ trợ PNG/JPEG.
- Ảnh gốc (AI hoặc người dùng gửi) và bản sạch do tool giữ trong workspace/ của nó, không đặt trong brands/<id>/.
- Chỉ báo "đã sạch" khi script in `SẠCH`. Không thêm EXIF máy ảnh giả.
- Trước khi làm sạch, xem ảnh: không có logo/tên thương hiệu trên sản phẩm hay trong cảnh (xem [image-guide.md](image-guide.md), mục "Logo thương hiệu"); watermark logo chỉ thêm sau, khi brand.json bật.
- Script chỉ xóa metadata. Watermark ẩn trong điểm ảnh (như SynthID) không xóa được bằng cách này. Không hứa nền tảng sẽ không gắn nhãn AI.

## Xác nhận trước khi bàn giao
- Có đủ `content-vn.txt`, `content-en.txt` (theo ngôn ngữ đăng và ngôn ngữ chỉ để đọc) và ảnh cuối đã làm sạch. Tool kiểm file/format/metadata bằng check-post của nó; không tự sửa caption đã đăng.
- Script kiểm tagline (chỉ khi brief.md có tagline thật; "chưa có" hoặc trống thì bỏ qua): dòng "<Brand> - ..." trong content-vn*/content-en* phải dùng đúng tagline VN/EN của brief.md (mục 2); lẫn ngôn ngữ là lỗi.
- Script không chấm giọng văn, kiểm chứng dữ kiện hay chứng minh giữ đúng chi tiết sản phẩm; các phần này vẫn đọc và đối chiếu nguồn.
- Bàn giao: caption cả hai ngôn ngữ trong chat và kết quả 3 bước kiểm tra; giữ nguyên tài liệu gốc trong sources/.
