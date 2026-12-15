import nodemailer from 'nodemailer'

/**
 * Gửi email mã xác thực (OTP) qua SMTP trong Cài đặt → Email / SMTP.
 * Chỉ gửi qua kết nối mã hóa (SSL/TLS hoặc STARTTLS) và kiểm tra chứng chỉ máy chủ.
 */

export interface SmtpConfig {
  host: string
  port: number
  /** ssl: mã hóa ngay khi kết nối (thường là cổng 465). starttls: nâng cấp lên TLS, bắt buộc (thường là cổng 587). */
  security: 'ssl' | 'starttls'
  fromEmail: string
  /** Rỗng: máy chủ không cần đăng nhập. */
  username: string
  password: string | null
}

export type OtpPurpose = 'login' | 'email_current' | 'email_new'

export interface OtpMessage {
  to: string
  code: string
  purpose: OtpPurpose
}

/** Thay được trong test. */
export interface Mailer {
  sendOtp(config: SmtpConfig, message: OtpMessage): Promise<void>
  /** Kết nối và đăng nhập thử, không gửi thư. */
  verify(config: SmtpConfig): Promise<void>
}

/** Không kèm lỗi gốc: phản hồi SMTP có thể chứa địa chỉ nhận, tên đăng nhập hoặc nội dung thư. */
export class MailError extends Error {
  override name = 'MailError'
  readonly code: 'mail_unavailable' | 'mail_auth' | 'mail_connect'
  constructor(code: MailError['code'], message: string) {
    super(message)
    this.code = code
  }
}

const senderName = 'Bàn biên tập'
const timeouts = { connectionTimeout: 10_000, greetingTimeout: 10_000, dnsTimeout: 10_000, socketTimeout: 20_000 }
/** Giới hạn số kết nối SMTP cùng lúc trong một tiến trình. */
let active = 0

function transport(config: SmtpConfig) {
  if (active >= 4) throw new MailError('mail_unavailable', 'Hệ thống đang gửi nhiều email. Vui lòng thử lại sau vài giây.')
  return nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.security === 'ssl', requireTLS: config.security === 'starttls',
    ...(config.username ? { auth: { user: config.username, pass: config.password ?? '' } } : {}),
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: config.host },
    ...timeouts, logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
  })
}

function classify(error: unknown): MailError {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
  if (code === 'EAUTH' || code === 'ENOAUTH') {
    return new MailError('mail_auth', 'Máy chủ SMTP từ chối tên đăng nhập hoặc mật khẩu.')
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ETLS', 'ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET'].includes(code)) {
    return new MailError('mail_connect', 'Không kết nối được máy chủ SMTP qua kết nối mã hóa. Kiểm tra máy chủ, cổng và kiểu bảo mật.')
  }
  return new MailError('mail_unavailable', 'Máy chủ SMTP không nhận thư. Kiểm tra email gửi và cấu hình SMTP.')
}

const copy: Record<OtpPurpose, { subject: string, title: string, intro: string }> = {
  login: {
    subject: 'Mã đăng nhập Bàn biên tập',
    title: 'Xác thực đăng nhập',
    intro: 'Nhập mã dưới đây ở màn hình đăng nhập để hoàn tất đăng nhập vào Bàn biên tập.',
  },
  email_current: {
    subject: 'Xác nhận đổi email tài khoản Bàn biên tập',
    title: 'Xác nhận đổi email',
    intro: 'Tài khoản của bạn đang được đổi sang email nhận mã mới. Nhập mã dưới đây vào ô "Mã gửi tới email hiện tại" để xác nhận.',
  },
  email_new: {
    subject: 'Xác minh email tài khoản Bàn biên tập',
    title: 'Xác minh email',
    intro: 'Nhập mã dưới đây vào ô "Mã gửi tới email mới" để dùng email này nhận mã đăng nhập.',
  },
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)

/** Thư tự đứng được: không ảnh, font hay liên kết bên ngoài, không theo dõi lượt mở. */
export function renderOtpEmail(message: Pick<OtpMessage, 'code' | 'purpose'>): { subject: string, text: string, html: string } {
  if (!/^\d{8}$/.test(message.code) || !Object.hasOwn(copy, message.purpose)) throw new TypeError('Mã OTP hoặc loại thư không hợp lệ')
  const { subject, title, intro } = copy[message.purpose]
  const notes = [
    'Mã có hiệu lực 10 phút và chỉ dùng được một lần.',
    'Không chia sẻ mã với bất kỳ ai, kể cả người tự nhận là nhân viên hỗ trợ.',
    'Nếu bạn không yêu cầu, hãy bỏ qua thư này và đổi mật khẩu tài khoản.',
  ]
  const text = [senderName, title, intro, `Mã: ${message.code}`, ...notes].join('\n\n')
  const html = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#1b2533">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #dde3ea;border-radius:8px">
<tr><td style="padding:32px 28px">
<p style="margin:0 0 8px;font-size:13px;color:#5b6b80">${senderName}</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:30px">${escapeHtml(title)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:23px">${escapeHtml(intro)}</p>
<p style="margin:0 0 20px;padding:14px 0;text-align:center;font-size:32px;line-height:40px;letter-spacing:6px;font-weight:bold;background:#f3f5f8;border-radius:6px">${message.code}</p>
${notes.map(note => `<p style="margin:0 0 8px;font-size:13px;line-height:20px;color:#5b6b80">${escapeHtml(note)}</p>`).join('\n')}
</td></tr></table>
</td></tr></table>
</body></html>`
  return { subject, text, html }
}

export const smtpMailer: Mailer = {
  async sendOtp(config, message) {
    const mail = transport(config)
    active++
    try {
      const result = await mail.sendMail({
        from: { name: senderName, address: config.fromEmail }, to: message.to, ...renderOtpEmail(message),
        disableFileAccess: true, disableUrlAccess: true,
      })
      if (result.rejected?.length || !result.accepted?.length) throw new MailError('mail_unavailable', 'Máy chủ SMTP không nhận địa chỉ người nhận.')
    } catch (error) {
      throw error instanceof MailError ? error : classify(error)
    } finally {
      mail.close()
      active--
    }
  },
  async verify(config) {
    const mail = transport(config)
    active++
    try { await mail.verify() } catch (error) { throw classify(error) } finally {
      mail.close()
      active--
    }
  },
}
