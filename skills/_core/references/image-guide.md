# Ảnh content

Đọc skill imagegen hiện hành trước khi tạo/sửa.

## Sản phẩm và cảnh
- Ảnh sản phẩm quyết định thiết kế: giữ dáng, cấu tạo, màu, tỉ lệ và các chi tiết nhận diện ghi trong brief.md, mục "Quy tắc riêng sản phẩm". Không đổi loại hay công năng sản phẩm, không thêm chi tiết không có trong ảnh gốc.
- Ánh sáng, cách đặt/gắn và lỗi hay gặp riêng của sản phẩm: theo cùng mục đó trong brief.md.
- Ảnh phòng quyết định cảnh. Giữ kiến trúc, ánh sáng, đồ không liên quan. Chỉ chỉnh cục bộ khi cần đặt sản phẩm hợp lý. Không tự chuyển đạo cụ từ ảnh sản phẩm sang phòng hoặc thêm đồ.
- Đổi góc mặc định vẫn cùng phòng: đổi vị trí/hướng máy, cỡ cảnh, tiêu cự và điểm nhấn rõ rệt. Thư viện góc: [camera-angles/index.html](camera-angles/index.html) và camera-angles/catalog.json. Hero là vai trò ảnh, không phải góc máy.

## Sản phẩm hợp bối cảnh (mọi thương hiệu)
- Mỗi loại sản phẩm chỉ đặt vào bối cảnh nơi nó thật sự được dùng. Sản phẩm dành cho kinh doanh (biển quán bar/cocktail, café, logo cửa hàng, "Open", menu, biển salon) đặt ở **địa điểm kinh doanh thật** (quầy bar, nhà hàng, café, salon, cửa hàng, địa điểm sự kiện), **không** đặt trong nhà ở. Bối cảnh nhà ở (phòng ngủ, phòng khách, phòng trẻ, góc nhà) chỉ dùng sản phẩm cá nhân (tên cặp đôi, tên gia đình, tên bé, câu tình yêu/cưới, chữ ngắn kiểu "Good Vibes", chữ theo phòng).
- Bảng ghép loại sản phẩm ↔ bối cảnh của từng thương hiệu nằm trong brief.md mục 10.
- **Bước ý tưởng kiểm cặp này trước khi làm ảnh:** sai cặp thì đổi cảnh cho đúng hoặc bỏ ý; không dựng ảnh rồi mới sửa.

## Album: góc khác hoặc cảnh khác (mọi thương hiệu)
Bài có 2 ảnh trở lên (album) thuộc một trong hai kiểu; ảnh 1 (ảnh bìa) làm giống nhau ở cả hai:
- **Góc khác (angle):** cùng một cảnh, cùng khoảnh khắc; mỗi ảnh thêm là một góc/cỡ cảnh khác (cận cảnh chi tiết, góc rộng hơn, góc chéo).
- **Cảnh khác (scene):** cùng một sản phẩm (cùng dáng, chữ từng ký tự, màu, chất liệu, kích thước thật) đặt ở **bối cảnh khác** ở mỗi ảnh thêm; mỗi ảnh một nơi dùng thật của sản phẩm đó, kèm đạo cụ hợp cảnh, ánh sáng tự nhiên, ảnh đời thật.
- **Bối cảnh của kiểu "cảnh khác" theo bảng của thương hiệu:** loại bảng/đồ ↔ bối cảnh ở brief.md mục 10 ("Loại bảng ↔ bối cảnh", "Cảnh dùng mẫu", "Loại đồ ↔ phòng"). Chỉ chọn cảnh cột "được dùng"; không bao giờ đặt sản phẩm vào cảnh cột "Không dùng" (vd biển quán bar không vào nhà ở). Sản phẩm chỉ hợp một loại cảnh thì chọn các kiểu khác nhau trong loại đó (quầy bar khác, góc khác của quán) thay vì phá bảng.
- **Nhất quán (cả hai kiểu):** cùng sản phẩm và cùng chữ ở mọi ảnh; cùng kích thước thật (không phóng to, so với đồ xung quanh đúng cỡ như mục "Tỉ lệ trong khung hình"); mọi quy tắc của thương hiệu vẫn áp dụng (logo, chữ tiếng Anh, không người, photorealism). Kiểu "cảnh khác": không lặp cảnh giữa các ảnh (khác ảnh 1 và khác nhau từng đôi); kiểu "góc khác": không đổi cảnh.
- **Chọn kiểu:** tool chọn ngẫu nhiên cho từng bài khi tạo nháp (mặc định 50/50), có thể ép bằng Settings, tuỳ chọn Album ở Run tab hoặc `--album angle|scene|random`. Bài chỉ có 1 ảnh bỏ qua. Cảnh cho ảnh thêm do agent chọn theo bảng ở bước ý tưởng (`album_scenes`) hoặc bước ảnh (dòng "NEW SCENE FOR THIS IMAGE:" trong prompt-0N.txt).

