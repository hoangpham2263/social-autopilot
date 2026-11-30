# Kiểm tra đầu ra bắt buộc

Mọi đầu ra (caption, chữ trên ảnh, ảnh, tài liệu) phải qua đủ 3 bước trước khi lưu vào brands/<id>/ hoặc gửi người dùng. Báo kết quả từng bước khi bàn giao.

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
- Ảnh gốc (AI hoặc người dùng gửi) giữ ở brands/<id>/local/runs/<id>/ hoặc brands/<id>/sources/inputs/. Bản sạch đặt ở brands/<id>/posts/ hoặc covers/.
- Chỉ báo "đã sạch" khi script in `SẠCH`. Không thêm EXIF máy ảnh giả.
- Trước khi làm sạch, xem ảnh: không có logo/tên thương hiệu trên sản phẩm hay trong cảnh (xem [image-guide.md](image-guide.md), mục "Logo thương hiệu"); watermark logo chỉ thêm sau, khi brand.json bật.
- Script chỉ xóa metadata. Watermark ẩn trong điểm ảnh (như SynthID) không xóa được bằng cách này. Không hứa nền tảng sẽ không gắn nhãn AI.

## Xác nhận bài đã lưu trước khi bàn giao
- Thư mục bài có tiền tố BR-/POST-/VID-, không có số thứ tự. Có đủ `content-vn.txt`, `content-en.txt` và ảnh cuối đã làm sạch được catalog trỏ tới. `runs/` chỉ là nơi làm việc.
- Chạy `node scripts/skill/check-post.mjs <ID>` và xử lý lỗi file/format/metadata. Khi đổi cấu trúc chạy thêm `--all` để phát hiện đường dẫn lệch. Không tự sửa caption đã đăng hoặc suy ngày đăng từ tên/vị trí thư mục.
- Script kiểm tagline (chỉ khi brief.md có tagline thật; "chưa có" hoặc trống thì bỏ qua): dòng "<Brand> - ..." trong content-vn*/content-en* phải dùng đúng tagline VN/EN của brief.md (mục 2); lẫn ngôn ngữ là lỗi.
- Script không chấm giọng văn, kiểm chứng dữ kiện hay chứng minh giữ đúng chi tiết sản phẩm; các phần này vẫn đọc và đối chiếu nguồn.
- Bàn giao bằng link tuyệt đối tới thư mục bài, hai file caption và ảnh khi cần. Sau khi đổi tên phải cập nhật catalog và link đang dùng; giữ nguyên tài liệu gốc và archive.
