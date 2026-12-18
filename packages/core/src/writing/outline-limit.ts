// Tách riêng để giao diện CRM dùng được mà không kéo theo mã phía máy chủ.

/** Trần token đầu ra mặc định của bước lập dàn ý. */
export const outlineTokenLimit = 2_048
/** Khoảng cho phép khi quản trị chỉnh giới hạn dàn ý của từng model viết bài. */
export const outlineTokenRange = { min: 1_024, max: 32_768 }
