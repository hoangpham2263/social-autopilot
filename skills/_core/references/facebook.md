# Caption Facebook

Áp dụng cho cả `content-vn.txt` và `content-en.txt`. Nhãn trong ngoặc vuông chỉ vị trí khối, không xuất hiện trong caption.

```text
[THÂN BÀI: các đoạn văn theo nội dung]

[TÊN DỰ ÁN] - [TAGLINE THEO NGÔN NGỮ]

🌐 Website: [link: trang sản phẩm nếu có, không thì website trong brief.md]

[LỜI MỜI HÀNH ĐỘNG PHÙ HỢP BÀI]

[HASHTAG CỐ ĐỊNH] [3-5 HASHTAG THEO BÀI]
```

## Khối
- Giữa các khối đúng một dòng trống. Thân bài mỗi ý một đoạn, số đoạn và độ dài tùy nội dung.
- Độ dài thân bài phải xáo trộn giữa các bài, xem mục "Độ dài" bên dưới. Không dùng một khuôn độ dài cho mọi bài.
- Thân bài mở bằng quan sát hoặc khoảnh khắc cụ thể, liên hệ nhẹ với sản phẩm. Không bắt buộc tiêu đề, câu hỏi kết hay công thức mở/kết. Chi tiết phải phục vụ câu chuyện, không liệt kê cấu tạo.
- Đối chiếu bộ ảnh cuối trước khi viết và khi đổi CTA. Không khẳng định vật thể khó nhận diện hoặc suy một hoạt động/thói quen cụ thể chỉ từ đạo cụ chưa rõ. Khi thiếu căn cứ, viết về không gian và cảm giác nhìn thấy; lời mời hành động cũng phải theo đúng trọng tâm đó.
- Tagline: lấy nguyên văn từ brief.md, dấu gạch nối thường ` - `. Dòng Tagline trong brief.md ghi "chưa có" hoặc trống (thương hiệu chưa có slogan) thì bỏ khối, không hỏi lại, không tự sáng tác.
- Link (dòng `🌐 Website:`): một dòng, một link. Bài về một sản phẩm có trang trên website thì dùng trang đó (`https://<website>/products/<handle>`); bài thương hiệu, bài không gắn sản phẩm cụ thể, hoặc sản phẩm chưa có trang thì dùng website chính trong brief.md. Không thêm link thứ hai, số điện thoại, địa chỉ.
- Chọn link: tìm sản phẩm trong `brands/<id>/sources/website-products.json` (Scan latest làm mới, hoặc `node scripts/skill/sync-product-links.mjs --brand <id>`; chỉ đọc /products.json công khai của chính website). Có trang thì ghi catalog `product_url` (đúng `https://<website>/products/<handle>`) và `link_source: "product"`; không có thì không ghi `product_url`, `link_source: "default"`. `link` (tuỳ chọn) = link đã đặt trong caption. `check-post.mjs` kiểm link là https, đúng website hoặc `product_url`, cảnh báo khi bài có `product_url` mà caption vẫn dùng website.
- LinkedIn: xem `references/linkedin.md`.
- Nền tảng khác: Instagram caption không bấm được, giữ quy tắc hiện có (không "link in bio", không dán link); Pinterest/kênh có ô link đích riêng thì điền cùng link đã chọn ở trên.
- CTA: đoạn riêng, không ký hiệu ↗. Lời theo loại bài; bài giới thiệu thương hiệu không gọi "this piece".
- Hashtag: dòng cuối. Bản EN chọn tag tự nhiên, không dịch từng tag VN.

