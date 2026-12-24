# Kho Ý: hướng dẫn cài đặt

Nhắn ý tưởng, kiến thức qua WhatsApp. Tin chữ thành file Google Docs; ảnh, giọng nói, video và tệp được giữ nguyên bản gốc. Tất cả nằm trong thư mục **Kho Ý** trên Drive của bạn, chia theo *Công việc* và *Cuộc sống*.

Các lệnh dưới đây chạy trong thư mục `kho-y`. Tên nút trên trang Meta và Google có thể thay đổi đôi chút.

## Bước 1. Tạo file cấu hình

```powershell
npm install
```

```powershell
Copy-Item .env.example .env
```

Mở `.env` bằng Notepad. Các bước sau sẽ cho bạn giá trị để điền. File này chứa khóa bí mật, **đừng gửi cho ai và đừng dán vào khung chat**.

- `OWNER_NUMBERS`: số WhatsApp của bạn, ví dụ `0912345678`. Bot bỏ qua mọi số khác.
- `WHATSAPP_VERIFY_TOKEN`: một chuỗi bất kỳ do bạn tự đặt, nên dài và khó đoán.

## Bước 2. WhatsApp

1. Vào https://developers.facebook.com, đăng ký tài khoản nhà phát triển, chọn **Create App**.
2. Chọn mục đích **Connect with customers through WhatsApp**, rồi chọn hoặc tạo hồ sơ doanh nghiệp.
3. Ở **API Setup**, Meta cấp một **số thử nghiệm**. Chép **Phone number ID** vào `WHATSAPP_PHONE_NUMBER_ID`.
4. Ở ô **To**, thêm số WhatsApp của bạn và xác nhận nếu được yêu cầu.
5. Bấm **Generate access token**, chép vào `WHATSAPP_TOKEN`. Mã này hết hạn nhanh. Để dùng lâu hơn, vào **Business Settings > System users**, tạo người dùng hệ thống, gán ứng dụng và tài khoản WhatsApp, rồi tạo token với ba quyền `business_management`, `whatsapp_business_messaging`, `whatsapp_business_management`.
6. Vào **App settings > Basic**, chép **App secret** vào `WHATSAPP_APP_SECRET`.

## Bước 3. Google Drive

1. Vào https://console.cloud.google.com, tạo một dự án và bật **Google Drive API**.
2. Vào **Google Auth Platform**, khai báo tên ứng dụng, chọn đối tượng **External**.
3. Ở **Audience**, chuyển sang **In production** (Publish app). Nếu để **Testing**, kết nối có thể hết hạn sau 7 ngày. Phần mềm chỉ xin quyền `drive.file`, tức là chỉ thấy file do chính nó tạo.
4. Ở **Clients**, tạo client loại **Desktop app**. Chép ID và secret vào `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
5. Chạy lệnh sau, mở đường dẫn hiện ra và đồng ý:

```powershell
npm run google
```

## Bước 4. Chạy

Kiểm tra cấu hình (không gửi tin, không tạo file):

```powershell
npm run kiem-tra
```

Khởi động và để cửa sổ này mở:

```powershell
npm start
```

## Bước 5. Nối WhatsApp với máy của bạn

Meta cần một địa chỉ HTTPS công khai. Để thử, dùng Cloudflare Tunnel. Cài một lần:

```powershell
winget install Cloudflare.cloudflared
```

Mở cửa sổ PowerShell thứ hai:

```powershell
cloudflared tunnel --url http://localhost:3000
```

Lệnh in ra địa chỉ dạng `https://....trycloudflare.com`. Trong ứng dụng Meta, mở **WhatsApp > Configuration > Webhook**:

- **Callback URL**: địa chỉ đó thêm `/webhook` ở cuối
- **Verify token**: đúng chuỗi `WHATSAPP_VERIFY_TOKEN`
- Đăng ký (Subscribe) trường **messages**

Địa chỉ này **đổi mỗi lần chạy lại**, khi đó phải cập nhật Callback URL. Muốn địa chỉ cố định thì cần tên miền riêng hoặc máy chủ.

