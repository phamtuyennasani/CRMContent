import { redirect } from 'next/navigation'
import { requirePage } from '@/server/session'

export default async function Page() {
  const { env } = await requirePage('settings')
  redirect(env.mode === 'single' ? '/cai-dat/email' : '/cai-dat/van-hanh')
}
