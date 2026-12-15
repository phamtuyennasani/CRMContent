import { serveImage } from '@crm/core'
import { runtime } from '@/server/runtime'

export async function GET(request: Request, context: RouteContext<'/media/[filename]'>) {
  const [{ db, env }, { filename }] = await Promise.all([runtime(), context.params])
  return serveImage(db, env.mediaDir, filename, request)
}

export const HEAD = GET
