/** Khung chờ hiện ngay khi bấm sang trang khác, trong lúc máy chủ chuẩn bị dữ liệu. */
export default function Loading() {
  const line = (width: string, height = 12) => <span className="skeleton" style={{ width, height }} />
  return (
    <div className="page-loading" role="status" aria-label="Đang tải trang">
      <header>{line('min(320px, 60%)', 26)}{line('min(460px, 80%)', 14)}</header>
      <div className="grid">
        {[0, 1, 2, 3].map(index => <div key={index} className="card">{line('40%')}{line('70%', 24)}{line('55%')}</div>)}
      </div>
      <div className="card">{line('30%', 16)}{[0, 1, 2, 3, 4].map(index => <span key={index}>{line(`${92 - index * 9}%`)}</span>)}</div>
    </div>
  )
}
