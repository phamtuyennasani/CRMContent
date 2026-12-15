import 'server-only'
import type { AiContext } from '@crm/core'
import { runtime } from './runtime'

/**
 * Ngữ cảnh gọi nhà cung cấp AI cho server action. Không đặt customerPolicy:
 * key riêng của khách luôn bị chặn mạng nội bộ, bất kể AI_ALLOW_PRIVATE_NETWORK.
 */
export async function aiContext(): Promise<AiContext> {
  const { env, db } = await runtime()
  return { db, encryptionKey: env.encryptionKey, policy: { allowPrivate: env.aiAllowPrivateNetwork } }
}
