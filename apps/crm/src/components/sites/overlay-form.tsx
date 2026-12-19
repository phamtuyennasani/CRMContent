'use client'

import { useRef, useState, type ReactNode } from 'react'
import { logoBox, logoGeometry, overlayModes, usesLayer, type LogoLayout, type OverlayMode } from '@crm/core/overlay-layout'
import { Button } from '@/components/ui'
import { Info18, Save, Trash15 } from '@/components/icons'
import { Feedback, useMutation } from '@/components/customers/forms'
import { saveOverlayAction } from '@/app/(app)/website/actions'
import type { siteOverlay } from '@/server/sites'
import { kinds, readLayer, type Kind, type Layer } from './overlay-file'
import { LogoControls, LogoHandle, position } from './logo-editor'
import styles from './overlay.module.css'

type Settings = Awaited<ReturnType<typeof siteOverlay>>
type Slot = 'cover' | 'inline'
const slots = { cover: 'Ảnh đại diện', inline: 'Ảnh trong bài' }
const modes = { none: 'Không đóng', logo: 'Đóng logo', frame: 'Lồng khung', both: 'Cả hai' }
const samples = { none: 'Ảnh gốc', logo: 'Logo', frame: 'Khung ảnh', both: 'Cả hai' }
const bothHint = 'Tải cả logo và khung ảnh lên để dùng cùng lúc'

// undefined giữ tệp đã lưu, null đánh dấu gỡ, còn lại là một lần chọn tệp mới.
type Selection = { name: string, layer?: Layer, error?: string }

function useAsset(kind: Kind, saved: Layer | null) {
  const input = useRef<HTMLInputElement>(null)
  const [selection, setSelection] = useState<Selection | null>()
  const layer = selection === undefined ? saved : selection?.layer

  function reset() {
    if (input.current) input.current.value = ''
    setSelection(undefined)
  }

  async function choose(file: File) {
    const name = file.name
    setSelection({ name })
    try {
      const layer = await readLayer(kind, file)
      // Bỏ kết quả nếu người dùng đổi hoặc hủy tệp trong lúc đọc ảnh.
      if (input.current?.files?.[0] === file) setSelection({ name, layer })
    } catch (error) {
      if (input.current?.files?.[0] === file) setSelection({ name, error: (error as Error).message })
    }
  }

  return { kind, input, selection, layer, choose, reset, remove: () => setSelection(null) }
}

type AssetState = ReturnType<typeof useAsset>

function Asset({ asset, onPreview, onChoose, onEdit }: {
  asset: AssetState, onPreview: () => void, onChoose: () => void, onEdit: () => void
}) {
  const { input, kind, layer, selection } = asset
  const { label, accept, format, hint } = kinds[kind]
  const changed = selection !== undefined
  const removed = selection === null
  const name = label.toLowerCase()
  const error = selection?.error
  return <div className={styles.asset}>
    {layer ? <button type="button" className={styles.thumb} onClick={onPreview} aria-label={`Xem trước ${name}`}>
      <img src={layer.src} alt="" />
    </button> : <div className={styles.thumb} aria-hidden="true">
      <svg viewBox="0 0 48 32" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
        <rect x="2" y="2" width="44" height="28" rx="4" />
        <path d="m3 25 11-8 7 5 11-10 13 11" />
        {kind === 'logo' ? <rect x="6" y="6" width="12" height="6" rx="1" fill="currentColor" />
          : <rect x="6" y="6" width="36" height="20" rx="1" />}
      </svg>
    </div>}
    <div className={styles.assetText}>
      <h3>{label}</h3>
      <div id={`hint-${kind}`}>
        {removed ? 'Sẽ gỡ khi lưu' : selection ? <span title={selection.name}>{selection.name}</span>
          : layer ? 'Đã tải lên' : <>{format}<br />{hint}</>}
      </div>
      {error && <span id={`error-${kind}`} role="alert" className="field-error">{error}</span>}
      {removed && <input type="hidden" name={`remove-${kind}`} value="1" />}
      {(changed || layer) && <button type="button" className={styles.undo}
        aria-label={changed ? `Hoàn tác thay đổi ${name}` : `Gỡ ${name}`}
        onClick={() => { changed ? asset.reset() : asset.remove(); onEdit() }}>
        {!changed && <Trash15 />}{changed ? 'Hoàn tác' : 'Gỡ'}
      </button>}
    </div>
    <label className={styles.upload}>
      <svg data-button-icon="upload" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 10V2m-3 3 3-3 3 3M2 10v2a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-2" />
      </svg>
      {layer || selection ? 'Đổi tệp' : 'Tải lên'}
      <input ref={input} type="file" name={kind} accept={accept}
        aria-label={layer || selection ? `Đổi tệp ${name}` : `Tải lên ${name}`}
        aria-describedby={error ? `error-${kind}` : `hint-${kind}`} aria-invalid={!!error}
        onChange={event => {
          const file = event.target.files?.[0]
          if (!file) { asset.reset(); return }
          void asset.choose(file)
          onChoose()
        }} />
    </label>
  </div>
}

