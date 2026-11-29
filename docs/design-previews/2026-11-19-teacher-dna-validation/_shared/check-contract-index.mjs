import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../..");
const INDEX_PATH = path.join(HERE, "contract-index.md");
const MOCK_PATH = path.join(HERE, "mock-data.json");
const API_DIR = path.join(ROOT, "backend/api");

const EXPECTED_SLUGS = [
  "growth-index",
  "growth-detail",
  "notice-index",
  "tasks-index",
  "tasks-detail",
  "calendar-index",
  "calendar-create",
  "calendar-detail",
  "leave-index",
  "pickup-records",
  "auth-login",
  "auth-consent",
  "class-index",
  "album-index",
  "messages-index",
  "more-index",
  "profile-index",
  "doctor-calendar"
];

const EXPECTED_NAMES = [
  "乐乐", "朵朵", "果果", "糖糖", "淘淘", "安安", "小宇",
  "辰辰", "悦悦", "米粒", "小满", "多多", "悠悠", "暖暖",
  "小北", "皮皮", "笑笑", "一诺", "子墨", "依米", "可乐",
  "小禾", "阿宝", "圆圆", "可心", "小鹿", "凡凡", "小雅"
];

let assertions = 0;
const failures = [];

function assert(condition, message) {
  assertions += 1;
  if (!condition) failures.push(message);
}

