/* 本班名单 — 02 工作台与 10 未提交名单共用同一行契约。
   学号是 v1 唯一的绑定凭据；家长摘要只写「已绑定 N 位家长 · 主家长」，
   没有主家长时退到最早绑定的人（由数据里的 parentSource 标记）。 */
(function () {
  "use strict";

  const ESCAPES = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ESCAPES[char]);
  }

  function parentCopy(student) {
    if (!student.bound) return "还没有家长绑定";
    const count = `已绑定 ${student.bound} 位家长`;
    return student.parent ? `${count} · ${student.parent}` : count;
  }

  function rowHtml(student) {
    const bound = Number(student.bound) > 0;
    const source = student.parentSource || (bound ? "primary" : "none");
    return `<li class="roster-row" data-student-id="${escapeHtml(student.id)}" data-student-no="${escapeHtml(student.no)}" data-bound="${bound ? student.bound : 0}" data-parent-source="${escapeHtml(source)}">
      <span class="roster-avatar" aria-hidden="true">${escapeHtml(String(student.name).slice(0, 1))}</span>
      <span class="roster-copy">
        <span class="roster-line">
          <span class="roster-name">${escapeHtml(student.name)}</span>
          <span class="roster-no tabular">${escapeHtml(student.no)}</span>
        </span>
        <span class="roster-parent${bound ? "" : " roster-parent--unbound"}">${escapeHtml(parentCopy(student))}</span>
      </span>
      <span class="pill-sm roster-tag roster-tag--${bound ? "bound" : "unbound"}">${bound ? "已绑定" : "未绑定"}</span>
      <button class="roster-copy-btn" type="button" data-copy="${escapeHtml(student.no)}" aria-label="复制${escapeHtml(student.name)}的学号 ${escapeHtml(student.no)}"><span class="roster-copy-pill">复制</span></button>
    </li>`;
  }

  /** Render the shared roster rows into an existing list element. */
  function render(root, students) {
    if (!root) return;
    root.innerHTML = (students || []).map(rowHtml).join("");
  }

  /** Delegated copy handling; the caller decides how to surface the toast. */
  function bind(root, onCopy) {
    if (!root) return;
    root.addEventListener("click", (event) => {
      const button = event.target.closest("[data-copy]");
      if (!button || !root.contains(button)) return;
      const no = button.dataset.copy;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(no).catch(() => {});
      }
      if (typeof onCopy === "function") onCopy(no, button);
    });
  }

  window.TeacherRoster = { render, bind };
})();
