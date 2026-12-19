'use client'

import { useState } from 'react'
import type { TrustedDevice } from '@crm/core'
import { removeDevice } from '@/app/(app)/tai-khoan/actions'
import { Clock12, Laptop, Phone, Search17, Trash15 } from '@/components/icons'
import { Badge, Button, Card, EmptyState, Notice, Select, Table, TextInput } from '@/components/ui'
import type { adminDevices } from '@/server/settings'
import { date, dateTime } from './format'
import { SecurityDialog } from './security-dialog'
import styles from './devices.module.css'

type AdminRow = Awaited<ReturnType<typeof adminDevices>>[number]
type DeviceRow = TrustedDevice & { createdAt: Date | null }
type Props = { admin: true, rows: AdminRow[] } | { admin?: false, rows: DeviceRow[] }
const perPage = 6
const unavailable = 'Hiện chỉ có thể thu hồi thiết bị của chính bạn.'

function DeviceLabel({ row, admin }: { row: DeviceRow, admin: boolean }) {
  const mobile = /Android|iOS|iPhone|iPad/i.test(row.label)
  // Không có dữ liệu nơi đăng nhập hay IP; dòng phụ chỉ ghi ngày bắt đầu tin cậy. Bảng cá nhân để huy hiệu thay dòng phụ.
  const since = row.createdAt && (admin || !row.current) ? `Tin cậy từ ${date(row.createdAt)}` : null
  return (
    <div className={styles.device}>
      {admin && <span className={styles.icon}>{mobile ? <Phone /> : <Laptop />}</span>}
      <span className={styles.label}>
        <strong>{row.label.replace(' trên ', ' · ')}</strong>
        {since && <small>{since}</small>}
      </span>
      {row.current && <Badge className={styles.current}>Thiết bị này</Badge>}
    </div>
  )
}

