# Máy chủ dự phòng DH Studio Pro

Chỉ dùng **khi máy chủ chính `apidhstudio.devhouse.vn` hỏng**, ví dụ mất tên miền `.vn` hoặc server sập. Khi máy chủ chính hoạt động lại, app tự quay về và mọi thứ trở lại như cũ.

## Máy chủ dự phòng là gì

- Bản deploy cũ của chính backend NestJS trên **Render**: `https://photo-picker-backend.onrender.com`. Đây là server dùng trước khi chuyển sang server Devhouse.
- **Dùng chung MongoDB Atlas và `JWT_SECRET`** với máy chủ chính. Đã kiểm tra ngày 2026-12-01: `/config/public` trả dữ liệu giống hệt Atlas, và token ký bằng khóa của máy chủ chính vượt qua được bước kiểm tra chữ ký trên Render.
- Vì vậy tài khoản, bản quyền và phiên đăng nhập dùng được ở cả hai nơi, dữ liệu không bao giờ lệch.
- Instance Render miễn phí sẽ ngủ sau khoảng 15 phút không dùng và cần tới khoảng 1 phút để khởi động lại. App chờ tối đa 75 giây khi gọi máy chủ dự phòng.

## Trong lúc dùng dự phòng

| Dùng được | Tạm khóa (app tự chặn, hiện thông báo song ngữ) |
|---|---|
| Đăng nhập (tài khoản đã có), làm mới phiên, đăng xuất | **Đăng ký tài khoản mới** |
| Kiểm tra gói / bản quyền, kích hoạt license key | **Thanh toán**: webhook SePay chỉ gửi về domain chính, nên đơn sẽ không được xác nhận |
| Quên mật khẩu, kho tài nguyên, showcase, góp ý | Đồng bộ thời gian thực (socket.io chỉ nối vào máy chủ chính) |

## Hành vi trong app (từ bản 4.2.2)

1. Máy chủ chính không phản hồi 3 lần liên tiếp thì app hiện màn hình bảo trì kèm nút **"Chuyển sang máy chủ dự phòng"**. Nút này không hiện khi bảo trì có chủ đích (`"maintenance": true`).
2. Khách đọc danh sách giới hạn rồi xác nhận. App gọi `/health` của Render, chờ tối đa 75 giây để server kịp khởi động, rồi mới chuyển.
3. Trong lúc dùng dự phòng, góc trái dưới hiện nhãn "Máy chủ dự phòng". App vẫn kiểm tra máy chủ chính, lâu nhất 5 phút một lần.
4. **Máy chủ chính qua 2 lần kiểm tra liên tiếp thì app tự quay về.**
5. Nếu Render cũng không phản hồi, app quay lại màn hình bảo trì.

## Bật / tắt từ xa

Trong `photo-picker-status.json` trên nhánh `main`:

- `"fallbackApiUrl": "https://photo-picker-backend.onrender.com"`: bật (mặc định của bản build).
- `"fallbackApiUrl": ""`: **tắt dự phòng** mà không cần phát hành bản mới.
- App **chỉ chấp nhận đúng host `photo-picker-backend.onrender.com`**, mọi URL khác bị bỏ qua. File trạng thái chỉ dùng để bật/tắt, không thể chuyển mật khẩu của khách sang máy chủ khác. Muốn đổi máy chủ dự phòng thì sửa `ALLOWED_FALLBACK_HOSTS` và `DEFAULT_FALLBACK_API_URL` trong `src/core/services/serverRouting.ts` rồi phát hành bản mới.

## Bảo trì

- **Không xóa service `photo-picker-backend` trên Render**, và giữ biến môi trường `DATABASE_URL` / `JWT_SECRET` trùng với máy chủ chính.
- Khi backend chính đổi code liên quan tới đăng nhập hoặc gói, nên cập nhật bản trên Render cho giống.
- `ops/backup-atlas-to-server.sh`: sao lưu một chiều Atlas → MongoDB trên server (tùy chọn, chạy bằng cron trên server).
