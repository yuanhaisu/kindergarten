// G9（#299/#318）：归档原型截图不属于 10 的 v1 页集。
// manifest 与画廊计数共用同一份过滤规则，避免门禁漏算 ended/withdrawn。
export const NON_V1_TASK_DETAIL_SHOTS = [
  /^preview-select/,
  /^preview-batch-/,
  /^preview-voice-text/,
  /^preview-missing/,
  /^preview-invite-roster/,
  /^preview-remind-/,
  /^preview-end-confirm/,
  /^preview-ended\.png$/,
  /^preview-withdraw/
];

export function isV1TaskDetailShot(name) {
  return !NON_V1_TASK_DETAIL_SHOTS.some((pattern) => pattern.test(name));
}
