'use server'

import { after } from 'next/server'
import { AuthError, passwordResetSeconds, requestPasswordReset, resetPassword, smtpConfigured, usernameSchema } from '@crm/core'
import { runtime } from '@/server/runtime'
import { clientIp } from '@/server/session'

export interface RecoveryState {
  sent?: boolean
  success?: boolean
  expired?: boolean
  error?: string
}

async function context() {
  const { db, env } = await runtime()
  return { db, mode: env.mode, encryptionKey: env.encryptionKey, publicUrl: env.publicUrl }
}

export async function requestResetAction(_previous: RecoveryState, form: FormData): Promise<RecoveryState> {
  const parsed = usernameSchema.safeParse(form.get('username'))
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Tên đăng nhập không hợp lệ.' }
  const ctx = await context()
  if (!await smtpConfigured(ctx.db)) {
    return { error: 'Hệ thống chưa cấu hình gửi email. Vui lòng liên hệ quản trị viên.' }
  }
  const input = { username: parsed.data, ip: await clientIp() }
  // Tách cả việc tra tài khoản và gửi SMTP khỏi thời gian trả lời của biểu mẫu công khai.
  after(async () => {
    try {
      await requestPasswordReset(ctx, input)
    } catch (error) {
      // Không ghi địa chỉ, nội dung thư, token hay phản hồi của máy chủ SMTP vào nhật ký.
      console.error('Không gửi được email đặt lại mật khẩu', error instanceof AuthError ? error.code : 'internal_error')
    }
  })
  return { sent: true }
}

export async function checkResetAction(token: string): Promise<number> {
  if (typeof token !== 'string') return 0
  return passwordResetSeconds(await context(), token)
}

export async function resetPasswordAction(_previous: RecoveryState, form: FormData): Promise<RecoveryState> {
  const field = (name: string) => {
    const value = form.get(name)
    return typeof value === 'string' ? value : ''
  }
  try {
    await resetPassword(await context(), {
      token: field('token'), code: field('code'), password: field('password'), confirm: field('confirm'), ip: await clientIp(),
    })
  } catch (error) {
    if (!(error instanceof AuthError)) throw error
    if (error.code === 'otp_expired') return { expired: true }
    return { error: error.message }
  }
  return { success: true }
}