function Preview({ mode, onChange, logo, frame, children, editor }: {
  mode: OverlayMode, onChange: (mode: OverlayMode) => void, logo: AssetState, frame: AssetState, children: ReactNode
  editor: React.ComponentProps<typeof LogoHandle> | null
}) {
  const asset = mode === 'logo' ? logo : mode === 'frame' ? frame : null
  const border = usesLayer(mode, 'frame') ? frame.layer : null
  const editing = usesLayer(mode, 'logo') && editor
  const canCombine = !!logo.layer && !!frame.layer
  const captions = {
    none: 'Ảnh mẫu gốc · 1024 × 576 px · 16:9',
    logo: logo.layer ? 'Kéo logo để di chuyển, kéo góc để đổi cỡ, kéo nút tròn để xoay.' : 'Logo mặc định nằm ở góc trên bên trái',
    frame: border ? 'Ảnh được cắt và thu vừa vùng trong suốt của khung' : 'Tải khung lên để xem ảnh nằm trong vùng trong suốt',
    both: 'Logo nằm trên khung. Kéo góc để đổi cỡ, kéo nút tròn để xoay.',
  }
  const caption = asset?.selection && !asset.layer
    ? asset.selection.error ? 'Chọn tệp hợp lệ để xem trước' : 'Đang đọc ảnh…'
    : captions[mode]
  return <section className={`card ${styles.preview}`}>
    <header>
      <h2>Xem trước</h2>
      <div className={styles.samples} role="group" aria-label="Xem trước trên ảnh mẫu">
        {overlayModes.map(value => <button key={value} type="button" aria-pressed={value === mode}
          disabled={value === 'both' && !canCombine} title={value === 'both' && !canCombine ? bothHint : undefined}
          onClick={() => onChange(value)}>{samples[value]}</button>)}
      </div>
    </header>
    <figure>
      <div className={styles.sample} data-editing={!!editing} role={editing ? 'group' : 'img'}
        aria-label={editing ? 'Vị trí logo trên ảnh mẫu' : caption}>
        <div className={styles.picture}>
          <div className={styles.scene} data-framed={!!border} style={border ? position(border.box) : undefined}>
            {children}
          </div>
          {border && <img src={border.src} alt="" />}
        </div>
        {editing && <LogoHandle {...editing} />}
        {asset && !asset.layer && <span className={styles.guide} style={mode === 'logo' ? {
          left: `${logoBox.margin * 100}%`, top: `${logoBox.margin * 100 * 16 / 9}%`,
          width: `${logoBox.width * 100}%`, height: `${logoBox.height * 100}%`,
        } : undefined} />}
      </div>
      <figcaption>
        <span id="logo-instructions" aria-live="polite">
          {editing && editing.layout?.opacity === 0 ? 'Logo đang ẩn. Kéo thanh Độ mờ sang phải để hiện lại.' : caption}
          {editing && <span className="visually-hidden"> Dùng phím mũi tên để di chuyển, giữ Shift để đi nhanh hơn.</span>}
        </span>
        {editing && <button type="button" disabled={editing.disabled || !editing.layout} onClick={() => editing.onChange(null)}
          title="Đặt lại vị trí, kích thước, góc xoay và độ mờ logo">Đặt lại</button>}
      </figcaption>
    </figure>
    {editing && <LogoControls {...editing} />}
    <div className={styles.help}>
      <Info18 />
      <div>
        <h3>Cập nhật ảnh cho bài viết cũ</h3>
        <p>Mở bài viết, vào <strong>Hình ảnh</strong> và chọn <strong>Đóng lại logo, khung</strong>.
          CRM dùng lại ảnh gốc nên bạn không mất phí tạo ảnh mới.</p>
      </div>
    </div>
  </section>
}

