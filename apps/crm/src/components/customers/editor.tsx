'use client'

import { useState } from 'react'
import type { CustomerDetail, Plan } from '@crm/core'
import { Alert16, ArticlePlus, ChevronRight16, Edit, Globe, More18, Plus, Trash15, User } from '@/components/icons'
import { ActionDialog, Button, ButtonLink, Checkbox, DateRangePicker, Field, Notice, PasswordInput, Switch, TextInput, Textarea } from '@/components/ui'
import { routes } from '@crm/core/mode'
import { deleteCustomerAction, saveCustomerAction } from '@/app/(app)/khach-hang/actions'
import type { CustomerOptions } from '@/server/customers'
import { Confirm, IntegerInput, OverlayForm, useFieldErrors } from './forms'
import { date, lastDay, queryUrl } from './format'
import { customerField, validateCustomer } from './validation'
import styles from './forms.module.css'

const plans = [
  ['credits', 'Trừ theo chi phí AI thật của từng bài'],
  ['articles', 'Mỗi bài trừ 1, không phụ thuộc model'],
  ['own', 'Khách tự trả phí AI qua key của họ'],
  ['unlimited', 'Dùng key hệ thống, vẫn ghi chi phí AI'],
] as const

type EditorProps = { customer?: CustomerDetail, options: CustomerOptions }

export function CustomerMenu({ id, name, hasSites }: { id: string, name: string, hasSites: boolean }) {
  const [open, setOpen] = useState(false)
  return <>
    <Button variant="ghost" icon={<More18 />} size={32} aria-haspopup="dialog" aria-label={`Thao tác với ${name}`} onClick={() => setOpen(true)} />
    {open && <ActionDialog subject="khách hàng" name={name} icon={<User />} subtitle="Khách hàng"
      onClose={() => setOpen(false)}
      remove={<Confirm title="Xóa khách hàng?" icon={<Trash15 />} variant="ghost" label="Xóa khách hàng" action={deleteCustomerAction.bind(null, id)}>
        Chỉ xóa được {name} khi không còn website và bài viết. Tài khoản đăng nhập của khách cũng sẽ bị xóa.
      </Confirm>}>
      <ButtonLink variant="ghost" icon={<Edit />} href={`${routes.customers}/${id}`} onNavigate={() => setOpen(false)}>
        <span>Xem chi tiết và sửa</span><ChevronRight16 />
      </ButtonLink>
      <ButtonLink variant="ghost" icon={<Globe />} href={queryUrl(routes.websites, { customer: id })} onNavigate={() => setOpen(false)}>
        <span>Quản lý website</span><ChevronRight16 />
      </ButtonLink>
      {hasSites && <ButtonLink variant="ghost" icon={<ArticlePlus />} href={queryUrl(`${routes.articles}/moi`, { customer: id })} onNavigate={() => setOpen(false)}>
        <span>Viết bài cho khách</span><ChevronRight16 />
      </ButtonLink>}
    </ActionDialog>}
  </>
}

