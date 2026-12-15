import Link from 'next/link'
import { otpLifetimeMs, routes, trustedDeviceMaxAgeSeconds } from '@crm/core'
import { Card, StatTile } from '@/components/ui'
import { Devices } from '@/components/settings/devices'
import { adminDevices } from '@/server/settings'
import styles from '../settings.module.css'
import devices from '@/components/settings/devices.module.css'

export default async function DevicesPage() {
  const rows = await adminDevices()
  return (
    <div className="stack">
      <Card title="Thiết bị tin cậy của mọi tài khoản" description={(
        <>Thiết bị đã nhập đúng mã OTP và chọn “Không hỏi lại OTP trên thiết bị này”. Mỗi người tự xem thiết bị của mình ở trang <Link href={routes.account}>Tài khoản</Link>.</>
      )}>
        <div className={`${styles.four} ${styles.tiles} ${devices.summary}`}>
          <StatTile label="Thiết bị đang tin cậy" value={rows.length} />
          <StatTile label="Tài khoản có thiết bị" value={new Set(rows.map(row => row.owner)).size} />
          <StatTile label="Hết hạn trong 7 ngày" value={rows.filter(row => row.expiring).length} />
          <StatTile label="Quy định"
            value={`Tin cậy tối đa ${trustedDeviceMaxAgeSeconds / 86400} ngày · mã OTP hiệu lực ${otpLifetimeMs / 60000} phút`} />
        </div>
      </Card>
      <Devices rows={rows} admin />
    </div>
  )
}
