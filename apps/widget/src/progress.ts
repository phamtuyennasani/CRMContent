import { icons } from './icons.ts'
import { writingStageLabel, type WritingStage } from './shared/writing-stage.ts'

const steps: [WritingStage, string][] = [
  ['research', 'Nghiên cứu'], ['outline', 'Lập dàn ý'], ['draft', 'Viết nội dung'],
  ['seo_check', 'Kiểm tra SEO'], ['seo_repair', 'Chỉnh sửa SEO'], ['images', 'Tạo ảnh'],
]
export const stageName = (key: WritingStage) => steps.find(([id]) => key === id)![1]

type Scene = WritingStage | 'waiting' | 'translation' | 'done'

function clock(seconds: number, compact = false) {
  const minutes = String(Math.floor(seconds / 60)).padStart(compact ? 1 : 2, '0')
  return minutes + ':' + String(seconds % 60).padStart(2, '0')
}

export function writingProgress(root: ShadowRoot) {
  const get = (selector: string) => root.querySelector<HTMLElement>(selector)!
  const visual = get('.writing-visual')
  const list = get('.steps')
  const title = get('.writing-title')
  const offline = get('.offline')
  const pillTitle = get('.pill strong')
  const pillTime = get('.pill span')
  const elapsed = get('.writing-elapsed')
  const times = new Map<string, number>()
  let timer: number | undefined
  let started = 0
  let lastChange = 0
  let images = false
  let translation: { pair: string, names: string[], index: number } | undefined
  let phase = ''
  let label = ''

  function tick() {
    const seconds = Math.floor((Date.now() - started) / 1000)
    const minutes = Math.floor(seconds / 60)
    const duration = (minutes ? minutes + ' phút ' : '') + seconds % 60 + ' giây'
    elapsed.textContent = (label ? label + ' · đã chờ ' : 'Đã chờ ') + duration
    pillTime.textContent = (label ? label + ' · ' : '') + clock(seconds, true)
  }

  function stage(scene: Scene, message?: string, status = '') {
    const text = message ?? (scene === 'done' ? 'Đã viết' : scene === 'waiting' ? 'Chờ viết' : writingStageLabel(scene))
    if (title.textContent === text && scene === visual.dataset.stage && phase === status) return
    phase = status
    const previous = visual.dataset.stage
    const now = Date.now()
    if (previous && previous !== scene) {
      times.set(previous, Math.floor((now - lastChange) / 1000))
      lastChange = now
    }
    visual.dataset.stage = scene
    for (const group of visual.querySelectorAll<SVGGElement>('[data-scene]')) {
      group.classList.toggle('current', group.dataset.scene === scene)
    }
    title.textContent = pillTitle.textContent = text
    if (scene === 'images') images = true
    const order: [string, string][] = translation
      ? translation.names.map((name, i) => [String(i), name]) : steps.slice(0, images ? steps.length : -1)
    // Khi CRM chưa báo bước cụ thể, không gán một bước phỏng đoán cho yêu cầu.
    const scheduled = status === 'scheduled'
    const retrying = status === 'retrying'
    if (scene === 'waiting' && (scheduled || retrying)) order.unshift(['waiting', text])
    const index = scene === 'done' ? order.length : translation?.index ?? order.findIndex(([id]) => id === scene)
    label = translation?.pair ?? (index < 0 || scene === 'done' || scene === 'waiting' ? '' : `Bước ${index + 1}/${order.length}`)
    get('.writing-hint').hidden = Boolean(translation)
    get('.activity footer small').textContent = translation
      ? 'Dừng chờ thì bài vẫn được dịch và lưu trong CRM.' : 'Dừng chờ thì bài vẫn được viết và lưu trong CRM.'
    list.replaceChildren(...order.map(([key, name], i) => {
      const row = document.createElement('li')
      const number = document.createElement('span')
      number.className = 'step'
      const time = document.createElement('small')
      if (i < index) {
        number.classList.add('done')
        number.innerHTML = icons.check
        number.setAttribute('aria-label', 'Đã xong')
        if (times.has(key)) time.textContent = clock(times.get(key)!)
      } else {
        number.textContent = String(i + 1)
        if (i === index) {
          row.setAttribute('aria-current', 'step')
          time.textContent = retrying ? 'đang thử lại' : scheduled ? 'đã lên lịch' : 'đang chạy'
        } else row.className = 'upcoming'
      }
      row.append(number, i === index && !translation && !retrying && !scheduled ? text : name, time)
      return row
    }))
    tick()
  }

  function stop() {
    window.clearInterval(timer)
    timer = undefined
    offline.hidden = true
    visual.querySelector('.current')?.classList.remove('current')
    delete visual.dataset.stage
  }

  function start(keyword: string, languagePair?: typeof translation) {
    stop()
    times.clear()
    started = lastChange = Date.now()
    translation = languagePair
    images = false
    get('.writing-keyword').textContent = keyword
    if (translation) stage('translation', 'Đang dịch')
    else stage('waiting')
    timer = window.setInterval(tick, 1000)
  }

  return { start, stage, stop, offline }
}
