import { randomUUID } from 'node:crypto'
import type { Database } from '@crm/db'
import { createCustomer } from '../src/customers/customers.ts'
import type { PackageContent } from '../src/customers/plan.ts'
import { savePackage, subscribe, type SubscribeInput } from '../src/customers/subscriptions.ts'

type Content<K extends PackageContent['kind']> = Extract<PackageContent, { kind: K }>
/** Chỉ khai phần test cần. Mặc định 30 ngày, không giới hạn theo ngày, gói theo số bài không có model ảnh thì không tạo ảnh. */
export type PackageFixture =
  | (Pick<Content<'articles'>, 'kind' | 'quantity' | 'models'> & Partial<Content<'articles'>>)
  | (Pick<Content<'credits'>, 'kind' | 'quantity'> & Partial<Content<'credits'>>)

const yesterday = () => new Date(Date.now() - 86_400_000)

/** Tạo gói rồi đăng ký cho khách. at: lúc đăng ký, cũng là lúc gói bắt đầu. */
export async function registerPackage(db: Database, customerId: string, fixture: PackageFixture, at = yesterday(), start: SubscribeInput['start'] = null) {
  const base = { name: `Gói ${randomUUID()}`, days: 30, dailyLimit: null, maxLength: null, priceVnd: null }
  const packageId = await savePackage(db, 'company', null, fixture.kind === 'credits' ? { ...base, creditValueVnd: 100, ...fixture }
    : { ...base, imageLimit: fixture.imageModels?.length ? null : 0, imageModels: [], ...fixture })
  return subscribe(db, 'company', customerId, { requestId: randomUUID(), packageId, actorId: null, start }, at)
}

export async function customerWithPackage(db: Database, fixture: PackageFixture, at?: Date): Promise<string> {
  const id = await createCustomer(db, 'company', { name: `Khách ${Math.random()}`, access: { kind: 'subscription' } })
  await registerPackage(db, id, fixture, at)
  return id
}
