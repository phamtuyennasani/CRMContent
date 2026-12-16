import { handlePublic, toResponse, type PublicContext } from '@crm/core'
import { runtime } from '@/server/runtime'

// API cho website và widget (docs/02, phần A). Không qua đăng nhập, CSRF hay chuyển hướng của CRM.
export const dynamic = 'force-dynamic'

async function handle(request: Request): Promise<Response> {
  const { env, db } = await runtime()
  const url = new URL(request.url)
  const forwarded = (request.headers.get('x-forwarded-for') ?? '').split(',').map(part => part.trim()).filter(Boolean)
  const ctx: PublicContext = { db, encryptionKey: env.encryptionKey, publicUrl: env.publicUrl.origin, production: env.production, mode: env.mode }
  const response = await handlePublic(ctx, {
    method: request.method,
    // Chữ ký X-Site-Proof gồm đường dẫn và query đúng như website đã gửi.
    target: url.pathname + url.search,
    headers: request.headers,
    body: request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS' ? Buffer.alloc(0) : Buffer.from(await request.arrayBuffer()),
    ip: forwarded[forwarded.length - Math.max(env.trustedProxyHops, 1)] ?? 'unknown',
  })
  return toResponse(response)
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE, handle as OPTIONS, handle as PUT }
