/* pages/auth/bind · 绑定孩子 — 预览交互
 * 无框架、无网络请求。预览态：?state=empty | invalid | error | bound | success
 */
(() => {
  'use strict';

  const form = document.getElementById('bind-form');
  const intro = document.getElementById('bind-intro');
  const codeInput = document.getElementById('bind-code');
  const codeError = document.getElementById('bind-code-error');
  const codeHint = document.getElementById('bind-code-hint');
  const alertBox = document.getElementById('bind-alert');
  const alertTitle = document.getElementById('bind-alert-title');
  const alertBody = document.getElementById('bind-alert-body');
  const retryButton = document.getElementById('bind-retry');
  const switchChildLink = document.getElementById('bind-switch-child');
  const successPanel = document.getElementById('bind-success');
  const enterButton = document.getElementById('success-enter');
  const main = document.querySelector('.mp-main');

  // 绑定端点当前仍用 invite_code 承载学号；学号为 1–32 位字母/数字/下划线/短横线，提交前 trim 首尾空格。
  const CODE_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

  // 重复绑定不是「学号无效」：用户需要看到可区分的原因和下一步。
  const ALERT_COPY = {
    invalid: {
      title: '学号无效',
      body: '请向班级老师确认孩子的学号，或重新输入。',
      retry: '重新输入',
      switchChild: false,
    },
    bound: {
      title: '你已经绑定过这个孩子',
      body: '这个孩子已经在你的账号下。可以在「我的」里切换孩子，或向老师索取另一个孩子的学号。',
      retry: '换个学号',
      switchChild: true,
    },
    // T07：学号不存在用通用口径，不暴露「系统里查不到」这类实现语言。
    notfound: {
      title: '没有找到这个学号',
      body: '学号无效，请向老师确认孩子的学号后重新输入。',
      retry: '重新输入',
      switchChild: false,
    },
    // T07：网络失败可重试；不把网络问题说成学号错误。
    network: {
      title: '网络不稳定',
      body: '网络不稳定，请重试。',
      retry: '重试',
      switchChild: false,
    },
  };

  /* ---------- 错误态 ---------- */

  function setInvalid(input, errorEl, hintEl) {
    input.classList.add('is-invalid');
    input.setAttribute('aria-invalid', 'true');
    errorEl.hidden = false;
    if (hintEl) hintEl.hidden = true;
  }

  function clearInvalid(input, errorEl, hintEl) {
    input.classList.remove('is-invalid');
    input.removeAttribute('aria-invalid');
    errorEl.hidden = true;
    if (hintEl) hintEl.hidden = false;
  }

  function showAlert(mode = 'invalid') {
    const copy = ALERT_COPY[mode] || ALERT_COPY.invalid;
    alertTitle.textContent = copy.title;
    alertBody.textContent = copy.body;
    retryButton.textContent = copy.retry;
    switchChildLink.hidden = !copy.switchChild;
    alertBox.hidden = false;
  }

  function hideAlert() {
    alertBox.hidden = true;
  }

  function resetAlertCopy() {
    const copy = ALERT_COPY.invalid;
    alertTitle.textContent = copy.title;
    alertBody.textContent = copy.body;
    retryButton.textContent = copy.retry;
    switchChildLink.hidden = true;
  }

  function showSuccess() {
    form.hidden = true;
    intro.hidden = true;
    successPanel.hidden = false;
    if (main) main.scrollTop = 0;
  }

  /* ---------- 表单 ---------- */

  codeInput.addEventListener('input', () => {
    clearInvalid(codeInput, codeError, codeHint);
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const code = codeInput.value.trim();
    // 回写 trim 后的值：粘贴带空格时用户能看到实际提交的内容。
    if (codeInput.value !== code) codeInput.value = code;

    if (!CODE_PATTERN.test(code)) {
      setInvalid(codeInput, codeError, codeHint);
      codeInput.focus({ preventScroll: true });
      return;
    }

    clearInvalid(codeInput, codeError, codeHint);
    hideAlert();
    resetAlertCopy();
    showSuccess();
  });

  retryButton.addEventListener('click', () => {
    hideAlert();
    resetAlertCopy();
    clearInvalid(codeInput, codeError, codeHint);
    codeInput.value = '';
    codeInput.focus({ preventScroll: true });
  });

  enterButton.addEventListener('click', () => {
    window.location.href = '../01-home/index.html';
  });

  /* ---------- 预览态 ---------- */

  const state = new URLSearchParams(window.location.search).get('state');

  if (state === 'empty') {
    codeInput.value = '';
  }

  if (state === 'invalid') {
    codeInput.value = '2025/01';
    setInvalid(codeInput, codeError, codeHint);
  }

  if (state === 'error') {
    showAlert('invalid');
  }

  if (state === 'bound') {
    showAlert('bound');
  }

  if (state === 'notfound') {
    showAlert('notfound');
  }

  if (state === 'network') {
    showAlert('network');
  }

  if (state === 'success') {
    showSuccess();
  }
})();
