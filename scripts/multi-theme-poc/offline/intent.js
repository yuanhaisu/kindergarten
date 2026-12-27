// This file runs only in the generated static gallery. Keep the operation boundary explicit.
const statusLine = document.querySelector('output')
const viewer = document.querySelector('dialog')
const imageBox = viewer.querySelector('div')
let dismissal
viewer.querySelector('button').onclick = () => viewer.close()
viewer.addEventListener('close', () => { if (!viewer.open) imageBox.replaceChildren() })
document.addEventListener('click', e => {
  const el = e.target.closest('button[data-intent]')
  if (!el || el.disabled || el.closest('[hidden]')) return
  const id = el.dataset.intent
  statusLine.dataset.last = id
  clearTimeout(dismissal)
  statusLine.hidden = true
  if (id.startsWith('filter-')) {
    const filter = id.split('-')[1]
    document.querySelectorAll('[data-intent^="filter-"]').forEach(button => {
      button.setAttribute('aria-pressed', String(el === button))
    })
    const rows = [...document.querySelectorAll('[data-month]')]
    rows.forEach(record => {
      record.hidden = (filter === '1' && record.dataset.month !== 'true') ||
        (filter === '2' && !record.querySelector('.pictures')) ||
        (filter === '3' && record.dataset.personal !== 'true')
    })
    document.querySelector('.end').textContent = rows.every(row => row.hidden)
      ? '这个筛选下还没有记录，换个筛选试试' : '已经到底了'
    return
  }
  if (id.startsWith('photo-')) {
    const photo = el.firstElementChild.cloneNode(true)
    photo.alt = el.getAttribute('aria-label').replace(/^查看/,'')
    imageBox.replaceChildren(photo)
    viewer.showModal()
    return
  }
  // Do not simulate a successful mutation, permission decision or page transition.
  statusLine.textContent = '离线预览 · '+el.textContent.trim().slice(0,16)
  statusLine.hidden = false
  dismissal = setTimeout(() => {statusLine.hidden = true}, 1600)
})
