#!/usr/bin/env node
// Fail closed for old runbooks and scheduled jobs. Do not read credentials or screenshots.
console.error('外部视觉评审已停用。请用当前会话模型逐图核对并记录 visualReview。');
process.exitCode = 2;
