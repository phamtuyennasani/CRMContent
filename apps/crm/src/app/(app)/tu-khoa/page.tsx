import { Hash, SparklesBold } from '@/components/icons'
import { PageTopbar } from '@/components/shell/page-topbar'
import { Button, Card, Checkbox, EmptyState, Field, PageHeader, Select, Switch, Table, Textarea, TextInput } from '@/components/ui'
import { featureMetadata, requirePage } from '@/server/session'
import styles from './keywords.module.css'

export const generateMetadata = featureMetadata('keywords')

export default async function Page() {
  await requirePage('keywords')
  return (
    <>
      <PageTopbar title="Từ khóa" />
      <PageHeader title="Từ khóa" description="Tìm từ khóa và chủ đề đáng viết cho website của khách, rồi viết bài ngay từ kết quả." />
      <div className={styles.layout}>
        <div className="stack">
          <Card title="Phân tích mới">
            <div className="stack">
              <div className={styles.pair}>
                <Field label="Khách hàng"><Select disabled><option>Chọn khách</option></Select></Field>
                <Field label="Website" required><Select disabled><option>Chọn website</option></Select></Field>
              </div>
              <Field label="Chủ đề hoặc sản phẩm" required counter="0/80"><TextInput disabled maxLength={80} /></Field>
              <div className={styles.pair}>
                <Field label="Thị trường"><Select disabled><option>Việt Nam</option></Select></Field>
                <Field label="Ngôn ngữ"><Select disabled><option>Tiếng Việt</option></Select></Field>
              </div>
              <fieldset className={styles.suggestions}>
                <legend>Dạng gợi ý</legend>
                <Checkbox disabled defaultChecked>Từ khóa liên quan</Checkbox>
                <Checkbox disabled defaultChecked>Câu hỏi của người tìm</Checkbox>
                <Checkbox disabled>Cụm từ mở rộng</Checkbox>
              </fieldset>
              <Field label="Sản phẩm, dịch vụ thực tế" counter="0/1.500"><Textarea disabled maxLength={1500} /></Field>
              <Field label="Khách hàng mục tiêu" counter="0/300"><TextInput disabled maxLength={300} /></Field>
              <div className={styles.ai}>
                <Switch disabled description="Có tính phí AI, thường dưới 500 ₫ mỗi lượt">Nhờ AI chọn và nhóm chủ đề</Switch>
                <Select aria-label="Model chọn và nhóm chủ đề" disabled><option>Chọn model</option></Select>
              </div>
              <Button size={48} disabled>Phân tích từ khóa</Button>
            </div>
          </Card>
          <Card title="Lượt gần đây"><p className={styles.muted}>Chưa có lượt phân tích.</p></Card>
        </div>
        <div className="stack">
          <EmptyState icon={<Hash />} title="Tính năng Từ khóa đang được xây dựng." />
          <Card title={<span className={styles.heading}><SparklesBold />Chủ đề AI đề xuất</span>}>
            <p className={styles.muted}>Chưa có chủ đề đề xuất.</p>
          </Card>
          <Card className={styles.results} title="Gợi ý từ khóa" actions={<Button variant="secondary" size={32} disabled>Sao chép tất cả</Button>}>
            <Table aria-label="Gợi ý từ khóa">
              <thead><tr>
                <th>Từ khóa</th><th>Tìm kiếm/<br />tháng</th><th>Xu hướng</th><th>Giá thầu<br />(USD)</th><th>Cạnh<br />tranh</th><th>Thao tác</th>
              </tr></thead>
              <tbody><tr><td colSpan={6} className={styles.muted}>Chưa có gợi ý từ khóa.</td></tr></tbody>
            </Table>
          </Card>
        </div>
      </div>
    </>
  )
}
