/* A0 (#186): design-only record / light task fixtures.
 *
 * `task_type` here is a prototype fixture, not a production payload field.
 * The real record-task discriminator is confirmed later by the product
 * decision document and the backend field review (spec #185).
 *
 * Record surfaces carry data-task-type="record" plus a data-record-state
 * placeholder. Light surfaces carry data-task-type="light" and never a
 * record state. A4/A5 replace the placeholder record states; they must keep
 * the marker gate so light / 观看 fixtures never render record states.
 */
(function () {
  "use strict";

  const RECORD = "record";
  const LIGHT = "light";

  const FIXTURES = {
    record: { id: "fixture-record", task_type: RECORD, title: "记录型任务夹具" },
    light: { id: "fixture-light", task_type: LIGHT, title: "轻任务夹具" }
  };

  function typeOf(task) {
    return task && task.task_type === RECORD ? RECORD : LIGHT;
  }

  function isRecordTask(task) {
    return typeOf(task) === RECORD;
  }

  /** Mark a rendered task surface. `state` is optional; A4/A5 pass real states. */
  function markTask(el, task, state) {
    if (!el) return null;
    const type = typeOf(task);
    el.setAttribute("data-task-type", type);
    if (type === RECORD && state) el.setAttribute("data-record-state", state);
    else if (type !== RECORD) el.removeAttribute("data-record-state");
    return type;
  }

  /** Record states are reachable only from a record fixture. */
  function recordState(task, state) {
    return isRecordTask(task) ? state : null;
  }

  window.TaskFixtures = {
    RECORD,
    LIGHT,
    FIXTURES,
    typeOf,
    isRecordTask,
    markTask,
    recordState
  };
})();
