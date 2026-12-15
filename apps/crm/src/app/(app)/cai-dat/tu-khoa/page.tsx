import { notFound } from 'next/navigation'
import { canUse } from '@crm/core/mode'
import { Card, Field, StatTile, Switch, TextInput } from '@/components/ui'
import { requirePage } from '@/server/session'
import grid from '../settings.module.css'
import styles from './keywords.module.css'

export default async function KeywordSettingsPage() {
  const { session, env } = await requirePage('settings')
  if (!canUse(env.mode, session.role, 'keywords')) notFound()
  const month = new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', month: 'numeric' })
  return (
    <div className="stack">
      {/* Chưa có tính năng Từ khóa: trạng thái mặc định theo thiết kế, hiện để xem trước và đang khóa. */}
      <Card title="Phân tích từ khóa" description="Lấy gợi ý từ khóa và số liệu tìm kiếm cho màn Từ khóa."
        actions={<><span className={styles.toggle}>Bật</span><Switch disabled defaultChecked aria-label="Bật phân tích từ khóa" /></>}>
        <div className="stack">
          <fieldset className={styles.sources} disabled>
            <legend>Nguồn dữ liệu</legend>
            <div className={grid.two}>
              <label>
                <input className="visually-hidden" name="source" type="radio" />
                <strong>Miễn phí</strong>
                Gợi ý từ khóa và câu hỏi. Phần lớn không có số liệu tìm kiếm.
              </label>
              <label>
                <input className="visually-hidden" name="source" type="radio" defaultChecked />
                <strong>Pro</strong>
                Có lượt tìm kiếm, xu hướng, giá thầu và mức cạnh tranh. Cần API key.
              </label>
            </div>
          </fieldset>
          <div className={grid.two}>
            <Field label="API key nguồn Pro" hint="Không hiện lại sau khi lưu.">
              <TextInput type="password" autoComplete="off" disabled placeholder="Chưa thiết lập" />
            </Field>
          </div>
        </div>
      </Card>
      <Card title="Giới hạn sử dụng"
        description="Giữ chi phí trong tầm kiểm soát. Hết hạn mức thì màn Từ khóa báo và tạm dừng.">
        <div className="stack">
          <div className={grid.four}>
            <Field label="Hạn mức ngày"><TextInput readOnly placeholder="—" suffix="lượt" /></Field>
            <Field label="Hạn mức tháng"><TextInput readOnly placeholder="—" suffix="lượt" /></Field>
            <Field label="Dùng lại kết quả" hint="Phân tích trùng chủ đề trong thời gian này dùng lại kết quả cũ, không tốn phí.">
              <TextInput readOnly placeholder="—" suffix="ngày" />
            </Field>
            <Field label="Trần phí AI mỗi lượt"><TextInput readOnly placeholder="—" suffix="₫" /></Field>
          </div>
          <div className={`${grid.three} ${grid.tiles}`}>
            <StatTile label="Hôm nay" value="—" />
            <StatTile label={`Tháng ${month}`} value="—" />
            <StatTile label="Phí AI tháng này" value="—" />
          </div>
        </div>
      </Card>
    </div>
  )
}
