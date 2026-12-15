import { createPublicKey, verify } from 'node:crypto'
import { ER_DUP_ENTRY, mysqlErrno, type Database, type Tx } from '@crm/db'
import { digest } from '../crypto.ts'
import { ApiError, type PublicRequest } from './http.ts'

/** Website gọi API bằng token (Bearer) và, khi bật, chữ ký máy chủ X-Site-Proof (docs/02, mục A4). */

export interface AuthedSite {
  id: string
  customerId: string
  tokenHash: string
  domain: string
  proofRequired: boolean
  publicKey: string | null
  catalogUrl: string | null
  /** Chữ ký đã kiểm, chưa ghi nhận. Yêu cầu ghi phải ghi nhận trong cùng transaction. */
  proof?: { nonce: string, expiresAt: Date }
}

const invalidProof = () => new ApiError(401, 'site_proof_invalid', 'Chữ ký máy chủ website không hợp lệ hoặc đã hết hạn.')
const invalidToken = () => new ApiError(401, 'invalid_site_token', 'Token website không hợp lệ.')

export function siteProofMessage(site: Pick<AuthedSite, 'id' | 'tokenHash'>, method: string, target: string, origin: string, body: Buffer | string,
  idempotency: string, ifMatch: string, created: string, nonce: string): string {
  return ['site-request-v1', site.id, site.tokenHash, method, target, origin, digest(body), idempotency, ifMatch, created, nonce].join('\n')
}

/** Trả nonce cần ghi nhận, hoặc undefined khi website không bắt buộc chữ ký. */
export function verifySiteProof(site: Pick<AuthedSite, 'id' | 'tokenHash' | 'proofRequired' | 'publicKey'>, request: PublicRequest, now = new Date()) {
  if (!site.proofRequired && !site.publicKey) return undefined
  if (!site.publicKey) throw new ApiError(403, 'site_signing_key_required', 'Website cần đăng ký khóa ký trong CRM trước khi sử dụng API.')
  const proof = request.headers.get('x-site-proof')
  if (!proof || proof.length > 512) throw invalidProof()
  const match = /^([1-9]\d{9,12})\.([a-f0-9]{32})\.([A-Za-z0-9_-]{80,110})$/.exec(proof)
  if (!match) throw invalidProof()
  const [, created, nonce, encoded] = match as unknown as [string, string, string, string]
  const seconds = Math.floor(now.getTime() / 1000)
  // Trễ tối đa 60 giây, sớm tối đa 10 giây.
  if (Number(created) < seconds - 60 || Number(created) > seconds + 10) throw invalidProof()
  const signature = Buffer.from(encoded, 'base64url')
  if (signature.toString('base64url') !== encoded) throw invalidProof()
  const message = siteProofMessage(site, request.method, request.target, request.headers.get('origin') ?? '', request.body,
    request.headers.get('idempotency-key') ?? '', request.headers.get('if-match') ?? '', created, nonce)
  try {
    if (!verify('sha256', Buffer.from(message), createPublicKey(site.publicKey), signature)) throw invalidProof()
  } catch { throw invalidProof() }
  return { nonce, expiresAt: new Date((Number(created) + 61) * 1000) }
}

/** Mỗi chữ ký chỉ dùng một lần. Gọi trong transaction của thao tác ghi. */
export async function admitSiteProof(db: Database | Tx, site: Pick<AuthedSite, 'id' | 'tokenHash' | 'publicKey' | 'proof'>, now = new Date()) {
  if (!site.proof) return
  if (site.proof.expiresAt.getTime() <= now.getTime()) throw invalidProof()
  try {
    await db.insertInto('site_request_nonces').values({
      id: digest(`${site.id}:${site.tokenHash}:${site.publicKey}:${site.proof.nonce}`), expires_at: site.proof.expiresAt,
    }).execute()
  } catch (error) {
    if (mysqlErrno(error) === ER_DUP_ENTRY) throw new ApiError(409, 'site_proof_replayed', 'Chữ ký này đã được sử dụng. Hãy cấp chữ ký mới cho yêu cầu tiếp theo.')
    throw error
  }
}

const siteColumns = ['id', 'customer_id', 'token_hash', 'domain', 'proof_required', 'signing_public_key', 'catalog_url'] as const
type SiteRow = { id: string, customer_id: string, token_hash: string | null, domain: string, proof_required: number, signing_public_key: string | null, catalog_url: string | null }
export const toAuthedSite = (row: SiteRow): AuthedSite => ({
  id: row.id, customerId: row.customer_id, tokenHash: row.token_hash ?? '', domain: row.domain, proofRequired: row.proof_required === 1,
  publicKey: row.signing_public_key, catalogUrl: row.catalog_url,
})

/** Bearer token và chữ ký. Yêu cầu GET ghi nhận chữ ký ngay; yêu cầu ghi để dành cho transaction. */
export async function authenticateSite(db: Database, request: PublicRequest, now = new Date()): Promise<AuthedSite> {
  const auth = /^Bearer ([A-Za-z0-9_-]{16,256})$/i.exec(request.headers.get('authorization') ?? '')
  if (!auth) throw invalidToken()
  const tokenHash = digest(auth[1]!)
  const row = await db.selectFrom('sites').select(siteColumns).where('token_hash', '=', tokenHash).executeTakeFirst()
  if (!row) throw invalidToken()
  const site = toAuthedSite(row)
  const proof = verifySiteProof(site, request, now)
  if (proof) site.proof = proof
  if (request.method === 'GET' || request.method === 'HEAD') {
    await admitSiteProof(db, site, now)
    delete site.proof
  }
  await db.updateTable('sites').set({ last_used_at: now }).where('id', '=', site.id)
    .where(eb => eb.or([eb('last_used_at', 'is', null), eb('last_used_at', '<', new Date(now.getTime() - 60_000))])).execute()
  return site
}

/**
 * Khóa website trong transaction ghi: đổi token, khóa ký hay chủ sở hữu giữa chừng thì từ chối.
 * Đồng thời ghi nhận chữ ký dùng một lần.
 */
export async function lockSite(tx: Tx, site: AuthedSite, now = new Date()) {
  let query = tx.selectFrom('sites').select([...siteColumns, 'webhook_url', 'webhook_secret_encrypted'])
    .where('id', '=', site.id).where('customer_id', '=', site.customerId).where('token_hash', '=', site.tokenHash)
  query = site.publicKey === null ? query.where('signing_public_key', 'is', null) : query.where('signing_public_key', '=', site.publicKey)
  const row = await query.forUpdate().executeTakeFirst()
  if (!row) throw new ApiError(401, 'invalid_site_token', 'Token hoặc chủ sở hữu website đã thay đổi. Vui lòng kết nối lại.')
  await admitSiteProof(tx, site, now)
  return row
}