## Kích thước thật và chữ trên sản phẩm (mọi thương hiệu)
- **Cỡ theo bối cảnh:** nhà ở dùng cỡ nhỏ/vừa (khoảng 40-75 cm / 16-30 in ngang), hẹp hơn món đồ bên dưới (đầu giường, tủ, sofa), chừa khoảng tường rõ phía trên và hai bên, không bao giờ kéo từ sàn tới trần. Địa điểm kinh doanh (café, salon, cửa hàng, quầy bar, sự kiện) được dùng cỡ vừa/lớn. Prompt ghi cả cỡ đã chọn **và** phép so sánh, vd "about 60 cm wide, about half the width of the 120 cm (47 in) cabinet below, clear wall above and on both sides".
- **Kích thước thật:** mỗi ảnh đặt sản phẩm đúng cỡ thật của nó (`product_size`, lấy theo `product_images.size_source` trong brand.json: bảng kích thước trong brief.md mục 5/10, trang sản phẩm hoặc file dữ liệu sản phẩm; không rõ thì chọn một cỡ chuẩn trong danh sách cỡ của thương hiệu). Prompt ghi rõ cỡ (cm và inch) và so với đồ có tên trong cảnh (giường, bàn, quầy, cửa, sofa...), vd "about 90 cm (36 in) wide, about half the width of the 180 cm (71 in) bed headboard". Phối cảnh đúng mặt tường/sàn, bóng đổ và quầng sáng (đèn) đúng chỗ, không phóng to cho dễ nhìn.
- **Sản phẩm có chữ theo yêu cầu khách** (vd bảng neon tên, logo, tên quán; bật mặc định khi brief.md mục 10 có khối "### Sign wording rules" có bảng, chế độ theo tên cột). **Chế độ placeholder** (bảng có cột "placeholder"): bảng hiện đúng chữ giữ chỗ của dòng sản phẩm (vd "Your Name"), đúng kiểu chữ/màu/số dòng, cảnh lấy từ cột scene của dòng đó; caption không trích chữ giữ chỗ như tên khách. **Chế độ scene** (cột scene_type + sign wording): KHÔNG chép chữ mẫu/placeholder của ảnh gốc ("Your Names", "Your Logo", "Your Bar Name"...). Chọn một chữ hợp cảnh (`sign_text`): tên cặp đôi cho bảng cưới/phòng ngủ, tên quán café/tiệm nghe thật cho bảng logo, tên quầy bar tại gia..., giữ đúng kiểu chữ, màu, bố cục và số dòng của sản phẩm. Không dùng tên thương hiệu có thật của bên thứ ba, không đặt tên/logo của chính thương hiệu lên sản phẩm. Prompt ghi "replace the placeholder text with exactly: <sign_text>". Caption nhắc đúng chữ đó.
- Kiểm ảnh: sai cỡ so với đồ xung quanh, sản phẩm không hợp bối cảnh (biển kinh doanh trong nhà ở), còn chữ placeholder hoặc sai chữ `sign_text` thì làm lại.

## Tỉ lệ trong khung hình (mọi thương hiệu)
AI tạo ảnh hay vẽ sản phẩm TO HƠN thật dù prompt có cỡ thật. Prompt và bước kiểm phải có số tỉ lệ, không chỉ "đúng cỡ".
- **Vật so sánh:** prompt luôn gọi tên một món đồ trong cảnh **kèm cỡ thật của nó**, vd "the 4-seat wooden table below, 120 cm (47 in) wide". Không viết "about as wide as the table": câu đó mời AI vẽ sản phẩm to bằng món đồ.
- **Giới hạn mặc định** (đồ treo/đặt trên tường; thương hiệu đổi được ở `product_images.size_limits` trong brand.json, `null` = bỏ giới hạn đó):
  - chiều ngang sản phẩm ≤ 60% món đồ bên dưới/cạnh nó (bàn, sofa, giường, quầy, tủ): rõ ràng hẹp hơn;
  - ≤ khoảng 40% chiều ngang mảng tường nhìn thấy;
  - chừa tường phía trên ≥ 20% chiều cao sản phẩm, và chừa tường hai bên; không bao giờ kéo từ sàn tới trần hay mép tới mép.
