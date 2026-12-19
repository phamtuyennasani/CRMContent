import { LakeScene } from '@/app/login/lake-scene'
import { siteOverlay } from '@/server/sites'
import { OverlayForm } from './overlay-form'

/** Ảnh mẫu nằm trên máy chủ. Chỉ phần chọn tệp, ghép ảnh và lưu cần tương tác. */
export async function ImageOverlay({ siteId }: { siteId: string }) {
  const settings = await siteOverlay(siteId)
  return <OverlayForm key={siteId} siteId={siteId} settings={settings}>
    <LakeScene still />
  </OverlayForm>
}
