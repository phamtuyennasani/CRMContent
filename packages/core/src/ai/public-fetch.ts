import { lookup } from 'node:dns/promises'
import type { LookupAddress } from 'node:dns'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'

/**
 * Gọi tới địa chỉ do người dùng nhập (Base URL của nhà cung cấp AI, webhook).
 * Chặn mạng nội bộ: kiểm tra mọi IP mà tên miền trỏ tới rồi kết nối đúng IP đã kiểm tra,
 * để tên miền không đổi sang IP nội bộ giữa lúc kiểm tra và lúc kết nối.
 * Không theo chuyển hướng, không nhận nén, giới hạn dung lượng phản hồi.
 */

export class NetworkError extends Error {
  override name = 'NetworkError'
  readonly code: 'invalid_url' | 'private_address' | 'unreachable' | 'timeout' | 'redirect' | 'too_large' | 'bad_response'
  constructor(code: NetworkError['code'], message: string) {
    super(message)
    this.code = code
  }
}

export interface FetchPolicy {
  /** Cho phép http và địa chỉ nội bộ, ví dụ máy chủ AI chạy trong mạng LAN. Chỉ quản trị mới được bật. */
  allowPrivate: boolean
}

export interface PublicFetchInit {
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
  maxBytes?: number
}

const stripBrackets = (host: string) => host.replace(/^\[|\]$/g, '')

export function isPublicAddress(address: string): boolean {
  return ipaddr.isValid(address) && ipaddr.process(address).range() === 'unicast'
}

/** Kiểm tra cú pháp và tên máy, chưa phân giải DNS. */
export function checkUrl(input: string, policy: FetchPolicy): URL {
  let url: URL
  try { url = new URL(input) } catch { throw new NetworkError('invalid_url', 'Địa chỉ không hợp lệ.') }
  if (url.username || url.password || url.hash) throw new NetworkError('invalid_url', 'Địa chỉ không được chứa tên đăng nhập, mật khẩu hay phần #.')
  if (url.protocol !== 'https:' && !(policy.allowPrivate && url.protocol === 'http:')) {
    throw new NetworkError('invalid_url', 'Địa chỉ phải bắt đầu bằng https://')
  }
  const host = stripBrackets(url.hostname).toLowerCase().replace(/\.$/, '')
  if (!policy.allowPrivate && (isIP(host) ? !isPublicAddress(host)
    : !host.includes('.') || /(?:^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example)$/.test(host))) {
    throw new NetworkError('private_address', 'Địa chỉ trỏ vào mạng nội bộ, không được phép.')
  }
  return url
}

export interface Resolver { (hostname: string): Promise<LookupAddress[]> }
const systemResolver: Resolver = hostname => lookup(hostname, { all: true })

async function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort = () => {}
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try { signal.throwIfAborted(); return await Promise.race([work, aborted]) } finally { signal.removeEventListener('abort', onAbort) }
}

const timeoutError = () => new NetworkError('timeout', 'Máy chủ không phản hồi kịp.')
const isTimeout = (error: unknown) => error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')