- **Khung hình:** mặc định là ảnh phòng/toàn cảnh, sản phẩm chiếm khoảng 20-35% chiều ngang ảnh. Chỉ bài cận cảnh (close-up, chủ đích chụp chi tiết) mới được để sản phẩm đầy khung.
- **Scene-swap new-scene:** ảnh tham khảo thường là ảnh cận (sản phẩm đầy khung). KHÔNG giữ tỉ lệ đầy khung đó; lùi máy, đặt sản phẩm đúng cỡ thật trong phòng. Prompt ghi: "the reference photo is a close-up: do NOT keep its frame-filling scale". (keep-scene giữ khung hình gốc, không đo tỉ lệ.)
- **Đo sau khi tạo:** xem ảnh, ước chiều ngang sản phẩm so với vật so sánh và so với khung. Vượt giới hạn thì tạo lại **một** lần với "make the product about N% smaller"; vẫn vượt thì báo, không giao.

## Ảnh như đời thật (Photorealism, mọi thương hiệu)
Cảnh phải trông như ảnh chụp đời thật, không phải ảnh dựng/render (đối xứng hoàn hảo, sạch kiểu showroom, ánh sáng không tì vết là dấu hiệu render). Prompt luôn có các ý sau (giữ nguyên luật tỉ lệ ở trên):
- Ảnh chụp ngẫu hứng bằng điện thoại hoặc DSLR, ngang tầm mắt người đứng trong phòng; bố cục hơi lệch tâm, hơi nghiêng/cắt khung cũng được; không đối xứng hoàn hảo.
- Ánh sáng hỗn hợp tự nhiên: đèn trong phòng + cửa sổ/ánh sáng môi trường; phơi sáng thật, không HDR, không quá bão hoà; có chút hạt/nhiễu.
- Vật liệu thật có dấu dùng: trầy, dấu tay, sơn không đều, mép mòn, vải hơi nhăn. Không bóng kiểu CGI/3D, không sạch kiểu showroom.
- Chi tiết đời sống hợp nơi chốn (khăn giấy, menu, chai gia vị, áo khoác vắt ghế, ly uống dở), hơi bừa một chút; sản phẩm vẫn là chủ thể.
- Người: tuỳ chọn, chỉ một phần trong khung hoặc mờ ở hậu cảnh; không bao giờ mặt rõ nét hay người nhận ra được.
- Sản phẩm phát sáng (neon, đèn): quầng mềm, loang nhẹ và đổ màu lên tường gần, phản chiếu nhẹ trên mặt bóng; chữ vẫn nét. Sản phẩm luôn nét.
- Xem ảnh: còn trông như render thì tạo lại một lần.

## Logo thương hiệu (bắt buộc, mọi thương hiệu)
- KHÔNG BAO GIỜ đặt logo/tên thương hiệu lên sản phẩm (không tem, nhãn, thẻ, khắc, in, dán trên sản phẩm hay giá/tấm nền của sản phẩm), cũng không đưa vào cảnh (biển, tường, khăn, bao bì).
- Ảnh nguồn có watermark/huy hiệu logo (thường do web gắn lên ảnh, không phải chi tiết thật của sản phẩm): coi là lớp phủ, KHÔNG phải chi tiết nhận diện; khi tạo ảnh phải bỏ nó khỏi sản phẩm. Prompt ghi rõ: "remove the <brand> logo/badge from the product; no logos or text other than the product's own design".
- Logo chỉ được phép là watermark phủ riêng lên ảnh, thêm SAU khi tạo (góc ảnh, nhỏ, bán trong suốt), và chỉ khi `brands/<id>/brand.json` đặt `product_images.watermark.enabled: true` (vị trí, độ mờ, file logo theo khai báo đó). Không khai báo hoặc `false` thì ảnh không có logo.
- Kiểm tra ảnh xuất: còn logo/tên thương hiệu trên sản phẩm hoặc trong cảnh thì làm lại, không giao ảnh đó cho tool.

