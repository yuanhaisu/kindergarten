// Severity gate for the impeccable detector.
//
// Advisory findings never block. Warnings are only blocking when they match the
// clipping / overflow categories that spec #133 lists as blocking defects;
// other warnings stay evidence. A detector exit code of 2 means "primary
// findings exist", not "the page fails" — only this classification decides.
const BLOCKING_RULE = /overflow|clip|truncat/i;

export function classifyImpeccableRun({ exit = 0, findings = [] }) {
  const advisory = [];
  const warnings = [];
  const blocking = [];

  for (const finding of findings) {
    const severity = String(finding.severity || '').toLowerCase();
    const category = String(finding.category || '').toLowerCase();
    const antipattern = String(finding.antipattern || '');
    if (severity === 'advisory' || category === 'advisory') {
      advisory.push(finding);
    } else if (severity === 'error' || BLOCKING_RULE.test(antipattern)) {
      blocking.push(finding);
    } else {
      warnings.push(finding);
    }
  }

  return {
    exit,
    ok: blocking.length === 0,
    advisory,
    warnings,
    blocking,
    exit_2_without_blocking: exit === 2 && blocking.length === 0,
    exit_0_with_findings: exit === 0 && findings.length > 0,
  };
}
