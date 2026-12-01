# Nguồn bổ sung: sản phẩm website (website-products)

Mục lục: Khi nào dùng, Cách chạy, Ứng viên, Quy tắc, Cấu hình.

## Khi nào dùng
Dùng khi nguồn tham khảo ngoài không đủ cho số bài cần viết:
- Thư viện (Library) có ít bài sẵn sàng hơn số bài được yêu cầu, hoặc
- research (nguồn + discovery) trả về ít hơn mục tiêu.
Thiếu bao nhiêu bài thì lấy bấy nhiêu ứng viên (`--limit` = số thiếu). Ghép với bài sẵn có trong Library; không thay hẳn bài tham khảo ngoài khi Library đủ.

## Cách chạy
`node scripts/skill/product-source.mjs --brand <id> [--limit N] [--type "<loại>"] [--out <file>] [--offline] [--used-only]`
- Đọc `brands/<id>/sources/website-products.json` (Scan latest làm mới, hoặc `sync-product-links.mjs`; không chạy lại khi chưa cần) và sổ bài của tool (catalog, caption đã có).
- Bỏ sản phẩm đã có bài (catalog `product_url` hoặc link `/products/<handle>` trong caption), loại ngoài `allow_types`, thẻ quà/test/mẫu, hết hàng, trang 404, tên gần trùng bài đã có hoặc ứng viên đã chọn. Xoay vòng theo loại, loại ít bài trước.
- Chỉ gọi `<site>/products/<handle>.js` cho đúng các sản phẩm được chọn. Ghi `brands/<id>/local/website-products/candidates-<ngày>.json` (local); không ghi vào posts, catalog, published.

## Ứng viên
Mỗi ứng viên: `source_id: "website-products"`, `kind: "own-site"`, `own_product: true`, `title`, `type`, `handle`, `product_url`, `link_source: "product"`, `images` (tối đa 6 ảnh sản phẩm thật của website), `tags`, `facts` (tuỳ chọn, số biến thể, mô tả trang), `notes`, `rules`. Đây là nguồn của chính thương hiệu, KHÔNG phải bài đối thủ: gắn nhãn rõ để không lẫn.

## Quy tắc
1. Viết bài theo quy trình A như bài từ Library; ứng viên chỉ là chất liệu, không chép nguyên văn mô tả trang. Dữ kiện (vật liệu, kích thước, màu) chỉ lấy từ trang sản phẩm/`facts` hoặc brief.md.
2. Bài từ ứng viên dùng link sản phẩm: catalog `product_url` = `product_url` của ứng viên, `link_source: "product"`, dòng `🌐 Website:` dùng đúng link (`references/facebook.md` mục Link). Nhờ vậy lần sau sản phẩm này tự bị loại khỏi nguồn.
3. Ảnh website là ảnh tham chiếu sản phẩm (dáng, vân, màu, tỉ lệ) cho ảnh cảnh mới theo `references/image-guide.md`; luật cũ về ảnh bên thứ ba vẫn giữ cho nguồn ngoài.
4. Giá trong feed không đưa vào caption (`price_in_caption: false`) trừ khi cấu hình thương hiệu bật.
5. Đây là bước nội bộ, không đăng, không hẹn lịch.

## Cấu hình
`brands/<id>/rules/website-products.json`: `allow_types` (loại sản phẩm hợp danh mục brief.md mục 5), `deny_types`, `deny_title` (regex), `price_in_caption`, `min_title_distance` (0-1, mặc định 0.7). Luật riêng từng thương hiệu sửa ở file này, không sửa script.