## Vẽ lại từ ảnh tham khảo (scene-swap, tuỳ chọn)
- Chỉ khi `brands/<id>/brand.json` đặt `product_images.reference_redraw.enabled: true`: được lấy ảnh sản phẩm từ bài tham khảo (research, đối thủ); chỉ mẫu thương hiệu thực sự làm được (`only_if_brand_can_produce`).
- **Luôn lấy SẢN PHẨM từ ảnh tham khảo** (đúng bảng/đồ đó: dáng, vật liệu, màu, kiểu chữ) và **luôn bỏ** mọi logo, tên shop, watermark, nhãn size, số điện thoại, giá, chữ phủ lạ; còn sót thì làm lại.
- **Nhìn ảnh tham khảo rồi chọn chế độ** (ghi `ref_has_face: true|false` và `ref_mode`):
  - **Không có mặt người → `keep-scene` (cập nhật chữ):** GIỮ nguyên cảnh/nền/khung hình gốc; THAY chữ trên sản phẩm bằng chữ mới hợp bối cảnh, **cùng ngôn ngữ/chữ viết** với chữ gốc, đúng font, màu, bố cục, số dòng của sản phẩm; không placeholder, không tên thương hiệu bên thứ ba, không tên khách thật. Ghi chữ gốc (`ref_text`) và chữ mới (`sign_text`, phải khác chữ gốc); caption nhắc đúng chữ mới, không nhắc chữ cũ. Không cần đo tỉ lệ (ghi "kept original framing").
  - **Có mặt người (bất kỳ ai nhận ra được) → `new-scene`:** ĐỔI sang cảnh đời thật mới hợp sản phẩm, xoá hẳn mọi người (không dùng người nào trong ảnh của họ); chữ trên sản phẩm giữ nguyên (đúng từng ký tự, không đổi/dịch/sửa). Luật tỉ lệ và "Ảnh như đời thật" vẫn áp dụng; xem ảnh xác nhận không còn người.
- Caption không bịa nghĩa/bản dịch của chữ khi không chắc; khi đó gọi là "the lettering on the sign" và nói về thiết kế, cách đặt làm. Ảnh tham khảo có chữ mẫu ("Your Names"): keep-scene thay bằng chữ thật, new-scene thì không dùng ảnh đó. Người duyệt phải thấy ảnh tham khảo gốc đặt cạnh kết quả. Catalog ghi `inspiration` (nguồn), `mode: "scene-swap"` và `ai_disclosure`.

## Bài học (mọi thương hiệu)
Bài học đã gặp khi làm ảnh và bài social; áp dụng cho mọi dự án.
- Không logo thương hiệu trên sản phẩm; không bao giờ nhãn AI trên bài.
- Sản phẩm hợp bối cảnh: biển kinh doanh chỉ ở địa điểm kinh doanh thật, bảng cá nhân ở nhà; đồ nội thất đúng phòng.
- Cỡ theo bối cảnh + tỉ lệ có số (mục "Tỉ lệ trong khung hình"); kích thước ước lượng (không có số đo thật) phải ghi rõ là ước lượng.
- Sản phẩm chữ theo khách: chữ hợp cảnh đúng kiểu chữ của sản phẩm; không placeholder ("Your Names"), không tên thương hiệu/shop bên thứ ba, không tên khách thật lấy từ ảnh tham khảo (dùng tên tự đặt).
- Scene-swap: sản phẩm luôn lấy từ ảnh tham khảo, xoá mọi logo, tên shop, watermark, điện thoại, giá, chữ phủ lạ; ảnh không có mặt người → keep-scene (giữ cảnh, chữ mới cùng ngôn ngữ chữ gốc); có mặt người → new-scene (cảnh mới, xoá hết người, giữ chữ).
- Caption: bài tham khảo chỉ cho giọng/hook; bố cục luôn theo mục 8 của brief.md.
- Cảnh như ảnh đời thật (mục "Ảnh như đời thật"): lệch tâm, ánh sáng hỗn hợp, vật liệu có dấu dùng, chi tiết đời sống; không render/showroom.
- Xem kỹ từng ảnh trước khi viết caption.

