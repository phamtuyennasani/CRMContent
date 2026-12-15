export function Pending({ title, note }: { title: string, note?: string }) {
  return (
    <div className="stack">
      <h1>{title}</h1>
      <div className="card">
        <p style={{ margin: 0 }}>Màn hình này chưa được xây dựng.</p>
        {note && <p className="muted" style={{ marginBottom: 0 }}>{note}</p>}
      </div>
    </div>
  )
}
