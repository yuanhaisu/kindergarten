function checkLegacy(value, errors) {
  if (!value || typeof value !== 'object') return;
  if (Object.hasOwn(value, 'source')) errors.push('历史视觉记录含未知来源');
  if (Object.hasOwn(value, 'blocking') && (!Array.isArray(value.blocking) || value.blocking.length)) {
    errors.push('历史视觉记录包含阻断或格式无效');
  }
  if (Object.hasOwn(value, 'result')) {
    const raw = value.result;
    if (raw?.verdict !== 'pass' || raw.parse_ok !== true || !Array.isArray(raw.blocking) || raw.blocking.length) {
      errors.push('历史视觉原始结果未通过、解析失败或存在阻断');
    }
  }
}

// Only the in-memory compatibility view uses the original validator's slot.
// Never write this view to a manifest or change the recorded review source.
export function bindVisualReviews(target, errors) {
  function bind(row, state, label) {
    if (!row || typeof row !== 'object') return row;
    if (!Object.hasOwn(row, 'visualReview')) {
      checkLegacy(row.mcpVision, errors);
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
  } else {
    checkLegacy(value, errors);
  }
}
