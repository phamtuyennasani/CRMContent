import nodemailer from 'nodemailer'
import { tokenPattern } from './crypto.ts'

/**
 * Gửi email qua SMTP: mã xác thực (OTP), nhắc khách về gói và cảnh báo hệ thống. Cấu hình ở Cài đặt → Email / SMTP.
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

type OtpContent = { code: string } & (
  | { purpose: 'login' | 'email_current' | 'email_new', resetUrl?: never }
  | { purpose: 'password_reset', resetUrl: string }
)

export type OtpPurpose = OtpContent['purpose']
export type OtpMessage = OtpContent & { to: string }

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
  password_reset: {
    subject: 'Đặt lại mật khẩu Bàn biên tập',
    title: 'Đặt lại mật khẩu',
    intro: 'Mở liên kết trong thư này, nhập mã OTP bên dưới rồi nhập mật khẩu mới hai lần.',
  },
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)

/** Liên kết do CRM tạo từ PUBLIC_URL. Mã bí mật phải nằm sau dấu #. */
function checkedResetUrl(value: string): string {
  const url = URL.parse(value)
  const prefix = '#token='
  if (!url || !['https:', 'http:'].includes(url.protocol) ||
      value !== url.origin + '/dat-lai-mat-khau' + url.hash ||
      !url.hash.startsWith(prefix) || !tokenPattern.test(url.hash.slice(prefix.length))) {
    throw new TypeError('Liên kết đặt lại mật khẩu không hợp lệ')
  }
  return value
}