## Độ dài (dài ngắn lẫn lộn)
Bài thật trên mạng xã hội phần lớn rất ngắn (trung vị chỉ vài chục ký tự, bài dài là ngoại lệ). Caption của dự án cũng phải có bài ngắn, bài vừa, bài dài xen kẽ như vậy. Độ dài tính theo THÂN BÀI (không kể tagline, website, CTA, hashtag); các khối footer giữ đúng bố cục ở trên.
- XS (rất ngắn): 1 đến 2 câu, khoảng 40 đến 150 ký tự. Một quan sát, một câu nói hoặc một chi tiết; CTA rút còn một câu ngắn.
- S (ngắn): 1 đến 2 đoạn, khoảng 150 đến 350 ký tự.
- M (vừa): 2 đến 3 đoạn, khoảng 350 đến 700 ký tự.
- L (dài): 3 đến 5 đoạn, khoảng 700 đến 1.100 ký tự. Chỉ khi bài có nhiều điều đáng kể; không kéo dài cho đủ.
Cách chọn:
- Mỗi bài chọn một lớp độ dài, khác lớp của bài ngay trước nó (nếu biết). Không có lớp nào "mặc định".
- Trong 5 bài liên tiếp phải có ít nhất 1 bài XS hoặc S và ít nhất 1 bài M hoặc L; khoảng 1 bài trong 3 là XS. Bài thật trên mạng xã hội phần lớn rất ngắn nên XS phải luôn phổ biến.
- Lớp độ dài đi cùng style (writing-styles.md) nhưng không bị trói: một style có thể viết ngắn hoặc dài. Ngắn không có nghĩa là bỏ dữ kiện cần thiết; thiếu chỗ thì bỏ ý phụ, không nén chữ.
- Ghi lớp độ dài vào ghi chú bài nếu catalog có chỗ, để bài sau chọn khác.

## Story, thơ và cách phối
- Các style là danh sách mở tại [writing-styles.md](writing-styles.md): story đời thường, thơ kết hợp story, câu hỏi ẩn dụ và các hướng sẽ bổ sung sau. Chọn theo yêu cầu từng bài; style mới không thay mặc định mọi bài.
- Giọng ưu tiên: có tình huống đời thường rõ, kể liền mạch và gần gũi. Đưa sản phẩm vào đúng chỗ trong câu chuyện, rồi giúp người đọc hình dung nó trong nhà mình; tránh chuyển đột ngột từ cảm xúc sang liệt kê cấu tạo.
- Thơ kết hợp story là một lựa chọn người dùng đã thích. Khi hợp nội dung hoặc được yêu cầu, có thể mở bằng một đoạn thơ ngắn rồi nối sang văn xuôi. Thơ phải rõ nghĩa, nhịp tự nhiên, hình ảnh liên quan đến cảnh; không ép vần, đảo từ khó hiểu hoặc biến mọi bài thành lục bát. EN giữ hình ảnh và cảm xúc, không ép dịch vần.
- Story cần nói rõ ai đang làm gì hoặc khoảnh khắc nào đang diễn ra; tránh cụm mơ hồ như "về ngày của người bên cạnh", "mỗi người một việc" khi muốn kể sự gần gũi. Dùng hành động/chi tiết dễ hình dung, không thêm lời giải thích cảm xúc sau mọi câu.
- Có thể gợi một tình huống sử dụng hợp lý (cảnh dùng mẫu: brief.md, mục "Quy tắc riêng sản phẩm"), nhưng không biến thành trải nghiệm đã xảy ra của khách hàng/người sáng lập hoặc khẳng định hoạt động, đạo cụ không có căn cứ trong ảnh.
- Khi phù hợp, thêm một ý ngắn về phong cách hoặc cách phối trong không gian để người đọc biết sản phẩm hợp với không gian nào. Chọn dựa trên quan hệ nhìn thấy giữa vật liệu, hình dáng, màu, ánh sáng và đồ xung quanh. Nói cách phối cụ thể trước; tên phong cách là gợi ý diễn giải, không phải dữ kiện sản phẩm được chứng nhận.
- Chỉ nêu tên phong cách khi đủ rõ và hữu ích; thường một hướng là đủ. Không gán mặc định một nhãn cho mọi sản phẩm; nếu chưa rõ, mô tả cách phối mà không gán nhãn. Cách phối và nhãn hợp với sản phẩm của dự án: brief.md, mục "Quy tắc riêng sản phẩm".
- Dữ kiện sản phẩm (vật liệu, kích thước, màu, giá, thời gian giao) chỉ nói khi có trong brief.md hoặc nguồn; không suy từ ảnh. Không nhồi mọi chính sách vào một bài.
- Nhịp tham khảo: mở bài theo style đã chọn → tình huống → sản phẩm trong cảnh → gợi cách phối → footer/CTA. Đây là hướng dẫn nối ý cho bài vừa và dài; bài XS/S chỉ giữ một hai ý, không đi hết chuỗi. Không phải số đoạn hay công thức bắt buộc; bỏ/gộp phần thừa để bài gọn và không trùng nhịp với các bài gần nhất.
- CTA nối với câu chuyện và nhu cầu vừa gợi; hashtag theo trọng tâm cuối cùng. Chỉ thêm tag phong cách khi bài thật sự nói về phong cách đó, không cố định một tag phong cách cho mọi bài.

