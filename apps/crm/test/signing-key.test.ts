import { sign } from 'node:crypto'
import { expect, it } from 'vitest'
import { digest, normalizePublicKey, siteProofMessage, verifySiteProof } from '@crm/core'
import { generateSigningKey } from '../src/components/sites/signing-key'

it('khóa tạo trên CRM ký được yêu cầu API và chữ ký từ cặp khóa khác bị từ chối', async () => {
  const pair = await generateSigningKey()
  const other = await generateSigningKey()
  expect(pair.privateKey.startsWith('-----BEGIN PRIVATE KEY-----')).toBe(true)
  const site = { id: 'demo', tokenHash: digest('test-token'), proofRequired: true, publicKey: normalizePublicKey(pair.publicKey) }
  expect(normalizePublicKey(other.publicKey)).not.toBe(site.publicKey)

  const now = new Date('2026-01-01T00:00:00Z')
  const created = String(now.getTime() / 1000)
  const nonce = '01'.repeat(16)
  const request = { method: 'GET', target: '/v1/models', body: Buffer.alloc(0), ip: '127.0.0.1' }
  const message = siteProofMessage(site, request.method, request.target, '', request.body, '', '', created, nonce)
  function verify(privateKey: string) {
    const signature = sign('sha256', Buffer.from(message), privateKey).toString('base64url')
    const headers = new Headers({ 'X-Site-Proof': `${created}.${nonce}.${signature}` })
    return verifySiteProof(site, { ...request, headers }, now)
  }

  expect(verify(pair.privateKey)).toMatchObject({ nonce })
  expect(() => verify(other.privateKey)).toThrow(expect.objectContaining({ code: 'site_proof_invalid' }))
})
