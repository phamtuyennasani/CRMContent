'use client'

import { useState } from 'react'
import type { SiteDetail } from '@crm/core'
import { Plus } from '@/components/icons'
import { Button, ButtonLink, Field, Notice, Select, TextInput } from '@/components/ui'
import { Confirm, OverlayForm } from '@/components/customers/forms'
import { deleteSiteAction, saveSiteAction } from '@/app/(app)/website/actions'
import styles from '@/app/(app)/website/sites.module.css'

type EditorProps = {
  site?: SiteDetail
  customers?: { id: string, name: string }[]
  customerId?: string
  companyAdmin: boolean
  focus?: 'webhook' | 'catalog'
}

export function SiteEditor({ site, customers, customerId, companyAdmin, focus }: EditorProps) {
  const [open, setOpen] = useState(false)
  const label = focus === 'webhook' ? 'Sửa URL' : focus === 'catalog' ? 'Thêm URL danh mục' : site ? 'Sửa thông tin' : 'Thêm website'
  return <>
    <Button icon={!site && <Plus />} variant={site ? 'secondary' : 'primary'} size={focus ? 32 : 40}
      onClick={() => setOpen(true)}>{label}</Button>
    {open && <OverlayForm title={site ? 'Sửa thông tin website' : label} save="Lưu website" drawer
      onClose={() => setOpen(false)} action={saveSiteAction.bind(null, site?.id ?? null)}
      extra={site && <Confirm title="Xóa website?" label="Xóa website" size={40} action={deleteSiteAction.bind(null, site.id)}>
        Xóa {site.domain} sẽ ngắt kết nối của website với CRM. Chỉ xóa được khi không còn bài viết hoặc lịch đăng.
      </Confirm>}>
      {companyAdmin && (site ? <Field label="Khách hàng" hint="Không đổi được khách hàng của website.">
        <TextInput disabled value={site.customerName} />
      </Field> : <>
        <Field label="Khách hàng" required>
          <Select name="customerId" defaultValue={customerId ?? ''}>
            <option value="">Chọn khách hàng</option>
            {customers?.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
          </Select>
        </Field>
        {!customers?.length && <Notice>Thêm khách hàng trước khi tạo website. <ButtonLink size={32} href="/khach-hang">Khách hàng</ButtonLink></Notice>}
      </>)}
      <Field label="Tên hiển thị" required><TextInput name="name" defaultValue={site?.name} maxLength={160} /></Field>
      <Field label="Tên miền" required hint={site && 'Đổi tên miền sẽ xóa danh mục cũ và thu hồi quyền dùng key riêng của widget.'}>
        <TextInput name="domain" defaultValue={site?.domain} maxLength={260} autoCapitalize="none" />
      </Field>
      <Field label="URL webhook nhận bài" hint="Dùng để gửi bài và hẹn giờ đăng tự động.">
        <TextInput name="webhookUrl" type="url" maxLength={2048} placeholder="https://" defaultValue={site?.webhookUrl ?? ''}
          autoFocus={focus === 'webhook'} />
      </Field>
      <Field label="URL danh mục liên kết" hint="Tùy chọn. URL trả về JSON trên cùng tên miền website.">
        <TextInput name="catalogUrl" type="url" maxLength={2048} placeholder="https://" defaultValue={site?.catalogUrl ?? ''}
          autoFocus={focus === 'catalog'} />
      </Field>
      {!site && <Field label="Logo đóng lên ảnh"
        hint="Tùy chọn. PNG nền trong suốt, WebP hoặc JPEG, tối đa 2 MB. CRM đóng logo ở góc trên bên trái mọi ảnh của website. Đổi logo hoặc dùng khung trong tab Logo và khung ảnh.">
        <input type="file" name="logo" accept="image/png,image/webp,image/jpeg" className={styles.file} />
      </Field>}
    </OverlayForm>}
  </>
}
