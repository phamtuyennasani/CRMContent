// Nhấp nhanh và phím Enter có thể kết thúc trước khi trình duyệt vẽ trạng thái :active.
// Chỉ thu nút sau khi click đã được xác nhận để không làm hụt cú bấm ở sát mép.
export function installButtonMotion(root: Document | ShadowRoot) {
  function press(event: Event) {
    if (!(event.target instanceof Element)) return
    const button = event.target.closest('button, a, summary, [role="button"], label, input:is([type="button"], [type="submit"], [type="reset"])')
    if (!button || button.hasAttribute('data-button-pressed')) return
    // CSS quyết định nút nào đang hoạt động và có được phép chuyển động.
    if (!getComputedStyle(button).getPropertyValue('--button-press')) return
    button.setAttribute('data-button-pressed', '')
    window.setTimeout(() => button.removeAttribute('data-button-pressed'), 90)
  }
  root.addEventListener('click', press, true)
  return () => root.removeEventListener('click', press, true)
}