## Chất lượng
- Phong cách chụp sản phẩm trong không gian thật, rõ nhưng tự nhiên như ảnh đời thật (mục "Ảnh như đời thật"); không kế thừa nhiễu/mờ/nén của review. Giữ bố cục gốc khi nâng chất lượng.
- Tránh HDR, viền halo, bề mặt bóng nhựa, chi tiết lặp và CGI. Tái tạo ảnh mờ không chứng minh khôi phục chi tiết thật; không bịa cấu tạo bị che.
- Không tự thêm logo/chữ nếu chưa yêu cầu (logo: xem mục "Logo thương hiệu"). Ảnh xưởng chỉ dùng khi yêu cầu cụ thể.
- Không hứa bật quality/resolution mà công cụ không hỗ trợ; đọc kích thước file trả về.

## Áp dụng cách tạo ảnh từ Product Review

Quy tắc rút từ app Product Review (AGENTS.md mục 1-3, 5 và bước tạo ảnh). Phần dưới tự đủ để dùng, không cần chạy app.

- Trước khi tạo, ghi rõ vai trò từng ảnh: sản phẩm, phòng nền, ảnh chụp trang web. Ảnh chụp trang chỉ để đối chiếu, không đưa giao diện vào ảnh xuất.
- Khi ghép hai ảnh: ảnh phòng kiểm soát bố cục, kiến trúc, hướng máy và đồ đang có; ảnh sản phẩm kiểm soát hình dáng, màu và chi tiết nhận diện. Không mang phòng/đạo cụ của ảnh sản phẩm sang ảnh phòng.
- Prompt đi theo thứ tự: yêu cầu chỉnh ảnh; phòng nền và phần phải giữ; sản phẩm và chi tiết phải giữ; vị trí/tỉ lệ/phối cảnh; ánh sáng cục bộ/bóng tiếp xúc; yêu cầu ảnh xuất. Sản phẩm đặt hoặc gắn hợp lý theo phối cảnh, kích thước hợp không gian, không bị kéo dài chỉ để che vật cũ.
- Nâng chất lượng là yêu cầu riêng: làm rõ bề mặt và chi tiết nhìn thấy, giảm nhiễu/nén, cân bằng sáng tự nhiên, giữ màu vật liệu. Không kế thừa yêu cầu giữ nhiễu/mờ hay chất chụp điện thoại của ảnh review. Không phóng file rồi gọi là khôi phục chi tiết thật, không hứa khôi phục phần bị che.
- Đồ trang trí và đồ trong phòng chỉ là bối cảnh nếu chưa có dữ kiện bán kèm; không tuyên bố chúng đi kèm sản phẩm. Phụ kiện thật đi kèm: brief.md, mục "Sản phẩm".
- Lưu nguyên ảnh đầu vào, vai trò, SHA256 và kích thước. Nếu ảnh người dùng chỉ định thiếu/hỏng thì báo rõ; không âm thầm đổi nguồn. Ảnh nhỏ không tự động bị loại, nhưng giới hạn chi tiết phải được ghi nhận.
- Mỗi ảnh được yêu cầu có một lượt tạo; xác minh có file đọc được và đúng đầu vào. Không tự chấm thẩm mỹ hoặc lặp tạo. Khi lỗi/timeout, kiểm tra kết quả đã lưu trước khi thử lại để tránh tạo trùng.

## Tạo nhiều ảnh song song (mọi thương hiệu)

Mục tiêu: tạo nhanh, không chờ từng ảnh. Một trình duyệt = một agent; song song nằm bên trong công cụ tạo ảnh.