function assertEqual(actual, expected, label) {
  assert(
    Object.is(actual, expected),
    `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
  );
}

function assertDeepEqual(actual, expected, label) {
  assertEqual(JSON.stringify(actual), JSON.stringify(expected), label);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function walkMarkdown(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkMarkdown(full));
    else if (entry.isFile() && entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

const indexText = fs.readFileSync(INDEX_PATH, "utf8");
const mock = readJson(MOCK_PATH);
const docsText = walkMarkdown(API_DIR)
  .map((file) => fs.readFileSync(file, "utf8"))
  .join("\n")
  .replace(/`/g, "")
  .replace(/\{([a-zA-Z0-9_]+)\}/g, ":$1");

/* ---------- contract index structure ---------- */

const chunks = indexText.split(/^## /m).slice(1);
const pages = chunks
  .map((chunk) => {
    const heading = chunk.match(/^(\d{2}) ([a-z0-9-]+)\s*$/m);
    return heading ? { number: heading[1], slug: heading[2], body: chunk } : null;
  })
  .filter(Boolean);

assertEqual(pages.length, 18, "page sections");
assertDeepEqual(pages.map((page) => page.slug), EXPECTED_SLUGS, "page slugs and order");
assertDeepEqual(
  pages.map((page) => page.number),
  EXPECTED_SLUGS.map((_, i) => String(i + 6).padStart(2, "0")),
  "page numbers 06-23"
);

const endpointPaths = new Set();
const pageEndpointCounts = [];

for (const page of pages) {
  const body = page.body;
  assert(/^- Route: `[^`]+`/m.test(body), `${page.slug}: missing Route line`);
  assert(/^- Prototype: `teacher\/\d{2}-[a-z0-9-]+\/`/m.test(body), `${page.slug}: missing Prototype line`);
  assert(/^- Field: .+/m.test(body), `${page.slug}: missing Field line`);
  assert(/^- Gap: .+/m.test(body), `${page.slug}: missing Gap line`);

  const endpointLines = body.split("\n").filter((line) => line.startsWith("- Endpoint:"));
  assert(endpointLines.length > 0, `${page.slug}: missing Endpoint line`);

  let count = 0;
  for (const line of endpointLines) {
    const tokens = [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1].trim());
    for (const token of tokens) {
      const [method, endpointPath] = token.split(/\s+/);
      if (!["GET", "POST", "PUT", "DELETE", "PATCH"].includes(method) || !endpointPath?.startsWith("/")) {
        failures.push(`${page.slug}: malformed endpoint token "${token}"`);
        assertions += 1;
        continue;
      }
      endpointPaths.add(endpointPath);
      count += 1;
      assert(
        docsText.includes(endpointPath),
        `${page.slug}: endpoint ${method} ${endpointPath} not found in backend/api/**/*.md`
      );
    }
  }
  pageEndpointCounts.push({ slug: page.slug, endpoints: count });
  assert(count > 0, `${page.slug}: Endpoint line has no METHOD /path token`);
}

assert(pages.every((page) => /^\d+\. /m.test(page.body) === false), "page body should not contain summary numbering");
const gapSection = indexText.split("## 汇总缺口")[1] || "";
const gapItems = [...gapSection.matchAll(/^\d+\. /gm)].length;
assert(gapItems >= 15, `summary gaps: expected >= 15 numbered items, got ${gapItems}`);

/* ---------- shared mock: identity and roster ---------- */

assertEqual(mock.class.name, "小一班", "class.name");
assertEqual(mock.class.student_count, 28, "class.student_count");
assertEqual(mock.class.parent_count, 28, "class.parent_count");
assertEqual(mock.teacher.nickname, "王老师", "teacher.nickname");
assertEqual(mock.teacher.title_label, "主班老师", "teacher.title_label");
assertEqual(mock.kindergarten.name, "阳光幼儿园", "kindergarten.name");

assertEqual(mock.students.length, 28, "students.length");
assertDeepEqual(mock.students.map((student) => student.name), EXPECTED_NAMES, "student names and order");
assertDeepEqual(
  mock.students.map((student) => student.student_id),
  Array.from({ length: 28 }, (_, i) => i + 1),
  "student ids 1..28"
);
assertDeepEqual(mock.students.slice(0, 3).map((student) => student.name), ["乐乐", "朵朵", "果果"], "first three names");

function guardianOf(name) {
  const student = mock.students.find((item) => item.name === name);
  return student?.guardian;
}

assertEqual(guardianOf("乐乐")?.name, "张桂芳", "乐乐 guardian.name");
assertEqual(guardianOf("乐乐")?.relation, "grandmother", "乐乐 guardian.relation");
assertEqual(guardianOf("乐乐")?.relation_label, "奶奶", "乐乐 guardian.relation_label");
assertEqual(guardianOf("朵朵")?.name, "李梅", "朵朵 guardian.name");
assertEqual(guardianOf("朵朵")?.relation, "mother", "朵朵 guardian.relation");
assertEqual(guardianOf("果果")?.name, "王强", "果果 guardian.name");
assertEqual(guardianOf("果果")?.relation, "father", "果果 guardian.relation");

/* ---------- home / attendance / check-in ---------- */

assertEqual(mock.attendance.present, 26, "attendance.present");
assertEqual(mock.attendance.leave, 2, "attendance.leave");
assertEqual(mock.attendance.present + mock.attendance.leave, 28, "attendance total");
assertDeepEqual(mock.attendance.leave_students, ["糖糖", "小北"], "attendance.leave_students");

assertDeepEqual(mock.home.overview.attendance, { present: 26, leave: 2 }, "home overview attendance");
assertEqual(mock.home.overview.pending_approvals, 3, "home overview pending_approvals");
assertEqual(mock.home.overview.pending_approvals, mock.leaves.stats.pending, "home pending_approvals matches pending leaves");
assertEqual(mock.home.todos.length, 3, "home todos length");
assertEqual(mock.home.todos_total, 3, "home todos_total");
assertDeepEqual(
  mock.home.todos.map((todo) => [todo.type, todo.reference_id]),
  [
    ["leave_approval", 101],
    ["notice_unread_remind", 201],
    ["growth_pending", null]
  ],
  "home todo type and reference_id"
);
assertDeepEqual(mock.home.todos[0].actions, ["approve", "reject"], "home leave todo actions");
assertDeepEqual(mock.home.todos[1].actions, ["remind"], "home notice todo actions");
assertDeepEqual(mock.home.todos[2].actions, ["go_record"], "home growth todo actions");
assert(
  mock.home.todos[1].description.includes("28 位家长未读"),
  "home notice todo unread count"
);
assertEqual(mock.home.todos[2].type, "growth_pending", "home third todo type");
assertEqual(mock.home.todos[2].reference_id, null, "home growth todo reference_id");

assertEqual(mock.checkin.total, 28, "checkin.total");
assertEqual(mock.checkin.normal, 18, "checkin.normal");
assertEqual(mock.checkin.abnormal, 2, "checkin.abnormal");
assertEqual(mock.checkin.unchecked, 8, "checkin.unchecked");
assertEqual(mock.checkin.normal + mock.checkin.abnormal + mock.checkin.unchecked, 28, "checkin total");
assertDeepEqual(mock.checkin.abnormal_details.map((item) => item.name), ["果果", "淘淘"], "checkin abnormal names");
assertDeepEqual(
  [...mock.checkin.unchecked_names].sort(),
  ["糖糖", "小宇", "米粒", "小满", "小北", "可乐", "可心", "小鹿"].sort(),
  "checkin unchecked names"
);
assert(
  mock.checkin.unchecked_names.every((name) => EXPECTED_NAMES.includes(name)),
  "checkin unchecked names must be roster names"
);

/* ---------- growth ---------- */

assertEqual(mock.growth.total, 8, "growth.total");
assertEqual(mock.growth.logs.length, 8, "growth.logs.length");
assertDeepEqual(mock.growth.logs.slice(0, 3).map((log) => log.id), [101, 102, 103], "growth first log ids");
assertEqual(mock.growth.logs.find((log) => log.id === 101)?.target_type, 2, "growth 101 target_type");
assertEqual(mock.growth.logs.find((log) => log.id === 103)?.target_type, 1, "growth 103 target_type");

for (const id of [101, 102, 103]) {
  const log = mock.growth.logs.find((item) => item.id === id);
  const comments = mock.growth.comments[String(id)] || [];
  const roots = comments.length;
  const replies = comments.reduce((total, comment) => total + (comment.replies?.length || 0), 0);
  assertEqual(log.comments_count, roots, `growth ${id} comments_count`);
  assertEqual(mock.growth.comments_meta[String(id)].total, roots + replies, `growth ${id} comments meta total`);
  assertEqual(mock.growth.comments_meta[String(id)].root_total, roots, `growth ${id} comments meta root_total`);
}

/* ---------- notices ---------- */

assertEqual(mock.notices.total, 6, "notices.total");
assertEqual(mock.notices.list.length, 6, "notices.list.length");
const notice201 = mock.notices.list.find((notice) => notice.id === 201);
assertEqual(notice201.status, 2, "notice 201 status");
assertEqual(notice201.read_count, 0, "notice 201 read_count");
assertEqual(notice201.total_count, 28, "notice 201 total_count");
assertEqual(mock.notices.details["201"].read_stats.read_count, 0, "notice 201 detail read_count");
assertEqual(mock.notices.details["201"].read_stats.total_count, 28, "notice 201 detail total_count");
for (const notice of mock.notices.list.filter((item) => item.status === 2)) {
  assertEqual(notice.total_count, 28, `published notice ${notice.id} total_count`);
  assertEqual(notice.class_names[0], "小一班", `published notice ${notice.id} class_names`);
}
assertEqual(mock.notices.read_status["202"].total, 28, "notice 202 read-status total");
assertEqual(mock.notices.read_status["202"].read_count, 21, "notice 202 read-status read_count");
assertEqual(mock.notices.read_status["201"].unread_count, 28, "notice 201 read-status unread_count");
assertEqual(mock.notices.read_status["202"].unread_count, 7, "notice 202 read-status unread_count");
assertEqual(mock.notices.read_status["202"].confirmed_count, 18, "notice 202 read-status confirmed_count");
assertEqual(
  mock.notices.read_status["202"].read_count - mock.notices.read_status["202"].confirmed_count,
  3,
  "notice 202 pending confirmations"
);
assertEqual(mock.notices.read_status["203"].unread_count, 2, "notice 203 read-status unread_count");
assertEqual(
  mock.notices.read_status["203"].read_count - mock.notices.read_status["203"].confirmed_count,
  2,
  "notice 203 pending confirmations"
);
for (const id of ["201", "202", "203", "206"]) {
  const status = mock.notices.read_status[id];
  assertEqual(status.read_count + status.unread_count, status.total, `notice ${id} read-status components`);
}
for (const notice of mock.notices.list.filter((item) => item.status === 2 || item.status === 3)) {
  assertEqual(
    mock.notices.read_status[String(notice.id)].read_count,
    notice.read_count,
    `notice ${notice.id} read-status matches list read_count`
  );
}
assertEqual(mock.notices.templates.length, 4, "notice templates length");

/* ---------- leaves ---------- */

const leaveCounts = mock.leaves.list.reduce(
  (acc, leave) => {
    if (leave.status === 0) acc.pending += 1;
    else if (leave.status === 1) acc.approved += 1;
    else if (leave.status === 2) acc.rejected += 1;
    return acc;
  },
  { pending: 0, approved: 0, rejected: 0 }
);
assertDeepEqual(leaveCounts, {
  pending: mock.leaves.stats.pending,
  approved: mock.leaves.stats.approved,
  rejected: mock.leaves.stats.rejected
}, "leave stats match list");
assertEqual(mock.leaves.stats.monthly_total, mock.leaves.list.length, "leave monthly_total");
assertEqual(mock.leaves.total, mock.leaves.list.length, "leaves.total");
assertEqual(mock.leaves.details["101"].status, 0, "leave 101 status");
assertEqual(mock.leaves.details["101"].student.name, "乐乐", "leave 101 student");
assertEqual(mock.leaves.details["103"].reviewer.nickname, "王老师", "leave 103 reviewer");
assert(mock.leaves.list.every((leave) => leave.id < 200), "leave ids stay in the 1xx block");
assertEqual(
  mock.leaves.list.find((leave) => leave.id === mock.home.todos[0].reference_id)?.student.name,
  "乐乐",
  "home leave todo points at 乐乐's leave"
);

/* ---------- pickup ---------- */

const pickup = mock.pickup.overview;
assertEqual(pickup.total, 28, "pickup total");
assertEqual(pickup.arrived, 26, "pickup arrived");
assertEqual(pickup.picked_up, 4, "pickup picked_up");
assertEqual(pickup.not_picked_up, 22, "pickup not_picked_up");
assertEqual(pickup.not_arrived, 2, "pickup not_arrived");
assertEqual(pickup.picked_up + pickup.not_picked_up, pickup.arrived, "pickup arrived components");
assertEqual(pickup.arrived + pickup.not_arrived, pickup.total, "pickup total components");
assertEqual(pickup.overdue_not_picked, 3, "pickup overdue_not_picked");
assertEqual(pickup.abnormal, 1, "pickup abnormal");

const canonicalPickup = mock.students.reduce((acc, student) => {
  acc[student.pickup.status] = (acc[student.pickup.status] || 0) + 1;
  return acc;
}, {});
assertEqual(canonicalPickup.picked_up, pickup.picked_up, "canonical picked_up");
assertEqual(canonicalPickup.not_picked_up, pickup.not_picked_up, "canonical not_picked_up");
assertEqual(canonicalPickup.not_arrived, pickup.not_arrived, "canonical not_arrived");
assertDeepEqual(
  mock.students.filter((student) => student.pickup.is_overdue).map((student) => student.name),
  ["小宇", "米粒", "可乐"],
  "overdue students"
);

assertEqual(mock.pickup.records.length, 8, "pickup records sample length");
assertEqual(mock.pickup.records_total, 30, "pickup records_total");
assertEqual(mock.pickup.records_sample, true, "pickup records_sample flag");
assertEqual(
  mock.pickup.records.filter((record) => record.is_abnormal).length,
  pickup.abnormal,
  "pickup records abnormal count"
);
const record801 = mock.pickup.records.find((record) => record.id === 801);
assertEqual(record801.student.name, "乐乐", "pickup 801 student");
assertEqual(record801.pickup_name, "张桂芳（奶奶）", "pickup 801 name");
assert(record801.recorded_at.includes("15:42"), "pickup 801 time 15:42");
assertEqual(mock.pickup.record_details["801"].record.student.class_name, "小一班", "pickup 801 detail class");
assertEqual(mock.pickup.record_details["804"].record.is_authorized_override, true, "pickup 804 override");

/* ---------- tasks ---------- */

assertEqual(mock.tasks.list.length, 3, "tasks list length");
assertEqual(mock.tasks.total, 3, "tasks.total");
assertEqual(mock.tasks.page, 1, "tasks page");
assertEqual(mock.tasks.page_size, 20, "tasks page_size");
assertEqual(mock.tasks.stats.all, 3, "tasks stats all");
assertEqual(mock.tasks.stats.active, 2, "tasks stats active");
assertEqual(mock.tasks.stats.ended, 1, "tasks stats ended");
assertEqual(
  mock.tasks.list.filter((task) => task.status === 1).length,
  mock.tasks.stats.active,
  "tasks active matches list"
);
assertEqual(
  mock.tasks.list.filter((task) => task.status === 0).length,
  mock.tasks.stats.ended,
  "tasks ended matches list"
);

for (const task of mock.tasks.list) {
  assertEqual(mock.tasks.task_stats[String(task.id)].total_students, 28, `task ${task.id} total_students`);
  assertEqual(task.pending_responses, mock.tasks.task_stats[String(task.id)].pending_count, `task ${task.id} pending_responses`);
  assert(task.pending_period <= task.pending_responses, `task ${task.id} pending_period <= pending_responses`);
}
assertEqual(mock.tasks.list.find((task) => task.id === 301).pending_period, 3, "task 301 pending_period");
assertEqual(
  mock.tasks.list.find((task) => task.id === 302).pending_period,
  mock.tasks.list.find((task) => task.id === 302).pending_responses,
  "task 302 once period pending equals total pending"
);
assertEqual(mock.tasks.task_stats["301"].pending_count, 10, "task 301 pending_count");
assertEqual(mock.tasks.task_stats["302"].pending_count, 11, "task 302 pending_count");
assertEqual(mock.tasks.task_stats["303"].pending_count, 0, "task 303 pending_count");
assertEqual(mock.tasks.star_jar.progress, Math.round((mock.tasks.star_jar.stars / mock.tasks.star_jar.goal) * 100), "star jar progress");
assertEqual(mock.tasks.star_jar.over_goal, mock.tasks.star_jar.stars > mock.tasks.star_jar.goal, "star jar over_goal");
assertEqual(mock.tasks.checkins["301"].list.length, 5, "task 301 checkin sample length");
assertEqual(mock.tasks.checkins["301"].total, 25, "task 301 checkin total");
assertEqual(mock.tasks.feedback_summary["301"].children.length, 5, "task 301 feedback sample length");

/* ---------- calendar ---------- */

const eventDates = [...new Set(mock.calendar.events.map((event) => event.event_date))].sort();
assertDeepEqual(Object.keys(mock.calendar.dots).sort(), eventDates, "calendar dots cover event dates");
const dictKeys = new Set(mock.calendar.dict_calendar_event_type.map((item) => item.item_key));
for (const [date, types] of Object.entries(mock.calendar.dots)) {
  assert(types.length > 0, `calendar dots ${date} non-empty`);
  for (const type of types) assert(dictKeys.has(type), `calendar dots ${date} type ${type} in dict`);
}
for (const item of mock.calendar.dict_calendar_event_type) {
  assert(/^#[0-9A-Fa-f]{6}$/.test(item.extra.color), `dict ${item.item_key} color hex`);
  assert(!["#3B82F6", "#10B981"].includes(item.extra.color.toUpperCase()), `dict ${item.item_key} uses DNA-approved color`);
}
assertEqual(mock.doctor_calendar.events.length, 3, "doctor calendar events length");
assert(
  mock.doctor_calendar.events.every((event) => event.scope === "kindergarten"),
  "doctor calendar events all kindergarten scope"
);

/* ---------- albums ---------- */

assertEqual(mock.albums.total, 12, "albums.total");
assertEqual(mock.albums.list_sample, true, "albums list_sample flag");
assertEqual(mock.albums.stats.total_photos, 386, "album stats total_photos");
assertEqual(mock.albums.stats.monthly_new, 42, "album stats monthly_new");
assertEqual(mock.albums.stats.album_count, 12, "album stats album_count");
assertEqual(mock.albums.list.length, 5, "album list sample length");
assertEqual(mock.albums.list.filter((album) => album.status === "published").length, 3, "album published count");
assertEqual(mock.albums.list.filter((album) => album.status === "draft").length, 1, "album draft count");
assertEqual(mock.albums.list.filter((album) => album.status === "unpublished").length, 1, "album unpublished count");
assertEqual(mock.albums.details["901"].unauthorized_photo_count, 1, "album 901 unauthorized_photo_count");
assertEqual(mock.albums.details["903"].unauthorized_photo_count, 1, "album 903 unauthorized_photo_count");
assert(Array.isArray(mock.albums.details["901"].photos[0].students), "album detail photo students array");

/* ---------- messages ---------- */

assertEqual(mock.messages.total, mock.messages.list.length, "messages total");
assertEqual(
  mock.messages.unread_count,
  mock.messages.list.filter((message) => !message.is_read).length,
  "messages unread_count"
);
assertEqual(mock.messages.page, 1, "messages page");
assertEqual(mock.messages.page_size, 20, "messages page_size");
assertDeepEqual(
  [...new Set(mock.messages.list.map((message) => message.type))].sort(),
  ["leave", "notice", "system"],
  "message types"
);

/* ---------- auth / consent / entitlements ---------- */

assertEqual(mock.auth.login_response.user.nickname, "王老师", "login nickname");
assertEqual(mock.auth.login_response.user.roles[0].class_name, "小一班", "login class_name");
assertEqual(mock.auth.login_response.user.roles[0].kindergarten_name, "阳光幼儿园", "login kindergarten_name");
assertEqual(mock.auth.login_response.user.roles[0].title, "head", "login title");
assert(!("title_label" in mock.auth.login_response.user.roles[0]), "login role must not claim title_label");
assertEqual(mock.auth.profile_response.roles[0].title_label, "主班老师", "profile title_label");
assertEqual(mock.auth.login_consent_required.current_policy_version, "v1", "login consent version");
assertEqual(mock.consent.pending.policy_version, "v1", "consent pending version");
assertEqual(mock.consent.consented.consented, true, "consent consented");
assertEqual(mock.consent.terminal_from, "teacher", "consent terminal_from");

assert(mock.entitlements.modules.includes("growth"), "entitlements includes growth");
assert(mock.entitlements.modules.includes("album"), "entitlements includes album");
assert(/^\d{4}-\d{2}-\d{2}$/.test(mock.entitlements.expires_at), "entitlements expires_at date");

/* ---------- prototype-only guards ---------- */

assertEqual(mock.prototype_only.notice_publish_result.read_count, 0, "notice publish read_count");
assertEqual(mock.prototype_only.notice_publish_result.total_count, 28, "notice publish total_count");
assertEqual(mock.prototype_only.notice_receipt_accounts.total, 28, "notice receipt accounts total");
assertEqual(mock.prototype_only.notice_receipt_accounts.primary_per_family, true, "notice receipt one account per family");
assertEqual(mock.prototype_only.pickup_baseline_05.total, 18, "pickup baseline05 total");
assertEqual(mock.prototype_only.pickup_baseline_05.after_one_pickup.pending, 11, "pickup baseline05 pending");
assertEqual(mock.prototype_only.expired_read_only.modules.includes("growth"), true, "expired read-only growth");

/* ---------- report ---------- */

if (failures.length > 0) {
  console.error(`FAILED ${failures.length} of ${assertions} checks:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(`contract-index: ${pages.length} pages, ${endpointPaths.size} distinct endpoints`);
console.log(`per-page endpoints: ${pageEndpointCounts.map((item) => `${item.slug}=${item.endpoints}`).join(", ")}`);
console.log(`summary gaps: ${gapItems} items`);
console.log(`mock: ${mock.students.length} students, ${mock.notices.list.length} notices, ${mock.leaves.list.length} leaves, ${mock.pickup.records.length} pickup records, ${mock.albums.list.length} albums`);
console.log(`ALL CHECKS PASSED (${assertions} assertions)`);
