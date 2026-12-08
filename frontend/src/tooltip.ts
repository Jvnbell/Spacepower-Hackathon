let el: HTMLDivElement | null = null
const node = () => {
  if (!el) {
    el = document.createElement('div')
    el.className = 'tip'
    document.body.appendChild(el)
  }
  return el
}

export function showTip(text: string, x: number, y: number) {
  const n = node()
  if (n.textContent !== text) n.textContent = text
  n.style.display = 'block'
  const w = n.offsetWidth, h = n.offsetHeight
  n.style.left = `${Math.max(8, Math.min(x + 14, window.innerWidth - w - 8))}px`
  n.style.top = `${Math.max(8, y + 18 + h > window.innerHeight ? y - h - 10 : y + 18)}px`
}

export function hideTip() {
  if (el) el.style.display = 'none'
}

export function installTooltips() {
  let cur: Element | null = null
  document.addEventListener('mousemove', (e) => {
    const t = (e.target as Element | null)?.closest?.('[data-tip]:not([data-tip=""])')
    if (t) {
      cur = t
      showTip(t.getAttribute('data-tip') ?? '', e.clientX, e.clientY)
    } else if (cur) {
      cur = null
      hideTip()
    }
  }, { passive: true })
  document.addEventListener('scroll', () => { cur = null; hideTip() }, true)
}