**Google Flow** (Flow chạy nhiều prompt cùng lúc, tự xếp hàng phần dư; không tự đặt giới hạn số prompt):
1. Mỗi lượt chạy chỉ một dự án Flow (hoặc một dự án cho mỗi thương hiệu). Chọn Hình ảnh, 1:1, x1 một lần.
2. Lấy danh sách ảnh cần làm theo đúng thứ tự gửi: `node scripts/draft.mjs flow-queue` (mỗi mục có `tag` = `<mã bài>#<số ảnh>`, prompt rút gọn, ảnh tham khảo, lệnh đăng ký).
3. Đợt 1: gửi prompt ảnh bìa (n=1) của MỌI bài, mỗi bài đính ảnh tham khảo một lần (n=1). **Gửi theo nhịp của người thật, không dồn dập** (Flow từng chặn "hoạt động bất thường" khi gửi 40+ prompt liên tiếp): chia thành nhóm 3–4 ảnh; giữa hai prompt trong nhóm nghỉ ngẫu nhiên 5–12 giây (`browser_wait_for` với `time`, mỗi lần một số khác nhau, không đều đặn); xong nhóm thì chờ ảnh của nhóm đó ra (khoảng 30 giây), nghỉ thêm 20–45 giây ngẫu nhiên rồi mới sang nhóm kế. Không gửi quá khoảng 8 prompt trong 2 phút.
4. Đợt 2: ảnh phụ của album (n=2..4) lấy ảnh bìa của chính bài đó làm tham khảo (từ dự án Flow), gửi theo cùng nhịp như đợt 1 (nhóm 3–4 ảnh, nghỉ ngẫu nhiên giữa prompt và giữa nhóm). Ảnh phụ phải sau ảnh bìa vì cần ảnh bìa. Sau mỗi nhóm tải và đăng ký luôn ảnh của nhóm (xem mục 6–7) để lỡ bị chặn giữa chừng thì phần đã xong không mất.
5. Mỗi ảnh album một prompt riêng (một lượt gửi cho mỗi ảnh). Chỉ dùng x2/x3/x4 khi các ảnh là biến thể của CÙNG một prompt (cùng cảnh, cùng góc, chỉ chọn bản đẹp nhất); album "góc khác" hay "cảnh khác" thì mỗi ảnh có prompt khác nhau nên không dùng x2-x4.
6. Tải xuống theo nhóm: lấy từng thẻ ảnh (nghỉ ngẫu nhiên 2–5 giây giữa hai lần tải), tải JPG 1K. Tên file do Flow đặt, KHÔNG dùng để ghép. Ghép ảnh với bài bằng chữ prompt hiển thị trong màn hình chi tiết của thẻ: mỗi prompt trong một lượt chạy đều khác nhau (cảnh, chữ biển, ảnh tham khảo), so với danh sách `flow-queue` theo `tag`. Không dựa vào thứ tự thẻ trên lưới (Flow xếp theo thời điểm xong, không theo thứ tự gửi) và không thêm mã vào prompt (mã có thể bị vẽ vào ảnh).
7. Đăng ký một lần: ghi `map.json` `[{"id":"<mã bài>","n":1,"from":"<file tải>"}, ...]` rồi `node scripts/draft.mjs register-batch --map map.json`. Ảnh nào báo lỗi hoặc Flow từ chối: chỉ gửi lại đúng prompt đó (một lượt chờ nhỏ), đăng ký bổ sung, không làm lại cả đợt. Từ chối do chính sách, hết credit, đăng nhập: dừng và báo như cũ, không thử lại liên tục.

**Codex**: các bài chạy song song theo số lượt chung (`codex.concurrency`), và ảnh phụ trong một bài cũng chạy song song trong cùng giới hạn đó. Không tự mở thêm tiến trình ngoài `image-batch`.

Các quy tắc ảnh khác (không logo lên sản phẩm, chữ tiếng Anh, album góc/cảnh) giữ nguyên cho mọi cách tạo ảnh. Chi tiết kỹ thuật lệnh: docs/flow-images.md của công cụ.

## Lưu
- Ảnh gốc, prompt, hash: giữ trong thư mục làm việc của tool (workspace/), không trong brands/<id>/. Không phóng pixel rồi gọi là thêm chi tiết thật.
- Không tự chấm thẩm mỹ bằng AI hoặc lặp tạo để thử. Sửa theo yêu cầu thì lưu bản mới, bản trước vào archive; không đánh dấu duyệt thay người dùng.
- Sửa từ ảnh gốc để hạn chế tích lũy sai lệch. chỉ giao ảnh hiện tại đã làm sạch.
- Ảnh tải từ web có ghi nguồn để tham khảo, không mặc định được phân phối lại.

## Xuất ảnh
Mọi ảnh xuất qua `node scripts/skill/clean-image.mjs <gốc> <xuất>` theo [output-check.md](output-check.md). Chữ trên ảnh luôn tiếng Anh, không làm bản tiếng Việt (bản tiếng Việt chỉ có ở `content-vn.txt`).

- Không thêm hãng/mẫu máy ảnh, thông số hay ngày chụp giả.
- Giữ kích thước, màu, chi tiết nếu không có yêu cầu đổi. Xử lý local, không tải ảnh lên dịch vụ bên thứ ba để xóa metadata.
- Không tuyên bố đã xóa watermark ẩn trong điểm ảnh hay đã qua bộ nhận diện AI. Nhãn do nền tảng quyết định.
