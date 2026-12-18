import { withTransaction, type Database } from '@crm/db'
import { notFound, UserError } from '../errors.ts'
import { normalizeFrame, normalizeLogo, overlayModes, overlayPreview, type FrameWindow, type ImageOverlay, type OverlayMode } from '../media/overlay.ts'
import type { SiteScope } from './sites.ts'

/**
 * Logo và khung của từng website. Mỗi website giữ tối đa một logo và một khung,
 * rồi chọn riêng cho ảnh đại diện và ảnh trong bài: không đóng, đóng logo hoặc lồng khung.
 */

export interface SiteOverlaySettings {
  cover: OverlayMode
  inline: OverlayMode
  hasLogo: boolean
  hasFrame: boolean
}

export interface SiteOverlayInput {
  cover: OverlayMode
  inline: OverlayMode
  /** Tệp mới tải lên. Bỏ trống: giữ tệp đang có. null: gỡ tệp. */
  logo?: Buffer | null
  frame?: Buffer | null
}

const isMode = (value: unknown): value is OverlayMode => overlayModes.includes(value as OverlayMode)
// MySQL trả biểu thức "IS NOT NULL" dạng BIGINT, driver đọc thành chuỗi '0' hoặc '1'.
const yes = (value: unknown) => Number(value) === 1

async function requireSite(db: Database, scope: SiteScope, siteId: string) {
  let query = db.selectFrom('sites').select('id').where('id', '=', siteId)
  if (scope.customerId) query = query.where('customer_id', '=', scope.customerId)
  if (!await query.executeTakeFirst()) throw notFound('website')
}

export async function getSiteOverlay(db: Database, scope: SiteScope, siteId: string): Promise<SiteOverlaySettings> {
  await requireSite(db, scope, siteId)
  const row = await db.selectFrom('site_image_overlays').select(eb => ['cover_mode', 'inline_mode',
    eb('logo', 'is not', null).as('has_logo'), eb('frame', 'is not', null).as('has_frame')]).where('site_id', '=', siteId).executeTakeFirst()
  return { cover: row?.cover_mode ?? 'none', inline: row?.inline_mode ?? 'none', hasLogo: yes(row?.has_logo), hasFrame: yes(row?.has_frame) }
}

/** Lưu lựa chọn và tệp mới. Tệp được kiểm tra và chuẩn hóa trước khi ghi; chọn kiểu nào thì phải có tệp của kiểu đó. */
export async function saveSiteOverlay(db: Database, scope: SiteScope, siteId: string, input: SiteOverlayInput): Promise<void> {
  if (!isMode(input.cover) || !isMode(input.inline)) throw new UserError('invalid_input', 'Chọn cách đóng ảnh hợp lệ.')
  // Xử lý ảnh trước, ngoài transaction.
  const logo = input.logo ? await normalizeLogo(input.logo) : input.logo
  const frame = input.frame ? await normalizeFrame(input.frame) : input.frame
  await withTransaction(db, async tx => {
    let site = tx.selectFrom('sites').select('id').where('id', '=', siteId)
    if (scope.customerId) site = site.where('customer_id', '=', scope.customerId)
    if (!await site.forUpdate().executeTakeFirst()) throw notFound('website')
    const current = await tx.selectFrom('site_image_overlays').select(eb => [
      eb('logo', 'is not', null).as('has_logo'), eb('frame', 'is not', null).as('has_frame')]).where('site_id', '=', siteId).executeTakeFirst()
    const hasLogo = logo === undefined ? yes(current?.has_logo) : logo !== null
    const hasFrame = frame === undefined ? yes(current?.has_frame) : frame !== null
    const modes = [input.cover, input.inline]
    if (modes.includes('logo') && !hasLogo) throw new UserError('invalid_input', 'Tải logo lên trước khi chọn đóng logo.')
    if (modes.includes('frame') && !hasFrame) throw new UserError('invalid_input', 'Tải khung lên trước khi chọn lồng khung.')
    const values = {
      cover_mode: input.cover, inline_mode: input.inline,
      ...(logo !== undefined && { logo }),
      ...(frame !== undefined && { frame: frame?.png ?? null, frame_window: frame ? JSON.stringify(frame.window) : null }),
    }
    // Không dùng INSERT ... ON DUPLICATE KEY UPDATE: MySQL kiểm tra ràng buộc CHECK trên dòng định chèn (chưa có tệp) trước khi chuyển sang cập nhật.
    if (current) await tx.updateTable('site_image_overlays').set(values).where('site_id', '=', siteId).execute()
    else await tx.insertInto('site_image_overlays').values({ site_id: siteId, ...values }).execute()
  })
}

async function assets(db: Database, siteId: string) {
  const row = await db.selectFrom('site_image_overlays').select(['cover_mode', 'inline_mode', 'logo', 'frame', 'frame_window'])
    .where('site_id', '=', siteId).executeTakeFirst()
  const logo: ImageOverlay | null = row?.logo ? { kind: 'logo', png: row.logo } : null
  const frame: ImageOverlay | null = row?.frame && row.frame_window
    ? { kind: 'frame', png: row.frame, window: row.frame_window as unknown as FrameWindow } : null
  const pick = (mode: OverlayMode | undefined) => mode === 'logo' ? logo : mode === 'frame' ? frame : null
  return { logo, frame, cover: pick(row?.cover_mode), inline: pick(row?.inline_mode) }
}

/** Lớp phủ worker dùng khi lưu ảnh của website: theo ảnh đại diện và ảnh trong bài. */
export async function siteImageOverlays(db: Database, siteId: string): Promise<{ cover: ImageOverlay | null, inline: ImageOverlay | null }> {
  const { cover, inline } = await assets(db, siteId)
  return { cover, inline }
}

/** Ảnh mẫu WebP đã đóng logo và đã lồng khung đang lưu, để xem thử. */
export async function siteOverlayPreviews(db: Database, scope: SiteScope, siteId: string): Promise<{ logo: Buffer | null, frame: Buffer | null }> {
  await requireSite(db, scope, siteId)
  const { logo, frame } = await assets(db, siteId)
  return { logo: logo && await overlayPreview(logo), frame: frame && await overlayPreview(frame) }
}
