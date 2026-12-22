'use client'

import Link from 'next/link'
import { useState } from 'react'
import type { PackageContent, ServicePackage } from '@crm/core'
import { routes } from '@crm/core/mode'
import { deletePackageAction, savePackageAction } from '@/app/(app)/goi-dich-vu/actions'
import { Edit, Plus } from '@/components/icons'
import { Button, Field, Notice, TextInput } from '@/components/ui'
import type { PackageOptions } from '@/server/packages'
import { Confirm, IntegerInput, OverlayForm, useFieldErrors } from './forms'
import { ModelChoices } from './model-choices'
import { packageField, validatePackage } from './validation'
import styles from './forms.module.css'

const kinds = [
  ['credits', 'Theo Credit', 'Trừ theo số token và số ảnh, theo giá Credit của model'],
  ['articles', 'Theo số bài', 'Cấp số bài, số ảnh riêng và chọn model được dùng'],
] as const

function PackageFields({ content, options }: { content?: PackageContent, options: PackageOptions }) {
  const [kind, setKind] = useState<PackageContent['kind']>(content?.kind ?? 'credits')
  const articles = content?.kind === 'articles' ? content : null
  const [images, setImages] = useState(String(articles?.imageLimit ?? ''))
  const errors = useFieldErrors()
  const same = content?.kind === kind ? content : null
  return <>
    <Field label="Tên gói" required hint="Khách thấy tên này ở mục Gói & API key." error={errors.name}>
      <TextInput name="name" maxLength={120} placeholder="Ví dụ: Cơ bản 30 ngày" defaultValue={content?.name} />
    </Field>
    <Field label="Giá gói" hint="Tiền khách trả cho cả gói. Nhập 0 nếu miễn phí, bỏ trống nếu không theo dõi thanh toán." error={errors.price}>
      <IntegerInput name="price" value={content?.priceVnd} suffix="₫" />
    </Field>
    <fieldset className={styles.plans}>
      <legend>Loại gói</legend>
      <div className={styles.choices}>
        {kinds.map(([key, label, description]) => <label key={key}>
          <input type="radio" name="kind" className="visually-hidden" value={key} checked={kind === key} onChange={() => setKind(key)} />
          <strong>{label}</strong>{description}
        </label>)}
      </div>
    </fieldset>
    <div key={kind} className={styles.trio}>
      <Field label="Thời hạn" required error={errors.days}>
        <IntegerInput name="days" value={content?.days ?? 30} suffix="ngày" />
      </Field>
      <Field label={kind === 'credits' ? 'Số Credit' : 'Số bài'} required error={errors.quantity}>
        <IntegerInput name="quantity" value={same?.quantity} />
      </Field>
      {kind === 'credits' ? <Field label="Giá bán 1 Credit" required error={errors.value}>
        <IntegerInput name="value" value={same?.kind === 'credits' ? same.creditValueVnd : null} suffix="₫" />
      </Field> : <Field label="Số ảnh" required error={errors.images}>
        <IntegerInput name="images" value={articles?.imageLimit} onChange={event => setImages(event.target.value)} />
      </Field>}
    </div>
    <p className={styles.planNote}>{kind === 'credits'
      ? <>Dùng được mọi model có giá Credit ở <Link href={routes.pricing}>Bảng giá</Link>. Giá bán 1 Credit chỉ để khách tham khảo và gợi ý tiền khi mua thêm.</>
      : 'Bài và ảnh tính riêng cho cả gói. Bài hoặc ảnh lỗi không bị trừ. Nhập 0 ảnh nếu không cho tạo ảnh.'}</p>
    {kind === 'credits' && !options.creditPriced && <Notice tone="warning">Chưa có model viết bài nào có giá Credit, nên khách chưa viết bài được bằng gói này.</Notice>}
    <div className={styles.pair}>
      <Field label={kind === 'credits' ? 'Tối đa Credit mỗi ngày' : 'Tối đa số bài mỗi ngày'} error={errors.daily}>
        <IntegerInput name="daily" placeholder="Không giới hạn" value={same?.dailyLimit} />
      </Field>
      <Field label="Độ dài bài tối đa" error={errors.maxLength}>
        <IntegerInput name="maxLength" placeholder="Theo hệ thống" value={content?.maxLength} suffix="từ" />
      </Field>
    </div>
    {kind === 'articles' && <div className={styles.pair}>
      <ModelChoices name="models" legend="Model viết bài được dùng" models={options.models} selected={articles?.models ?? []}
        empty="Thêm model viết bài ở Nhà cung cấp API để bán gói này." error={errors.models} />
      {images.trim() !== '0' && <ModelChoices name="imageModels" legend="Model tạo ảnh được dùng" models={options.imageModels} selected={articles?.imageModels ?? []}
        empty="Chưa có model ảnh đang bật. Thêm API tạo ảnh ở Nhà cung cấp API, hoặc nhập 0 ảnh." error={errors.imageModels} />}
    </div>}
    {content && <Notice>Thay đổi chỉ áp dụng cho lần đăng ký sau. Khách đang dùng gói này giữ nguyên giá, hạn mức và ngày hết hạn, kể cả khi gói tự gia hạn.</Notice>}
  </>
}

export function PackageEditor({ item, options }: { item?: ServicePackage, options: PackageOptions }) {
  const [open, setOpen] = useState(false)
  return <>
    <Button variant={item ? 'secondary' : 'primary'} size={item ? 32 : 40} icon={item ? <Edit /> : <Plus />} aria-label={item && `Sửa gói ${item.content.name}`} onClick={() => setOpen(true)}>
      {item ? 'Sửa' : 'Thêm gói'}
    </Button>
    {open && <OverlayForm title={item ? 'Sửa gói dịch vụ' : 'Thêm gói dịch vụ'} save="Lưu gói" drawer onClose={() => setOpen(false)}
      action={savePackageAction.bind(null, item?.id ?? null)} prepare={validatePackage} fieldOf={packageField}
      extra={item && <Confirm size={40} title="Xóa gói dịch vụ?" label="Xóa gói" action={deletePackageAction.bind(null, item.id)}>
        Gói {item.content.name} không còn trong danh sách để đăng ký. Khách đang dùng gói này vẫn dùng tới khi hết hạn, và vẫn tự gia hạn nếu đang bật.
      </Confirm>}>
      <PackageFields content={item?.content} options={options} />
    </OverlayForm>}
  </>
}