export async function publicFetch(input: string, init: PublicFetchInit, policy: FetchPolicy, resolve: Resolver = systemResolver): Promise<Response> {
  const url = checkUrl(input, policy)
  const host = stripBrackets(url.hostname)
  const signal = init.signal ?? AbortSignal.timeout(60_000)
  const maxBytes = init.maxBytes ?? 8 * 1024 * 1024

  let addresses: LookupAddress[]
  try {
    const literal = isIP(host)
    addresses = literal ? [{ address: host, family: literal }] : await untilAborted(resolve(host), signal)
  } catch (error) {
    if (isTimeout(error)) throw timeoutError()
    throw new NetworkError('unreachable', `Không tìm thấy máy chủ ${url.hostname}.`)
  }
  const destination = addresses[0]
  if (!destination) throw new NetworkError('unreachable', `Không tìm thấy máy chủ ${url.hostname}.`)
  if (!policy.allowPrivate && addresses.some(item => !isPublicAddress(item.address))) {
    throw new NetworkError('private_address', 'Địa chỉ trỏ vào mạng nội bộ, không được phép.')
  }

  const headers: Record<string, string> = { ...init.headers, 'accept-encoding': 'identity' }
  if (init.body != null) headers['content-length'] = String(Buffer.byteLength(init.body))
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest

  return new Promise<Response>((done, fail) => {
    const request = send(url, {
      method: init.method ?? 'GET', headers, signal, agent: false, family: destination.family,
      lookup: (_host, _options, callback) => callback(null, destination.address, destination.family),
    }, response => {
      const status = response.statusCode ?? 502
      const reject = (error: NetworkError) => { response.destroy(); fail(error) }
      if (status >= 300 && status < 400) return reject(new NetworkError('redirect', 'Máy chủ chuyển hướng sang địa chỉ khác. Nhập đúng địa chỉ cuối cùng.'))
      if (status < 200 || status > 599) return reject(new NetworkError('bad_response', 'Máy chủ trả về phản hồi không hợp lệ.'))
      const encoding = response.headers['content-encoding']
      if (encoding && encoding.toLowerCase() !== 'identity') return reject(new NetworkError('bad_response', 'Máy chủ trả về dữ liệu nén không được hỗ trợ.'))
      const length = Number(response.headers['content-length'] ?? 0)
      if (length > maxBytes) return reject(new NetworkError('too_large', 'Phản hồi của máy chủ quá lớn.'))

      const responseHeaders = new Headers()
      for (const [name, value] of Object.entries(response.headers)) {
        if (value == null || ['set-cookie', 'connection', 'transfer-encoding', 'keep-alive'].includes(name)) continue
        for (const item of Array.isArray(value) ? value : [value]) responseHeaders.append(name, item)
      }
      if (status === 204 || status === 205) { response.destroy(); done(new Response(null, { status, headers: responseHeaders })); return }

      let bytes = 0
      let finished = false
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const stop = (error: Error) => { if (!finished) { finished = true; controller.error(error) } }
          response.on('data', (chunk: Buffer) => {
            if (finished) return
            bytes += chunk.byteLength
            if (bytes > maxBytes) { stop(new NetworkError('too_large', 'Phản hồi của máy chủ quá lớn.')); response.destroy(); return }
            controller.enqueue(new Uint8Array(chunk))
            if ((controller.desiredSize ?? 0) <= 0) response.pause()
          })
          // Hết giờ khi đang nhận dữ liệu (luồng SSE dài) vẫn báo là hết giờ, không phải mất kết nối.
          const broken = (error?: unknown) => isTimeout(error) || signal.aborted ? timeoutError() : new NetworkError('unreachable', 'Kết nối bị ngắt giữa chừng.')
          response.once('end', () => { if (!finished) { finished = true; controller.close() } })
          response.once('error', error => stop(broken(error)))
          response.once('aborted', () => stop(broken()))
        },
        pull() { response.resume() },
        cancel() { finished = true; response.destroy() },
      })
      done(new Response(body, { status, headers: responseHeaders }))
    })
    request.once('error', error => fail(isTimeout(error) || signal.aborted ? timeoutError()
      : new NetworkError('unreachable', `Không kết nối được tới ${url.host}.`)))
    request.end(init.body)
  })
}

/** Lỗi khi đang đọc thân phản hồi, đổi thành NetworkError; NetworkError giữ nguyên. */
export function readFailure(error: unknown): NetworkError {
  if (error instanceof NetworkError) return error
  if (isTimeout(error)) return timeoutError()
  return new NetworkError('unreachable', 'Kết nối bị ngắt giữa chừng.')
}

/** Đọc toàn bộ phản hồi dạng chữ; lỗi đọc giữa chừng là NetworkError. */
export async function readText(response: Response): Promise<string> {
  try { return await response.text() } catch (error) { throw readFailure(error) }
}

/** Đọc toàn bộ phản hồi dạng JSON; không phải JSON thì trả undefined. */
export async function readJson(response: Response): Promise<unknown> {
  const text = await readText(response)
  try { return JSON.parse(text) } catch { return undefined }
}
