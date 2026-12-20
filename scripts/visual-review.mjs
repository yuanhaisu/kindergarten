// Only the in-memory compatibility view uses the original validator's slot.
// Never write this view to a manifest or change the recorded review source.
export function bindVisualReviews(target, errors) {
  function bind(row, state, label) {
    if (!row || typeof row !== 'object') return row;
    if (!Object.hasOwn(row, 'visualReview')) {
      if (row.mcpVision?.source === 'current-session') errors.push(label + ' 当前会话必须使用 visualReview');
      return row;
    }
    if (Object.hasOwn(row, 'mcpVision')) errors.push(label + ' 视觉来源冲突');
    const v = row.visualReview;
    if (v?.source !== 'current-session' || v.targetId !== target.targetId ||
        !v.buildSha256 || v.buildSha256 !== target.build?.sha256 || !state || v.state !== state ||
        typeof v.summary !== 'string' || !v.summary.trim() ||
        !Array.isArray(v.blocking) || v.blocking.length !== 0) {
      errors.push(label + ' visualReview 缺少可见依据、存在阻断或来源、目标、构建、状态不匹配');
    }
    return { ...row, mcpVision: v };
  }
  const shots = Array.isArray(target.screenshots) ? target.screenshots : [];
  const state = target.targetType === 'state' ? target.targetId?.split?.(':')[1]
    : (shots.find(s => s?.state === 'default') ?? shots[0])?.state;
  const primary = bind(target, state, 'target');
  if (!Array.isArray(target.reviews)) return primary;
  const reviews = target.reviews.map((row, i) => bind(row, row?.state, 'reviews[' + i + ']'));
  return { ...primary, reviews };
}

export function checkVisualFile(value, expected, errors) {
  if (expected?.source === 'current-session') {
    for (const key of ['source', 'targetId', 'buildSha256', 'summary']) {
      if (value[key] !== expected[key]) errors.push('visualReview 文件 ' + key + ' 不匹配');
    }
    if (!Array.isArray(value.blocking) || value.blocking.length) errors.push('visualReview 文件阻断项无效');
  } else if (value.source === 'current-session') {
    errors.push('visualReview 文件与旧记录来源冲突');
  }
}