/** Khung chung của mọi thư. body là HTML đã escape, không tải tài nguyên từ xa. */
function layout(subject: string, body: string, footer: string): string {
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title>
<style>
@media (max-width:520px) {
  .wrap { padding:20px 12px !important }
  .card { padding:24px 18px !important }
  .code { font-size:28px !important;letter-spacing:3px !important }
}
</style></head>
<body style="margin:0;background:#f1f3ef;color:#18201c;font-family:Inter,Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f3ef"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px"><tr><td class="wrap" style="padding:32px 28px 36px">
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 4px 16px"><tr>
<td width="32" height="32" align="center" style="background:#2f6b5c;border-radius:9px;line-height:0">
<svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M6 5.25H10.5M6 8.25H12M3 14.625V3.75C3 3.35218 3.15804 2.97064 3.43934 2.68934C3.72064 2.40804 4.10218 2.25 4.5 2.25H13.5V15.75H4.5C4.15936 15.7608 3.82521 15.6552 3.55256 15.4507C3.27992 15.2463 3.08503 14.955 3 14.625Z" stroke-width="1.425" stroke-linecap="round" stroke-linejoin="round" stroke="#ffffff"/></svg>
</td>
<td style="padding-left:10px;font:600 16px/20px 'Be Vietnam Pro',Arial,sans-serif">${senderName}</td>
</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff;border:1px solid #e4e8e1;border-radius:16px"><tr>
<td class="card" style="padding:32px 36px;color:#2e3833;font-size:15px;line-height:24px">
${body}</td></tr></table>
<p style="margin:18px 4px 0;font-size:13px;line-height:20px;color:#5f6964">Thư tự động từ ${senderName}.<br>${escapeHtml(footer)}</p>
</td></tr></table></td></tr></table>
</body></html>`
}

/** Thư không tải tài nguyên từ xa. Chỉ thư đặt lại mật khẩu có liên kết về CRM. */
export function renderOtpEmail(message: OtpContent): { subject: string, text: string, html: string } {
  if (!/^\d{8}$/.test(message.code) || !Object.hasOwn(copy, message.purpose)) throw new TypeError('Mã OTP hoặc loại thư không hợp lệ')
  const resetUrl = message.purpose === 'password_reset' ? checkedResetUrl(message.resetUrl) : null
  const purpose = copy[message.purpose]
  const { subject } = purpose
  const login = message.purpose === 'login'
  const title = login ? 'Mã đăng nhập của bạn' : purpose.title
  const intro = login
    ? 'Có yêu cầu đăng nhập vào tài khoản của bạn trên một thiết bị mới. Nhập mã dưới đây để tiếp tục.'
    : purpose.intro
  const label = login ? 'Mã đăng nhập' : resetUrl ? 'Mã OTP đặt lại mật khẩu' : 'Mã xác thực'
  const code = `${message.code.slice(0, 4)} ${message.code.slice(4)}`
  const expires = resetUrl ? 'Liên kết và mã OTP có hiệu lực 10 phút và chỉ dùng được một lần.' : 'Mã có hiệu lực 10 phút và chỉ dùng được một lần.'
  const warning = resetUrl
    ? 'Không chia sẻ mã OTP hay liên kết này với bất kỳ ai, kể cả người tự xưng là quản trị viên hoặc nhân viên hỗ trợ.'
    : 'Không chia sẻ mã này với bất kỳ ai, kể cả người tự xưng là quản trị viên hay nhân viên hỗ trợ. Bàn biên tập không bao giờ hỏi mã qua điện thoại hay tin nhắn.'
  const unrequested = resetUrl
    ? 'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua thư này. Mật khẩu của bạn vẫn giữ nguyên.'
    : 'Không phải bạn? Đổi mật khẩu ngay và báo cho quản trị viên.'
  const footer = 'Bạn nhận thư này vì địa chỉ này được dùng để nhận mã OTP. Vui lòng không trả lời thư.'
  const text = [
    senderName, title, intro, `${label}: ${message.code}`,
    ...(resetUrl ? [resetUrl] : []), expires, warning, unrequested, footer,
  ].join('\n\n')
  const resetLink = resetUrl ? `
<p style="margin:20px 0;text-align:center">
<a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#17614e;color:#fff;padding:12px 24px;border-radius:8px;font-weight:600;text-decoration:none">Đặt lại mật khẩu</a>
</p>
<p style="margin:0;color:#4a544f;font-size:14px;line-height:21px">Nếu nút không mở được, hãy sao chép toàn bộ liên kết dưới đây vào trình duyệt.</p>
<p dir="ltr" style="margin:6px 0 0;word-break:break-all;overflow-wrap:anywhere;font-size:13px;line-height:20px">${escapeHtml(resetUrl)}</p>` : ''

  const html = layout(subject, `<h1 style="margin:0 0 12px;color:#18201c;font:700 26px/34px 'Be Vietnam Pro',Arial,sans-serif;letter-spacing:-.26px">${escapeHtml(title)}</h1>
<p style="margin:0 0 8px">Chào bạn,</p>
<p style="margin:0 0 22px">${escapeHtml(intro)}</p>
<div style="padding:20px 8px;text-align:center;background:#f2f7f4;border:1px solid #d6e6de;border-radius:14px;color:#4a544f;font-size:13px;line-height:19px">
<div style="font-weight:500;line-height:16px;letter-spacing:.26px">${label}</div>
<div class="code" aria-label="${message.code}" dir="ltr" style="margin:8px 0 10px;font:500 40px/44px 'DM Mono',Consolas,monospace;letter-spacing:5.6px;color:#18201c;white-space:nowrap">${code}</div>
${expires}
</div>
${resetLink}
<p style="margin:22px 0 16px;padding:14px 16px;background:#fbf4e6;color:#5e420c;border-radius:12px;font-size:14px;line-height:21px">${warning}</p>
<p style="margin:0;font-size:14px;line-height:22px;color:#4a544f">${unrequested}</p>
`, footer)
  return { subject, text, html }
}

export interface Notice {
  subject: string
  title: string
  /** Mỗi dòng là một đoạn văn bản thường, không phải HTML. */
  lines: string[]
  /** Chỉ là liên kết về CRM, tạo từ PUBLIC_URL. */
  link?: { label: string, url: string } | undefined
  /** Vì sao người nhận có thư này. */
  footer: string
}

export interface NoticeMailer {
  sendNotice(config: SmtpConfig, message: Notice & { to: string }): Promise<void>
}

/** Thư thông báo: nhắc khách về gói, cảnh báo hệ thống cho quản trị. */
export function renderNoticeEmail(notice: Notice): { subject: string, text: string, html: string } {
  const { title, lines, link, footer } = notice
  // Tên khách, tên gói nằm trong tiêu đề: bỏ ký tự xuống dòng để không chèn được header.
  const subject = notice.subject.replace(/[\u0000-\u001f\u007f]+/g, ' ')
  if (link && !['https:', 'http:'].includes(URL.parse(link.url)?.protocol ?? '')) throw new TypeError('Liên kết trong thư không hợp lệ')
  const text = [senderName, title, ...lines, ...(link ? [`${link.label}: ${link.url}`] : []), footer].join('\n\n')
  const html = layout(subject, `<h1 style="margin:0 0 12px;color:#18201c;font:700 24px/32px 'Be Vietnam Pro',Arial,sans-serif;letter-spacing:-.24px">${escapeHtml(title)}</h1>
${lines.map(line => `<p style="margin:0 0 14px;overflow-wrap:anywhere">${escapeHtml(line)}</p>`).join('\n')}
${link ? `<p style="margin:22px 0 0"><a href="${escapeHtml(link.url)}" style="display:inline-block;background:#17614e;color:#fff;padding:12px 24px;border-radius:8px;font-weight:600;text-decoration:none">${escapeHtml(link.label)}</a></p>` : ''}
`, footer)
  return { subject, text, html }
}

async function send(config: SmtpConfig, to: string, content: { subject: string, text: string, html: string }) {
  const mail = transport(config)
  active++
  try {
    const result = await mail.sendMail({
      from: { name: senderName, address: config.fromEmail }, to, ...content,
      disableFileAccess: true, disableUrlAccess: true,
    })
    if (result.rejected?.length || !result.accepted?.length) throw new MailError('mail_unavailable', 'Máy chủ SMTP không nhận địa chỉ người nhận.')
  } catch (error) {
    throw error instanceof MailError ? error : classify(error)
  } finally {
    mail.close()
    active--
  }
}

export const smtpMailer: Mailer & NoticeMailer = {
  sendOtp: (config, message) => send(config, message.to, renderOtpEmail(message)),
  sendNotice: (config, { to, ...notice }) => send(config, to, renderNoticeEmail(notice)),
  async verify(config) {
    const mail = transport(config)
    active++
    try { await mail.verify() } catch (error) { throw classify(error) } finally {
      mail.close()
      active--
    }
  },
}