## Lời mời cuối bài (CTA)
- Ngắn nhưng đủ ý, mềm và liền mạch như đang trò chuyện. Thường 1-2 câu đầy đủ là đủ để nối câu chuyện với một bước tiếp theo; không rút thành câu cụt để ép ngắn, cũng không viết dài chỉ để AI của nền tảng đọc.
- Tránh cách chào bán đột ngột như "Thích mẫu này?" / "Like this one?" rồi lập tức yêu cầu nhắn tin. Gợi nhu cầu hoặc hoàn cảnh của người đọc trước khi mời trao đổi; câu hỏi vẫn dùng được nếu tự nhiên và đầy đủ, không phải câu móc chú ý mặc định.
- Bám đúng trọng tâm bài và bộ ảnh cuối: không gian, nhu cầu hoặc chi tiết vừa kể. Nếu vật thể/hoạt động chưa rõ thì không dùng nó làm lý do mời mua hay nhắn tin.
- Mời đồng hành bằng ngôn ngữ gần gũi khi hợp ngữ cảnh, thay vì mặc định giọng "tư vấn sản phẩm". Giọng "mình cùng chọn" là một lựa chọn, không phải câu bắt buộc cho mọi bài.
- Có thể dùng lời mời nhẹ như "nếu bạn đang tìm...", "bạn có thể kể...", "rất vui được cùng bạn..." khi phù hợp. Đây là hướng giọng, không phải kho câu để thay tên sản phẩm; tránh cho cả loạt bài cùng một cách mở và kết CTA. EN ưu tiên lời mời trọn ý, không dịch máy móc từng từ hoặc cố dùng câu rút gọn.
- Không dùng chung câu "Nhắn tin để tìm hiểu thêm về sản phẩm", không chỉ thay tên sản phẩm trong một mẫu. Không ép mọi bài mở CTA bằng câu hỏi, cũng không mặc định yêu cầu gửi ảnh phòng; chỉ đề nghị thông tin thật sự giúp bước tiếp theo.
- Bước hành động phải phù hợp mục đích bài, không hứa thêm dịch vụ/chính sách chưa có nguồn. CTA tiếng Anh viết tự nhiên theo US English, giữ cùng ý với bản Việt.
- Khi chỉ sửa CTA, giữ thân bài, tagline, website, hashtag và ảnh đã chốt. Nếu câu chuyện lệch ảnh thì sửa đúng phần sai và đồng bộ VN/EN, không thay cả bài không cần thiết.

## File
- UTF-8, chỉ chứa caption để copy: không nhãn ngôn ngữ, ghi chú, Markdown, font Unicode giả, emoji trang trí (trừ 🌐).
- Gửi chat: nhãn **Tiếng Việt** và **English (US)** đặt ngoài caption.

## Khi sửa
- Chỉ sửa bố cục/footer: giữ nguyên thân bài, không viết lại để ép khuôn.
- Bản EN giữ đúng dữ kiện, khoảnh khắc, sắc thái của bản VN; không thêm cam kết.
- Bản VN đã duyệt không có nghĩa bản EN mới đã duyệt.
- Bài cũ chỉ để tham khảo giọng, không phải khuôn câu.