function CustomerFields({ customer, options }: EditorProps) {
  const plan = customer?.plan
  const [kind, setKind] = useState<Plan['kind']>(plan?.kind ?? 'credits')
  const [login, setLogin] = useState(customer ? !!customer.login?.enabled : true)
  const [images, setImages] = useState(customer?.allowImages ?? true)
  const limited = plan?.kind === 'credits' || plan?.kind === 'articles' ? plan : null
  const terms = plan?.kind === 'own' ? null : plan
  const selected = plan?.kind === 'articles' ? plan.models : []
  const inactive = selected.filter(code => !options.models.some(model => model.code === code))
  const errors = useFieldErrors()
  const label = kind === 'credits' ? 'Credit' : 'Số bài'
  return <>
    <Field label="Tên khách hàng" required error={errors.name}>
      <TextInput name="name" maxLength={160} defaultValue={customer?.name} />
    </Field>
    <div className={styles.pair}>
      <Field label="Email" error={errors.email}>
        <TextInput name="email" type="email" placeholder="ten@congty.vn" defaultValue={customer?.email ?? ''} />
      </Field>
      <Field label="Điện thoại" error={errors.phone}>
        <TextInput name="phone" type="tel" maxLength={80} placeholder="09xx xxx xxx" defaultValue={customer?.phone ?? ''} />
      </Field>
    </div>
    <Switch name="login" className={styles.toggle} checked={login} onChange={e => setLogin(e.target.checked)}
      description={customer?.login && !login ? 'Tài khoản sẽ bị khóa và đăng xuất khỏi mọi thiết bị.' : 'Khách tự đăng nhập để viết bài và xem hạn mức'}>
      {customer?.login ? 'Cho phép đăng nhập' : 'Tài khoản đăng nhập'}
    </Switch>
    {(login || customer?.login) && <div className={styles.pair}>
      <Field label="Tên đăng nhập" hint="3–100 ký tự" error={errors.username}>
        <TextInput name="username" autoComplete="off" required minLength={3} maxLength={100} defaultValue={customer?.login?.username} />
      </Field>
      <Field label={customer?.login ? 'Mật khẩu mới' : 'Mật khẩu'} error={errors.password}
        hint={customer?.login ? '12–256 ký tự, để trống nếu giữ nguyên' : '12–256 ký tự'}>
        <PasswordInput name="password" autoComplete="new-password" minLength={12} maxLength={256} required={!customer?.login} />
      </Field>
    </div>}
    <fieldset className={styles.plans}>
      <legend>Gói</legend>
      <div className={styles.choices}>
        {plans.map(([key, description]) => <label key={key}>
          <input type="radio" name="plan" className="visually-hidden" value={key} checked={kind === key} onChange={() => setKind(key)} />
          <strong>{options.labels[key]}</strong>{description}
        </label>)}
      </div>
    </fieldset>
    {(kind === 'credits' || kind === 'articles') && <div key={kind} className={kind === 'credits' ? styles.trio : styles.pair}>
      <Field label={`${label}/tháng`} error={errors.month}>
        <IntegerInput name="month" required value={limited?.kind === kind ? limited.monthlyLimit : null} />
      </Field>
      <Field label={`${label}/ngày`} error={errors.daily}>
        <IntegerInput name="daily" required value={limited?.kind === kind ? limited.dailyLimit : null} />
      </Field>
      {kind === 'credits' && <Field label="1 Credit =" error={errors.value}>
        <IntegerInput name="value" required value={plan?.kind === 'credits' ? plan.creditValueVnd : null} suffix="₫" />
      </Field>}
    </div>}
    {kind === 'articles' && <fieldset className={styles.models}>
      <legend>Model được phép</legend>
      <div>
        {options.models.map((model, index) => <Checkbox key={model.code} name="models" value={model.code}
          defaultChecked={selected.includes(model.code)} aria-invalid={index === 0 && !!errors.models}>{model.name}</Checkbox>)}
        {inactive.map(code => <Checkbox key={code} name="models" value={code} defaultChecked>{code} · Không hoạt động</Checkbox>)}
        {!options.models.length && <Notice tone="warning">Thêm model viết bài ở Nhà cung cấp API để sử dụng gói này.</Notice>}
      </div>
      {errors.models && <span role="alert" className="field-error"><Alert16 />{errors.models}</span>}
    </fieldset>}
    {kind !== 'own' && <div className={styles.pair}>
      <Field label="Độ dài tối đa" error={errors.maxLength}><IntegerInput name="maxLength" value={terms?.maxLength ?? null} suffix="từ" /></Field>
      <Field label="Thời hạn gói" hint="Bỏ trống nếu gói không giới hạn thời gian." error={errors.start ?? errors.end}>
        <DateRangePicker names={['start', 'end']} format="vn" placeholder="Không giới hạn"
          defaultValue={{ from: terms?.startsAt ? date(terms.startsAt) : '', to: terms?.endsAt ? date(lastDay(terms.endsAt)) : '' }} />
      </Field>
    </div>}
    {options.images && <>
      <input type="hidden" name="imageOption" value="1" />
      <Switch name="images" checked={images} onChange={e => setImages(e.target.checked)} className={styles.toggle}
        description={kind === 'credits' ? 'Mỗi ảnh trừ Credit theo giá ảnh của model (Bảng giá).' : 'Dùng model ảnh của công ty, tính riêng với lượt viết bài.'}>
        Cho phép tạo ảnh
      </Switch>
      {images && kind !== 'credits' && <Field label="Số ảnh mỗi tháng" hint="Bỏ trống nếu không giới hạn. Ảnh lỗi không bị trừ." error={errors.imageMonthly}>
        <IntegerInput name="imageMonthly" value={customer?.imageMonthlyLimit ?? null} suffix="ảnh" />
      </Field>}
    </>}
    {options.research && <>
      <input type="hidden" name="researchOption" value="1" />
      <Switch name="research" defaultChecked={customer?.allowResearch ?? false} className={styles.toggle}
        description="Bật “Dùng dữ liệu tìm kiếm web” bằng API tìm kiếm công ty đã nhập. Khách vẫn có thể tự nhập key tìm kiếm riêng.">
        Cho dùng API tìm kiếm của công ty
      </Switch>
    </>}
    <Field label="Ghi chú"><Textarea name="notes" maxLength={4000} rows={2} placeholder="Ghi chú nội bộ" defaultValue={customer?.notes ?? ''} /></Field>
  </>
}

export function CustomerEditor(props: EditorProps) {
  const { customer } = props
  const [open, setOpen] = useState(false)
  return <>
    <Button variant={customer ? 'secondary' : 'primary'} icon={customer ? <Edit /> : <Plus />} onClick={() => setOpen(true)}>
      {customer ? 'Sửa' : 'Thêm khách hàng'}
    </Button>
    {open && <OverlayForm title={customer ? 'Sửa khách hàng' : 'Thêm khách hàng'} save="Lưu khách hàng" drawer
      onClose={() => setOpen(false)} action={saveCustomerAction.bind(null, customer?.id ?? null)}
      prepare={data => validateCustomer(data, !!customer?.login)} fieldOf={customerField}
      extra={customer && <Confirm size={40} title="Xóa khách hàng?" label="Xóa khách hàng" action={deleteCustomerAction.bind(null, customer.id)}>
        Chỉ xóa được {customer.name} khi không còn website và bài viết. Tài khoản đăng nhập của khách cũng sẽ bị xóa.
      </Confirm>}>
      <CustomerFields {...props} />
    </OverlayForm>}
  </>
}