Giờ hãy nhắn cho số thử nghiệm: `Ý tưởng: tặng gói vệ sinh máy cho khách cũ #congviec`

## Cách dùng

| Nhắn | Kết quả |
|---|---|
| Bất cứ điều gì | Lưu thành ghi chú |
| Ảnh, giọng nói, video, tệp | Lưu bản gốc lên Drive, kèm chú thích nếu có |
| `tìm: khách cũ` hoặc `? khách cũ` | Tìm lại, gõ không dấu cũng được |
| `gần đây` | 10 ghi chú mới nhất |
| `xóa` | Bỏ ghi chú mới nhất (file Drive vào Thùng rác) |
| `lưu: ...` | Luôn lưu, dù nội dung là câu hỏi |
| `trợ giúp` | Xem hướng dẫn |

Thêm `#congviec` hoặc `#cuocsong` để chọn nhóm. Không có thẻ và không bật AI thì ghi chú vào *Cuộc sống*.

## Bật AI (không bắt buộc)

AI tự đặt tiêu đề, tóm tắt, chọn nhóm, gắn thẻ, và trả lời câu hỏi như "Tháng trước tôi có ý tưởng gì về khách cũ?".

1. Cần tài khoản Claude Console (khác tài khoản claude.ai), tính phí theo lượng dùng.
2. Đăng nhập bằng `ant auth login` (tải công cụ `ant` cho Windows tại https://github.com/anthropics/anthropic-cli/releases), hoặc tạo khóa API và điền `ANTHROPIC_API_KEY`.
3. Đặt `AI=bat` trong `.env` và khởi động lại.

Khi bật, nội dung tin nhắn được gửi tới Anthropic. Model mặc định, Claude Opus 5.6, yêu cầu lưu dữ liệu 30 ngày. Nếu model từ chối một yêu cầu, API tự chuyển sang model dự phòng. Đổi model ở `AI_MODEL`. Nếu AI lỗi, ghi chú vẫn được lưu theo cách thường.

**Nếu bạn dùng `ant auth login` trên máy có Claude Code:** khi Claude Code báo `/login` của nó sắp hết hạn hoặc đã hết, hãy chạy `/login` trước khi tiếp tục. Nếu không, nó có thể tự chuyển sang đăng nhập này, gửi cuộc trò chuyện tới tổ chức Console của bạn và tính phí ở đó.

## Cần biết

- **Chi phí WhatsApp:** Meta cho mỗi số 1.000 tin trả lời miễn phí mỗi tháng, vượt mức thì tính phí.
- **Quy định AI của Meta:** cấm dùng nền tảng để cung cấp AI khi AI là chức năng chính; không áp dụng khi AI chỉ là phần phụ. Meta toàn quyền quyết định. Phần mềm này lấy lưu trữ làm chính, nhưng không ai bảo đảm được cách Meta đánh giá. Tắt AI là cách an toàn nhất.
- **Dữ liệu để tìm kiếm** nằm ở `data/kho-y.db` trên máy. Sửa file trên Drive không làm thay đổi kết quả tìm kiếm. Hãy sao lưu thư mục `data`, và đừng chia sẻ nó vì có chứa quyền truy cập Drive.
- **Máy tắt** thì bot không trả lời. Meta gửi lại tin trong tối đa 7 ngày, miễn là địa chỉ webhook không đổi.
- **Tìm ảnh, giọng nói, tệp:** bot chỉ tìm theo chú thích và tên tệp, chưa đọc chữ trong ảnh và chưa chuyển giọng nói thành chữ. Hãy thêm chú thích, ví dụ gửi ảnh kèm dòng `mẫu bảng hiệu #congviec`. Gửi nhiều ảnh một lần thì mỗi ảnh là một ghi chú riêng.
- **Tệp trên máy:** tệp chỉ nằm tạm trong `data/media` và được xóa sau khi lên Drive thành công.
- Chưa hỗ trợ Zalo, nhãn dán, vị trí và danh bạ.
