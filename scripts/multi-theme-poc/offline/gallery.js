const page = document.querySelector('#page')
const state = document.querySelector('#state')
const views = [...document.querySelector('template').content.querySelectorAll('section')]
const main = document.querySelector('main')
function renderCases() {
  for (const option of state.options) {
    option.disabled = !views.some(v=>v.dataset.page===page.value && v.dataset.state===option.value)
  }
  if (state.selectedOptions[0]?.disabled || !state.value) state.selectedIndex=0
  main.replaceChildren()
  for (const view of views) {
    if (view.dataset.page !== page.value || view.dataset.state !== state.value) continue
    const section = view.cloneNode(true)
    const frame = document.createElement('iframe')
    // A cloned template still belongs to the inert template document. Resolve
    // its relative URL against the gallery before setting the fragment.
    const link = section.querySelector('a')
    const url = new URL(link.getAttribute('href'),document.baseURI)
    if (document.getElementById('blind').checked) url.hash='mask'
    link.href = url.href
    frame.title = link.textContent
    frame.src = url.href
    section.append(frame)
    main.append(section)
  }
}
document.querySelector('form').addEventListener('change',renderCases)
renderCases()