export function Devices(props: Props) {
  const [query, setQuery] = useState('')
  const [owner, setOwner] = useState('')
  const [page, setPage] = useState(0)
  const [target, setTarget] = useState<DeviceRow | 'all'>()
  const [removed, setRemoved] = useState(false)
  const keyword = query.trim().toLocaleLowerCase('vi')
  const accounts = new Map<string, string>()
  if (props.admin) {
    for (const row of props.rows) accounts.set(row.owner, `${row.name} · ${row.username}`)
  }
  const filtered = props.admin ? props.rows.filter(row =>
    (!owner || row.owner === owner) && [row.label, row.username, row.name, row.detail]
      .some(value => value.toLocaleLowerCase('vi').includes(keyword))) : props.rows
  const lastPage = Math.max(0, Math.ceil(filtered.length / perPage) - 1)
  const currentPage = Math.min(page, lastPage)
  const rows = props.admin ? filtered.slice(currentPage * perPage, (currentPage + 1) * perPage) : filtered
  const hasOthers = props.admin && props.rows.some(row => !row.mine)
  const allowAll = props.rows.length > 0 && (!hasOthers || Boolean(owner && props.rows.some(row => row.mine && row.owner === owner)))
  const verb = props.admin ? 'Thu hồi' : 'Xóa'
  const all = (
    <Button size={props.admin ? 40 : 32} variant="danger" onClick={() => setTarget('all')}
      disabled={!allowAll} title={hasOthers && !allowAll ? unavailable : undefined}>
      {verb} tất cả
    </Button>
  )

  return (
    <Card className={`${styles.card} ${props.admin ? styles.admin : styles.personal}`}
      title={!props.admin && 'Thiết bị tin cậy'}
      description={!props.admin && 'Không hỏi OTP trên các thiết bị này cho tới khi hết hạn.'}
      actions={!props.admin && all}>
      {props.admin && (
        <div className={styles.tools}>
          <TextInput type="search" icon={<Search17 />} aria-label="Tìm theo thiết bị hoặc tài khoản"
            placeholder="Tìm theo thiết bị hoặc tài khoản" value={query} onChange={event => {
              setQuery(event.target.value)
              setPage(0)
            }} />
          <Select aria-label="Lọc theo tài khoản" value={owner} onChange={event => {
            setOwner(event.target.value)
            setPage(0)
          }}>
            <option value="">Tất cả tài khoản</option>
            {Array.from(accounts, ([id, text]) => <option key={id} value={id}>{text}</option>)}
          </Select>
          {all}
        </div>
      )}
      {removed && <Notice>Đã xóa thiết bị khỏi danh sách tin cậy.</Notice>}
      {rows.length ? (
        <Table className="stack-table" role="table" aria-label="Danh sách thiết bị tin cậy">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader">Thiết bị</th>{props.admin && <th role="columnheader">Tài khoản</th>}<th role="columnheader">Lần dùng gần nhất</th><th role="columnheader">Tin cậy đến</th>
              <th role="columnheader"><span className="visually-hidden">Thao tác</span></th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map(row => {
              const account = 'owner' in row ? row as AdminRow : null
              const disabled = account && !account.mine
              return (
                <tr role="row" key={row.id}>
                  <td role="cell"><DeviceLabel row={row} admin={Boolean(props.admin)} /></td>
                  {account && <td role="cell"><span className="cell-label" aria-hidden>Tài khoản</span><div><span className={styles.name}>{account.name}</span><small>{account.detail}</small></div></td>}
                  <td role="cell"><span className="cell-label" aria-hidden>Lần dùng gần nhất</span>{dateTime(row.lastUsedAt)}</td>
                  <td role="cell"><span className="cell-label" aria-hidden>Tin cậy đến</span><div>{date(row.expiresAt)}
                    {account?.expiring && <div className={styles.expiring}><Badge icon={<Clock12 />} status="wait">Sắp hết hạn</Badge></div>}</div></td>
                  <td role="cell" className="cell-action">
                    <Button size={32} variant="secondary" aria-label={`${verb} ${row.label}`}
                      disabled={Boolean(disabled)} title={disabled ? unavailable : undefined} onClick={() => setTarget(row)}>
                      {verb}
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </Table>
      ) : (
        <div className={styles.empty}>
          {props.rows.length ? <EmptyState variant="filtered" title="Không tìm thấy thiết bị"
            description="Hãy thử từ khóa khác hoặc chọn tất cả tài khoản." />
            : <EmptyState icon={<Laptop />} title="Chưa có thiết bị tin cậy"
              description="Thiết bị sẽ xuất hiện ở đây khi bạn chọn không hỏi lại OTP lúc đăng nhập." />}
        </div>
      )}
      {props.admin && (
        <footer className={styles.footer}>
          <span>{hasOthers && <>{unavailable} </>}Thu hồi thì lần đăng nhập tới trên thiết bị đó phải nhập lại mã OTP.</span>
          <div className="ui-actions">
            <Button variant="secondary" size={32} disabled={!currentPage}
              onClick={() => setPage(currentPage - 1)}>Trang trước</Button>
            <Button variant="secondary" size={32} disabled={currentPage >= lastPage}
              onClick={() => setPage(currentPage + 1)}>Trang sau</Button>
          </div>
        </footer>
      )}
      {target && (
        <SecurityDialog submitIcon={<Trash15 />} submitLabel={target === 'all' ? `${verb} tất cả` : verb}
          onClose={() => setTarget(undefined)} onConfirm={async password => {
            const result = await removeDevice(target === 'all' ? 'all' : target.id, password)
            if ('done' in result) {
              setRemoved(true)
              if (target === 'all' || filtered.length === 1) {
                setOwner('')
                setPage(0)
              }
            }
            return result
          }}>
          <p>{verb} {target === 'all' ? 'tất cả thiết bị tin cậy của bạn' : target.label}? Lần đăng nhập tới trên thiết bị bị thu hồi sẽ cần nhập lại mã OTP.</p>
        </SecurityDialog>
      )}
    </Card>
  )
}
