/* v1 · 家长 30 任务消息：任务发布 / 老师回应两张卡片。
 *
 * 两张卡片都深链 22 的记录态：发布 → pending，回应 → responded。
 * 行结构与 30 现有消息行完全一致（msg-row / avatar / msg-head / msg-body / msg-summary），
 * category 仍是 teacher，不新增「任务」筛选。本文件在 app.js 之前执行，app.js 收集
 * .msg-row 时会包含注入的行，因此筛选、全部已读、未读计数都不需要另写一套。
 */
(function () {
  "use strict";

  var params = new URLSearchParams(window.location.search);
  var child = params.get("child") === "duoduo" ? "duoduo" : "lele";
  var Demo = window.DemoFixtures;
  if (!Demo) {
    console.error("[30-messages] 缺少 demo-fixtures.js，任务消息无法渲染");
    return;
  }

  // 多孩家长要先知道当前收件箱属于哪个孩子；31 才是唯一的孩子切换器。
  var childChip = document.getElementById("messages-child");
  if (childChip) {
    childChip.textContent = Demo.child(child).label;
  }

  // T03：任务标题、截止与 21/22 共用 demo-fixtures；taskId 决定 22 打开哪件事。
  var responseTask = Demo.task(child === "duoduo" ? "reading" : "leaf-collage");
  var publishTask = Demo.task(child === "duoduo" ? "shoes" : "collect-leaves");
  var responseMessage =
    child === "duoduo" ? Demo.MESSAGES.taskResponseDuoduo : Demo.MESSAGES.taskResponseLele;
  var publishMessage =
    child === "duoduo" ? Demo.MESSAGES.taskPublishDuoduo : Demo.MESSAGES.taskPublishLele;
  if (!responseTask || !publishTask) return;

  var DETAIL = "../22-tasks-detail/index.html?fixture=record&";
  var CHILD_QUERY = child === "duoduo" ? "&child=duoduo" : "";
  var avatarClass = child === "duoduo" ? "avatar--sage" : "avatar--terracotta";

  function detailHref(message, task) {
    return DETAIL + "task=" + task.id + "&state=" + message.state + CHILD_QUERY;
  }

  var MESSAGES = [
    {
      kind: "task-response",
      messageId: responseMessage.id,
      teacher: responseTask.teacher,
      avatar: responseTask.teacher.charAt(0),
      avatarClass: avatarClass,
      summary: responseTask.messageSummary,
      time: "09:10",
      fullTime: "今天 09:10",
      badge: "老师回应",
      badgeClass: "msg-badge--response",
      state: responseMessage.state,
      taskId: responseTask.id,
      href: detailHref(responseMessage, responseTask),
      unread: true
    },
    {
      kind: "task-publish",
      messageId: publishMessage.id,
      teacher: publishTask.teacher,
      avatar: publishTask.teacher.charAt(0),
      avatarClass: avatarClass,
      summary: publishTask.messageSummary,
      time: "08:15",
      fullTime: "今天 08:15",
      badge: "任务",
      badgeClass: "msg-badge--pending",
      state: publishMessage.state,
      taskId: publishTask.id,
      href: detailHref(publishMessage, publishTask),
      unread: true
    }
  ];

  var inbox = document.querySelector(".inbox");
  var rows = MESSAGES;
  if (!inbox) return;

  // 任务消息排在今天最新的李老师消息之后、昨天消息之前。
  var anchor = document.querySelector('[data-od-id="message-row-lilaoshi-sleep"]');
  var cursor = anchor && anchor.parentNode === inbox ? anchor : null;

  rows.forEach(function (message) {
    var badge = message.badge
      ? '<span class="msg-badge ' + message.badgeClass + '">' + message.badge + "</span>"
      : "";
    var unread = message.unread
      ? '<span class="unread-dot" aria-hidden="true"></span><span class="sr-only unread-label">未读</span>'
      : "";

    var row = document.createElement("button");
    row.type = "button";
    row.className = "msg-row has-separator";
    row.setAttribute("data-message-id", message.messageId);
    row.setAttribute("data-message-kind", message.kind);
    row.setAttribute("data-category", "teacher");
    row.setAttribute("data-unread", String(message.unread));
    row.setAttribute("data-full-time", message.fullTime);
    row.setAttribute("data-task-state", message.state);
    row.setAttribute("data-task-id", message.taskId);
    row.setAttribute("data-child-context", child);
    row.setAttribute("data-href", message.href);
    row.setAttribute("data-od-id", "message-row-" + message.kind);
    row.innerHTML =
      '<span class="avatar ' + message.avatarClass + '" aria-hidden="true">' + message.avatar + "</span>" +
      '<span class="msg-body">' +
      '<span class="msg-head">' +
      '<span class="msg-sender">' + message.teacher + "</span>" +
      badge +
      unread +
      '<span class="msg-time">' + message.time + "</span>" +
      "</span>" +
      '<span class="msg-summary">' + message.summary + "</span>" +
      "</span>";

    if (cursor) {
      cursor.parentNode.insertBefore(row, cursor.nextSibling);
    } else {
      inbox.appendChild(row);
    }
    cursor = row;
  });
})();