export function OverlayForm({ siteId, settings, children }: { siteId: string, settings: Settings, children: ReactNode }) {
  const logo = useAsset('logo', settings.logo)
  const frame = useAsset('frame', settings.frame)
  const [preview, setPreview] = useState<OverlayMode>(settings.cover === 'none' ? settings.inline : settings.cover)
  const [values, setValues] = useState({ cover: settings.cover, inline: settings.inline })
  const [showResult, setShowResult] = useState(false)
  const [layout, setLayout] = useState<LogoLayout | null>(settings.logoLayout)
  const geometry = logo.layer && logoGeometry(logo.layer.width, logo.layer.height, layout)
  const placed = geometry && layout ? geometry.layout : null
  // Gỡ tệp nào thì chỉ tắt lớp đó. Giữ lựa chọn ban đầu tới khi lưu để có thể hoàn tác.
  function available(mode: OverlayMode): OverlayMode {
    const hasLogo = usesLayer(mode, 'logo') && logo.layer
    const hasFrame = usesLayer(mode, 'frame') && frame.layer
    return hasLogo && hasFrame ? 'both' : hasLogo ? 'logo' : hasFrame ? 'frame' : 'none'
  }
  const { pending, result, submit } = useMutation(saveOverlayAction.bind(null, siteId), () => {
    setValues({ cover: available(values.cover), inline: available(values.inline) })
    setLayout(placed)
    logo.reset()
    frame.reset()
  })
  const files = [logo, frame]
  const invalid = files.some(({ selection }) => selection && !selection.layer)
  const saved = showResult && !pending && !result.error && !!result.message

  return <form className={styles.editor} onSubmit={event => {
    if (invalid) { event.preventDefault(); return }
    setShowResult(true)
    submit(event)
  }} onChange={() => setShowResult(false)}>
    <fieldset className={`card ${styles.settings}`} disabled={pending}>
      <legend className="visually-hidden">Logo và khung ảnh</legend>
      {placed ? <>
        <input type="hidden" name="logo-left" value={placed.left} />
        <input type="hidden" name="logo-top" value={placed.top} />
        <input type="hidden" name="logo-size" value={placed.size} />
        <input type="hidden" name="logo-opacity" value={placed.opacity} />
        <input type="hidden" name="logo-rotation" value={placed.rotation} />
      </> : geometry && settings.logoLayout && <input type="hidden" name="reset-logo" value="1" />}
      <header>
        <h2>Tệp nhận diện</h2>
        <span>Tối đa 2 MB mỗi tệp</span>
      </header>
      {files.map(asset => <Asset key={asset.kind} asset={asset} onPreview={() => setPreview(asset.kind)}
        onChoose={() => setPreview((asset.kind === 'logo' ? frame : logo).layer ? 'both' : asset.kind)}
        onEdit={() => {
          setShowResult(false)
          if (asset.kind === 'logo' && asset.selection) setLayout(settings.logoLayout)
          if (preview === 'both') return
          if (asset.selection !== undefined && settings[asset.kind]) setPreview(asset.kind)
          else if (preview === asset.kind) setPreview('none')
        }} />)}
      <div className={styles.usage}>
        <h2>Cách áp dụng</h2>
        {(Object.keys(slots) as Slot[]).map(slot => <div className={styles.row} key={slot}>
          <span id={`label-${slot}`}>{slots[slot]}</span>
          <div className={styles.modes} role="radiogroup" aria-labelledby={`label-${slot}`}>
            {overlayModes.map(value => {
              const disabled = available(value) !== value
              const hint = value === 'both' ? bothHint : value !== 'none' ? `Tải ${kinds[value].label.toLowerCase()} lên trước` : undefined
              return <label key={value} title={disabled ? hint : undefined}>
                <input type="radio" name={slot} value={value} className="visually-hidden"
                  checked={available(values[slot]) === value} disabled={disabled}
                  onClick={() => setPreview(value)} onChange={() => setValues({ ...values, [slot]: value })} />
                <span>{modes[value]}</span>
              </label>
            })}
          </div>
        </div>)}
      </div>
      {showResult && result.error && <Feedback result={result} />}
      <footer>
        <span role="status" className={saved ? styles.saved : undefined}>
          {saved ? result.message : 'Dùng cho ảnh tạo sau khi lưu'}
        </span>
        <Button type="submit" loading={pending} disabled={invalid} icon={<Save saved={saved} />}>Lưu cài đặt ảnh</Button>
      </footer>
    </fieldset>
    <Preview mode={preview === 'both' ? available(preview) : preview} logo={logo} frame={frame} onChange={setPreview}
      editor={geometry && logo.layer ? {
        logo: logo.layer, geometry, layout, disabled: pending,
        onChange: next => { setLayout(next); setShowResult(false) },
      } : null}>{children}</Preview>
  </form>
}
