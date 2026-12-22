// Biểu tượng vẽ trong widget, cùng nét và màu chữ. Không tải thêm phông hay SVG từ website.
const line = (path: string, motion?: string) =>
  `<svg${motion ? ` data-button-icon="${motion}"` : ''} width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`

const check = line('M3 9.5 7 13l8-8', 'check')
const arrow = line('M2.5 9h13m-5-5 5 5-5 5', 'forward')
const chevron = line('m4.5 7 4.5 4.5L13.5 7')
const minimize = line('M3 13h12')
const alert = line('M9 2a7 7 0 1 1 0 14A7 7 0 0 1 9 2ZM9 5.5V10m0 2.5v.1')

export const icons = {
  launch: line('m2 15.5 1-4 9-9a1.5 1.5 0 0 1 2 0l1.5 1.5a1.5 1.5 0 0 1 0 2l-9 9-4.5.5Zm8.5-11.5L14 7.5M10 15.5h6', 'write'),
  page: line('M3 2.5h12v13H3zM6 6h6M6 9h6M6 12h3'),
  close: line('M4 4l10 10M4 14 14 4', 'close'),
  refresh: line('M15.5 8a6.5 6.5 0 0 0-11-3.6L2.5 6m0-3.5V6H6m-3.5 4a6.5 6.5 0 0 0 11 3.6l2-1.6m0 3.5V12H12', 'refresh'),
  search: line('M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2Zm4.5 10.5L16 16'),
  download: line('M9 2v9m-3.5-3.5L9 11l3.5-3.5M2.5 12v3.5h13V12', 'download'),
  image: line('M2 3h14v12H2zM2 12l4.5-4.5 5 5 2.5-2.5 2 2M12 6.5h.1'),
  coin: line('M9 2a7 7 0 1 1 0 14A7 7 0 0 1 9 2Zm2 4.6a3.2 3.2 0 1 0 0 4.8'),
  globe: line('M9 2a7 7 0 1 1 0 14A7 7 0 0 1 9 2Zm0 0c-4 3-4 11 0 14 4-3 4-11 0-14ZM2 9h14'),
  spinner: line('M16 9a7 7 0 1 1-5-6.7'),
  warning: line('M8 2.5a1.15 1.15 0 0 1 2 0l6.3 11a1.15 1.15 0 0 1-1 1.75H2.7a1.15 1.15 0 0 1-1-1.75ZM9 6.5v3m0 2.5v.1'),
  arrow, next: arrow, chevron, more: chevron, minimize, shrink: minimize,
  check, success: check, alert, error: alert,
}
