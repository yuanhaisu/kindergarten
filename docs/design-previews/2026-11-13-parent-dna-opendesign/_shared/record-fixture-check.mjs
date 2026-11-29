#!/usr/bin/env node
/**
 * A0 (#186) · parent record / light fixture check.
 *
 * The design-only contract this locks:
 *   - record task surfaces carry data-task-type="record" + data-record-state;
 *   - light / 观看 surfaces carry data-task-type="light" and never a record state;
 *   - 21 / 22 render record states only from the record fixture (?fixture=record).
 *
 * The task_type field is a prototype fixture, not a production payload field.
 * A4/A5 may replace the placeholder state values but must keep the marker gate.
 *
 *   node _shared/record-fixture-check.mjs
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderPages } from "./lib/chosen-render.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const chosen = path.join(root, "parent-chosen");
const pageFile = (slug) => path.join(chosen, slug, "index.html");

const SELECTORS = [
  '[data-task-type="record"]',
  '[data-task-type="light"]',
  "[data-record-state]",
  "#record-fixture",
];

const ok = [];
const fail = [];
function check(name, condition, detail = "") {
  if (condition) ok.push(name);
  else fail.push(`${name}${detail ? ` — ${detail}` : ""}`);
}
const eq = (name, actual, expected) =>
  check(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);

const requests = [
  { label: "21 default", file: pageFile("21-tasks"), selectors: SELECTORS },
  { label: "21 record", file: pageFile("21-tasks"), query: "fixture=record", selectors: SELECTORS },
  { label: "22 default", file: pageFile("22-tasks-detail"), selectors: SELECTORS },
  { label: "22 record", file: pageFile("22-tasks-detail"), query: "fixture=record", selectors: SELECTORS },
];

const rendered = await renderPages(requests);
const at = (index) => rendered.get(index);

const pages = requests.map((request, index) => {
  const page = at(index);
  check(`${request.label} rendered`, !!page && !page.error, page?.error);
  return page && !page.error ? page : null;
});

const [tasksDefault, tasksRecord, detailDefault, detailRecord] = pages;

if (tasksDefault) {
  eq("21 default record markers", tasksDefault.counts['[data-task-type="record"]'], 0);
  eq("21 default record states", tasksDefault.counts["[data-record-state]"], 0);
  eq("21 default record fixture", tasksDefault.counts["#record-fixture"], 0);
  check("21 default light markers", tasksDefault.counts['[data-task-type="light"]'] >= 1, String(tasksDefault.counts['[data-task-type="light"]']));
  check(
    "21 default renders light copy",
    tasksDefault.text.includes("观看型") && tasksDefault.text.includes("完成型"),
    tasksDefault.text
  );
  check("21 default has no record copy", !tasksDefault.text.includes("记录型任务"), tasksDefault.text);
}

if (tasksRecord) {
  eq("21 record markers", tasksRecord.counts['[data-task-type="record"]'], 1);
  eq("21 record states", tasksRecord.counts["[data-record-state]"], 1);
  eq("21 record fixture", tasksRecord.counts["#record-fixture"], 1);
  check(
    "21 record renders record copy",
    tasksRecord.text.includes("记录型任务") && tasksRecord.text.includes("待提交"),
    tasksRecord.text
  );
  check(
    "21 record hides light copy",
    !tasksRecord.text.includes("观看型") && !tasksRecord.text.includes("完成型"),
    tasksRecord.text
  );
}

if (detailDefault) {
  eq("22 default record markers", detailDefault.counts['[data-task-type="record"]'], 0);
  eq("22 default record states", detailDefault.counts["[data-record-state]"], 0);
  eq("22 default record fixture", detailDefault.counts["#record-fixture"], 0);
  check("22 default light markers", detailDefault.counts['[data-task-type="light"]'] >= 1, String(detailDefault.counts['[data-task-type="light"]']));
  check("22 default renders light copy", detailDefault.text.includes("完成型"), detailDefault.text);
  check("22 default has no record copy", !detailDefault.text.includes("记录型"), detailDefault.text);
}

if (detailRecord) {
  eq("22 record markers", detailRecord.counts['[data-task-type="record"]'], 1);
  eq("22 record states", detailRecord.counts["[data-record-state]"], 1);
  eq("22 record fixture", detailRecord.counts["#record-fixture"], 1);
  check(
    "22 record renders record copy",
    detailRecord.text.includes("记录型") && detailRecord.text.includes("待提交"),
    detailRecord.text
  );
  check(
    "22 record hides light copy",
    !detailRecord.text.includes("完成型") && !detailRecord.text.includes("今天完成了吗？"),
    detailRecord.text
  );
}

console.log(`record fixture check：${ok.length} 通过，${fail.length} 失败。`);
for (const item of fail) console.log(`FAIL ${item}`);
process.exitCode = fail.length ? 1 : 0;
