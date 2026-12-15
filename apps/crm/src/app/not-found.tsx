import Link from 'next/link'

export default function NotFound() {
  return (
    <main className="auth">
      <div className="card stack">
        <h1>Không tìm thấy trang</h1>
        <p className="muted">Trang không tồn tại hoặc không có trong CRM này.</p>
        <Link className="button button-quiet" href="/">Về trang chính</Link>
      </div>
    </main>
  )
}
