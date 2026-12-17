// 补充故障与过渡状态的设计预览。普通入口仍走各页原有交互。
(() => {
  const state = new URLSearchParams(location.search).get('state')
  if (!state) return
  const $ = selector => document.querySelector(selector)
  const od = id => $('[data-od-id="' + id + '"]')
  const main = $('main')

  function note(title, text, action) {
    const card = document.createElement('section')
    card.setAttribute('role', 'status')
    card.style.cssText = 'padding:20px;margin:12px 0;background:var(--surface-soft);color:var(--fg);border-radius:var(--radius-card);font:15px/1.65 var(--font-sans);text-align:left'
    const heading = document.createElement('h2')
    heading.style.cssText = 'font:400 21px/1.45 var(--font-display);margin:0'
    heading.textContent = title
    card.append(heading)
    if (text) {
      const body = document.createElement('p')
      body.style.cssText = 'margin:8px 0 0;color:var(--fg-soft)'
      body.textContent = text
      card.append(body)
    }
    if (action) {
      const button = document.createElement('a')
      button.href = 'index.html'
      button.textContent = action
      button.style.cssText = 'display:inline-flex;align-items:center;min-height:44px;margin-top:16px;padding:0 24px;border-radius:var(--radius-pill);color:var(--surface);background:var(--fg);text-decoration:none'
      card.append(button)
    }
    return card
  }
  function panel(...args) {
    main.replaceChildren(note(...args))
  }
  function before(node, ...args) {
    node.before(note(...args))
  }
  function viewer(title, text, retry, photo) {
    const dialog = document.createElement('dialog')
    dialog.style.cssText = 'border:0;padding:20px;margin:auto;width:90%;background:var(--fg);border-radius:var(--radius-lg)'
    const card = note(title, text, retry || '关闭')
    if (photo) {
      const image = photo.cloneNode(true)
      image.style.cssText = 'display:block;width:100%;aspect-ratio:1;margin:16px 0'
      card.prepend(image)
    }
    dialog.append(card)
    document.body.append(dialog)
    dialog.showModal()
  }

  const page = location.pathname.split('/').at(-2).slice(0, 2)
  const render = {
    '10'() {
      if (state === 'attachment-error') viewer('就医凭证', '图片暂时无法加载', '重新加载')
    },
    '12'() {
      if (state === 'invalid-id') {
        panel('这条记录加载失败', '网络异常，或老师已删除这条记录')
        od('growth-detail-actionbar').remove()
      }
      if (state === 'media-error') {
        od('growth-detail-hero').remove()
        od('growth-detail-gallery').remove()
      }
    },
    '13'() {
      if (state === 'empty') panel('还没有照片', '老师发布照片或视频后会显示在这里', '重新加载')
      if (state === 'child-invalid') panel('无法确认当前孩子', '无权查看该孩子的媒体', '选择孩子')
      if (state === 'month') viewer('11 月 · 第 1 项', '左右切换查看', '', $('.album-tile'))
      if (state === 'filter') $('[data-filter=photo]').click()
      if (state === 'transfer-history') {
        const history = $('[data-month=september]')
        main.querySelectorAll('.album-month').forEach(group => { if (group !== history) group.remove() })
        od('album-title').textContent = '成长相册 · 历史照片'
        od('album-summary').textContent = history.querySelectorAll('.album-tile').length + ' 项'
        od('album-note').textContent = '转班前的成长记录仍可查看'
      }
    },
    '15'() {
      if (state === 'expired-readonly') {
        od('page-title').parentElement.after(note('到期只读', '仍可查看历史相册，续费后恢复完整功能'))
      }
    },
    '16'() {
      if (state === 'media-error' || state === 'signature-refresh') {
        od('photo-01').click()
        const frame = $('#photo-viewer-frame')
        const busy = state === 'signature-refresh'
        frame.removeAttribute('role')
        frame.style.display = 'grid'
        frame.style.placeItems = 'center'
        frame.replaceChildren(note(busy ? '正在刷新图片…' : '图片暂时无法加载', '', busy ? '' : '刷新图片'))
      }
    },
    '17'() {
      if (state === 'unknown') {
        od('status-card').replaceChildren(note('状态暂不可用', '今日状态暂不可用，请稍后重试'))
        od('designate-card').replaceChildren(note('今日接走人', '确认今日状态后可更换接走人'))
        od('pickup-code-card').remove()
      }
    },
    '20'() {
      if (state === 'validation') {
        $('#name-error').hidden = false
        $('#phone-error').hidden = false
        $('#name-input').setAttribute('aria-invalid', 'true')
        $('#phone-input').setAttribute('aria-invalid', 'true')
      }
      if (state === 'submitting' || state === 'error') {
        const submit = od('btn-submit-review')
        $('#name-input').value = '测试接送人'
        $('#phone-input').value = '138****0000'
        if (state === 'submitting') {
          submit.textContent = '提交中…'
          submit.disabled = true
          submit.setAttribute('aria-busy', 'true')
        } else {
          before(submit, '提交失败', '请检查网络，已保留填写内容。')
          submit.textContent = '重试'
        }
        submit.scrollIntoView({ block: 'end' })
      }
    },
    '25'() {
      if (state === 'empty') panel('暂无班级信息', '老师更新后会显示在这里。')
      if (state === 'error') panel('班级信息加载失败', '请稍后再试。', '重试')
      if (state === 'field-unavailable') od('class-info-card').replaceChildren(note('班级信息', '部分资料暂未填写'))
      if (state === 'call-unavailable') {
        od('call-li').disabled = true
        od('teacher-li').after(note('暂时无法拨打', '请联系园所确认老师的联系方式。'))
        od('teacher-li').scrollIntoView({ block: 'center' })
      }
    },
    '27'() {
      if (state === 'health-edit') $('#edit-health-note').click()
      if (state === 'contact-loading') {
        od('emergency-card').replaceChildren(note('正在加载紧急联系人…'))
        od('emergency-card').scrollIntoView({ block: 'center' })
      }
      if (state === 'error') panel('孩子信息加载失败', '请检查网络后再试。', '重试')
    },
    '29'() {
      if (state === 'error') panel('设置加载失败', '请检查网络后再试。', '重试')
      if (state === 'loading') {
        panel('正在加载设置…')
        const rows = document.createElement('div')
        rows.style.cssText = 'display:grid;gap:20px;padding:24px;background:var(--surface);border-radius:var(--radius-card)'
        for (let i = 0; i < 7; i++) {
          const line = document.createElement('div')
          line.style.cssText = 'height:20px;border-radius:var(--radius-pill);background:var(--skeleton)'
          rows.append(line)
        }
        main.append(rows)
      }
      if (state === 'check-update') {
        $('#check-update-row').scrollIntoView({ block: 'center' })
        $('#check-update-row').click()
      }
      if (state === 'account-delete-unavailable' || state === 'quiet-hours-unavailable') {
        const quiet = state === 'quiet-hours-unavailable'
        const row = od(quiet ? 'quiet-hours-row' : 'delete-account-row')
        row.after(quiet ? note('暂不支持按时段免打扰', '可单独关闭不需要的通知。') : note('暂不支持在线注销', '当前将保留账号，请联系园所管理员。'))
        row.scrollIntoView({ block: 'center' })
      }
    },
    '01'() {
      if (state === '40300') panel('首页数据加载失败', '网络开小差了，请稍后重试。', '重试')
    },
    '02'() {
      if (state === 'error') {
        $('#consent-checkbox').click()
        before($('#wechat-login'), '登录失败', '未能连接微信服务，请稍后再试。')
        $('#wechat-login-label').textContent = '重新登录'
      }
      if (state === 'consent-row') $('#consent-checkbox').click()
    },
    '04'() {
      if (state === 'submitting' || state === 'error') {
        document.querySelectorAll('input[type=checkbox]').forEach(input => { if (!input.checked) input.click() })
        const submit = $('#consent-submit')
        if (state === 'error') {
          before(submit, '提交失败', '请检查网络后重试。')
        } else {
          submit.textContent = '提交中…'
          submit.disabled = true
          submit.setAttribute('aria-busy', 'true')
        }
      }
    },
    '07'() {
      if (state === 'attachment-loading' || state === 'attachment-error') {
        const card = od('attachment-card')
        const loading = state === 'attachment-loading'
        card.replaceChildren(note(loading ? '附件正在加载…' : '附件加载失败', loading ? '正在获取附件，请稍候。' : '请检查网络后重试。', loading ? '' : '重新加载'))
        card.scrollIntoView({ block: 'center' })
      }
    }
  }
  if (render[page]) window.addEventListener('load', () => requestAnimationFrame(render[page]))
})()

