export const PARENT_PAGE_STATES = {
  '01-home': ['default', 'student-disambiguation', 'consent-padding', '40300'],
  '02-login': ['default', 'error', 'consent-row'],
  '03-bind': ['default', 'bound', 'success', 'error'],
  '04-consent': ['default', 'submitting', 'error', 'decline'],
  '05-policy': ['default', 'loading', 'error', 'retry', 'unavailable'],
  '06-notice-index': ['default', 'empty', 'pending', 'confirmed'],
  '07-notice-detail': ['default', 'attachment-loading', 'attachment-error'],
  '07a-notice-confirm': ['default', 'submitting', 'error', 'confirmed', 'revoked'],
  '08-leave-index': ['default', 'empty'],
  '09-leave-create': ['default', 'error'],
  '10-leave-detail': ['default', 'cancelled', 'attachment-error'],
  '11-growth': ['default', 'empty', 'photo'],
  '12-growth-detail': ['default', 'invalid-id', 'media-error'],
  '13-growth-album': ['default', 'filter', 'month', 'empty', 'child-invalid', 'transfer-history'],
  '15-album-index': ['default', 'empty', 'expired-readonly'],
  '16-album-detail': ['default', 'media-error', 'signature-refresh'],
  '17-pickup': ['default', 'away', 'done', 'unknown'],
  '18-pickup-qrcode': ['default', 'unspecified', 'loading', 'expired', 'offline'],
  '19-pickup-authorized': ['default', 'empty', 'detail'],
  '20-pickup-authorized-create': ['default', 'validation', 'error', 'submitting'],
  '21-tasks': ['default', 'empty', 'unbound', 'duoduo'],
  '22-tasks-detail': ['default', 'pending', 'ready', 'waiting', 'responded', 'edit', 'ended-missing', 'ended-unanswered', 'unbound', 'missing', 'duoduo', 'withdrawn'],
  '25-class': ['default', 'empty', 'error', 'field-unavailable', 'call-unavailable'],
  '26-calendar': ['default', 'empty-month', 'event'],
  '27-student': ['default', 'health-edit', 'contact-loading', 'error'],
  '29-settings': ['default', 'loading', 'error', 'quiet-hours-unavailable', 'account-delete-unavailable', 'check-update'],
  '30-messages': ['default', 'empty', 'detail', 'child-switch', 'unknown-context', 'consent-required'],
  '31-profile': ['default', 'switch-child'],
  '32-unavailable': ['default', 'return-home'],
};

export const TEACHER_V1_FACE_STATES = {
  '01-growth-create': ['default', 'photo-text', 'publishing', 'success', 'error', 'expired-readonly'],
  '02-home-feed': ['default', 'loading', 'error', 'empty', 'todos-sheet', 'invite-sheet'],
  '08-notice-index': ['default', 'empty', 'remind-failed', 'remind-duplicate', 'share'],
  '08a-notice-detail': ['default', 'error'],
  '08b-notice-receipts': ['default', 'empty', 'remind-failed', 'remind-duplicate', 'share'],
  '09-tasks-index': ['default', 'empty', 'filter', 'error'],
  '10-tasks-detail': ['default', 'pending', 'responded', 'withdrawn', 'history', 'empty', 'error'],
  '10a-tasks-create': ['default', 'validation', 'error', 'allow-late-on', 'allow-late-off'],
};

export function requiredScreenshotStates(target) {
  if (target?.targetType === 'page' && target.surface === 'parent') return PARENT_PAGE_STATES[target.targetId] || ['default'];
  if (target?.targetType === 'design-surface' && target.surface === 'teacher' && target.tier === 'v1') return TEACHER_V1_FACE_STATES[target.targetId] || ['default'];
  return null;
}
