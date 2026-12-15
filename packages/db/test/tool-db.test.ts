import { afterEach, expect, it, vi } from 'vitest'
import { toolDatabase } from '../../../scripts/tool-db.ts'
import { latestMigration, schemaVersion } from '../src/index.ts'
import { describeDb, freshDatabase } from './helpers.ts'

afterEach(() => { vi.unstubAllEnvs() })

function splitConfig() {
  const fields = {
    DATABASE_URL: '', TEST_DATABASE_URL: '', DB_TYPES_URL: '',
    DB_CONNECTION: 'mysql', DB_HOST: 'localhost', DB_PORT: '3307',
    DB_DATABASE: 'crm_dev', DB_USERNAME: 'crm', DB_PASSWORD: 'mainPass',
    DB_TEST_DATABASE: 'demo_test', DB_TYPES_DATABASE: 'demo_types',
    DB_TOOLS_USERNAME: 'tools', DB_TOOLS_PASSWORD: 'test@%#:pass',
  }
  for (const [key, value] of Object.entries(fields)) vi.stubEnv(key, value)
}

it('công cụ dùng chung máy chủ FlyEnv nhưng có tài khoản và database riêng', async () => {
  splitConfig()
  for (const kind of ['test', 'types'] as const) {
    const { url, name } = await toolDatabase(kind)
    const db = new URL(url)
    expect(name).toBe('demo_' + kind)
    expect(db.pathname).toBe('/' + name)
    expect(db.host).toBe('localhost:3307')
    expect(db.username).toBe('tools')
    expect(decodeURIComponent(db.password)).toBe('test@%#:pass')
    expect(db.searchParams.get('allowPublicKeyRetrieval')).toBe('true')
  }
})

it('không lấy nhầm tài khoản CRM khi chưa điền người dùng công cụ', async () => {
  splitConfig()
  vi.stubEnv('DB_TOOLS_USERNAME', '')
  await expect(toolDatabase('test')).rejects.toThrow(/DB_TOOLS_USERNAME/)
})

it('bảo vệ cả DB_DATABASE lẫn DATABASE_URL khi dùng cấu hình hỗn hợp', async () => {
  splitConfig()
  vi.stubEnv('DB_DATABASE', 'DEMO_TEST')
  vi.stubEnv('DATABASE_URL', 'mysql://app@127.0.0.1/demo_types')
  await expect(toolDatabase('test')).rejects.toThrow(/trùng tên database CRM/)
  await expect(toolDatabase('types')).rejects.toThrow(/trùng tên database CRM/)
  vi.stubEnv('TEST_DATABASE_URL', 'mysql://tools@localhost/demo_test')
  await expect(toolDatabase('test')).rejects.toThrow(/trùng tên database CRM/)
})

it('dùng URL riêng cho test và sinh kiểu, giữ nguyên tùy chọn kết nối', async () => {
  const base = 'mysql://tools@127.0.0.1:3306/'
  vi.stubEnv('DATABASE_URL', base + 'crm_dev')
  vi.stubEnv('TEST_DATABASE_URL', base + 'crm_test?allowPublicKeyRetrieval=true')
  vi.stubEnv('DB_TYPES_URL', base + 'crm_types')
  expect(await toolDatabase('test')).toEqual({ name: 'crm_test', url: process.env.TEST_DATABASE_URL })
  expect(await toolDatabase('types')).toEqual({ name: 'crm_types', url: process.env.DB_TYPES_URL })
})

it('từ chối tên database CRM và tên không dành cho công cụ tương ứng', async () => {
  vi.stubEnv('DATABASE_URL', 'mysql://crm@localhost/CRM_TEST')
  vi.stubEnv('TEST_DATABASE_URL', 'mysql://tools@127.0.0.1/crm_test')
  vi.stubEnv('DB_TYPES_URL', 'mysql://tools@127.0.0.1/crm_dev')
  await expect(toolDatabase('test')).rejects.toThrow(/trùng tên database CRM/)
  await expect(toolDatabase('types')).rejects.toThrow(/_types/)
})

describeDb('dữ liệu giữa các test', () => {
  it('dọn các dòng và đặt lại số tự tăng, giữ lịch sử migration', async () => {
    const event = { topic: 'job' as const, entity_id: 'sample' }
    const first = await freshDatabase()
    try {
      await first.db.insertInto('realtime_events').values(event).execute()
      await first.db.insertInto('system_meta').values({ name: 'sample', content: '1' }).execute()
    } finally { await first.db.destroy() }

    const second = await freshDatabase()
    try {
      expect(await schemaVersion(second.db)).toBe(latestMigration)
      expect(await second.db.selectFrom('system_meta').selectAll().execute()).toEqual([])
      expect(await second.db.selectFrom('realtime_events').selectAll().execute()).toEqual([])
      const result = await second.db.insertInto('realtime_events').values(event).executeTakeFirstOrThrow()
      expect(result.insertId).toBe(1n)
    } finally { await second.db.destroy() }
  })
})
