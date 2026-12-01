#!/usr/bin/env node
/**
 * PRD traceability matrix.
 *
 *   P-xx (manifest page) → I-xx (API-backed interaction from PRD §8)
 *                       → backend/api endpoint
 *   P-xx → AC (PRD §9) → TC (docs/tests catalogs)
 *
 *   node docs/product/tools/prd-trace.mjs --write
 *   node docs/product/tools/prd-trace.mjs --check
 *
 * The trace is derived from the PRDs: do not hand-edit prd.trace.json.
 * Run --write after prd-lock --accept; --check fails when PRD §8/§9 drift
 * from the committed matrix or when an API/TC reference no longer exists.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const MANIFEST = path.join(ROOT, "docs/product/prd.manifest.json");
const TRACE = path.join(ROOT, "docs/product/prd.trace.json");
const TRACE_MAP = path.join(ROOT, "docs/product/prd.trace-map.json");
const PRD_DIR = path.join(ROOT, "docs/product/prd/pages");
const CONTRACT_DIR = path.join(ROOT, "backend/api");
const TEST_FILES = [
  path.join(ROOT, "docs/tests/TEST_CATALOG.md"),
  path.join(ROOT, "docs/tests/PARENT_TEST_CASES.md"),
  path.join(ROOT, "docs/tests/TEACHER_TEST_CASES.md"),
];

const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join("/");
const read = (abs) => fs.readFileSync(abs, "utf8");
const readJson = (abs) => JSON.parse(read(abs));

const METHODS = "(?:GET|POST|PUT|DELETE|PATCH)";
const ENDPOINT_RE = new RegExp(
  `((?:${METHODS})(?:\\s*[|/]\\s*(?:${METHODS}))*)\\s+(\\/[^\\s，。；;、)）|]+)`,
  "g",
);

function prdPathFor(page) {
  return path.join(PRD_DIR, `${page.id.replace("/", "-")}.md`);
}

function normPath(value) {
  return value
    .replace(/[?#].*$/, "")
    .replace(/\{[^}]+\}/g, ":param")
    .replace(/:[A-Za-z_][A-Za-z0-9_]*/g, ":param")
    .replace(/\/+$/, "");
}

function apiKey(ref) {
  const [method, ...rest] = ref.split(" ");
  return `${method} ${normPath(rest.join(" "))}`;
}

function section(text, num) {
  const re = new RegExp(`(?:^|\\n)## ${num}\\. [^\\n]*\\n([\\s\\S]*?)(?=\\n## \\d+\\. |$)`);
  const match = text.match(re);
  return match ? match[1] : "";
}

// Split a markdown table row on | but keep pipes inside `code spans`
// (e.g. `GET|POST /common/consent`).
function splitRow(line) {
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells = [];
  let current = "";
  let inCode = false;
  for (const ch of body) {
    if (ch === "`") inCode = !inCode;
    if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function isSeparator(cells) {
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s/g, "")));
}

function tableRows(block) {
  const rows = [];
  for (const line of block.split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    const cells = splitRow(line);
    if (cells.length < 2 || isSeparator(cells)) continue;
    if (cells[0] === "能力" || cells[0] === "状态") continue;
    rows.push(cells);
  }
  return rows;
}

function endpointsIn(cell) {
  const text = cell.replace(/`/g, " ");
  const out = new Set();
  ENDPOINT_RE.lastIndex = 0;
  let match;
  while ((match = ENDPOINT_RE.exec(text))) {
    const methods = match[1].split(/[|/]/).map((item) => item.trim());
    const cleanPath = match[2].replace(/[?#].*$/, "").replace(/[.,;:]+$/, "");
    for (const method of methods) out.add(`${method} ${cleanPath}`);
  }
  return [...out];
}

// AC 行分隔符历史上出现过全角冒号、半角冒号与紧跟括号三种写法
// （如 `AC14（TC-…）`），格式差异不能静默漏检：四种都识别。
function parseACs(prdText) {
  return [...prdText.matchAll(/^- \[ \] (AC\d+)\s*(?:[：:（(])/gm)].map((match) => match[1]);
}

function parseContracts() {
  const endpoints = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.name.endsWith(".md")) continue;
      const text = read(abs);
      for (const match of text.matchAll(/^#{2,4}\s+(GET|POST|PUT|DELETE|PATCH)\s+`?([^`\s]+)`?/gm)) {
        const route = match[2];
        if (!route.startsWith("/")) continue;
        endpoints.add(`${match[1]} ${normPath(route)}`);
      }
    }
  };
  walk(CONTRACT_DIR);
  return endpoints;
}

function parseTCs() {
  const ids = new Set();
  for (const file of TEST_FILES) {
    if (!fs.existsSync(file)) continue;
    for (const match of read(file).matchAll(/TC-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/g)) {
      ids.add(match[0]);
    }
  }
  return ids;
}

function pageEntry(page, map) {
  const prdAbs = prdPathFor(page);
  const prdText = read(prdAbs);
  const rows = tableRows(section(prdText, 8));
  const interactions = rows.map((cells, index) => {
    const id = `I-${page.slug}-${String(index + 1).padStart(2, "0")}`;
    const api = endpointsIn(cells[1] || "");
    let status = api.length ? "mapped" : "gap";
    if (!api.length && /wx\.|本地|设计参数/.test(cells[1] || "")) status = "ui";
    return {
      id,
      action: cells[0] || "",
      api,
      status,
      note: cells[3] || "",
      ac: map.interactions?.[id]?.ac || [],
    };
  });
  return {
    prd: rel(prdAbs),
    interactions,
    acceptance: {
      ac: parseACs(prdText),
      tc: map.pages?.[page.id]?.tc || [],
    },
  };
}

function buildTrace(manifest, map) {
  const pages = {};
  for (const page of manifest.pages) {
    if (page.scope !== "v1") continue;
    pages[page.id] = pageEntry(page, map);
  }
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString().slice(0, 10),
    idScheme: {
      page: "manifest page.id (P-xx)",
      interaction: "I-<page-slug>-<NN>",
      api: "METHOD /path (backend/api)",
      ac: "ACn from PRD §9",
      tc: "TC-* from docs/tests",
    },
    pages,
  };
}

function check(manifest, trace, map) {
  let failures = 0;
  const fail = (message) => {
    failures += 1;
    console.log(`DRIFT ${message}`);
  };
  const v1 = manifest.pages.filter((page) => page.scope === "v1");
  const v1Ids = new Set(v1.map((page) => page.id));
  const traceIds = new Set(Object.keys(trace.pages));

  for (const id of v1Ids) {
    if (!traceIds.has(id)) fail(`${id}: page missing from trace`);
  }
  for (const id of traceIds) {
    if (!v1Ids.has(id)) fail(`${id}: trace page not in manifest v1`);
  }

  // The map is the only editable source for page TC / interaction AC links.
  for (const id of Object.keys(map.pages || {})) {
    if (!v1Ids.has(id)) fail(`${id}: map page not in manifest v1`);
    const tc = map.pages[id]?.tc;
    if (!Array.isArray(tc)) fail(`${id}: map tc must be an array`);
  }
  const interactionToPage = new Map();
  for (const [pageId, entry] of Object.entries(trace.pages)) {
    for (const interaction of entry.interactions || []) {
      interactionToPage.set(interaction.id, pageId);
    }
  }
  for (const [id, config] of Object.entries(map.interactions || {})) {
    const pageId = interactionToPage.get(id);
    if (!pageId) {
      fail(`${id}: interaction mapping not found in trace`);
      continue;
    }
    const pageAcs = trace.pages[pageId]?.acceptance?.ac || [];
    for (const ac of config.ac || []) {
      if (!pageAcs.includes(ac)) fail(`${id}: ${ac} not in ${pageId} AC list`);
    }
  }

  const contracts = parseContracts();
  const tcs = parseTCs();
  const seenInteractions = new Set();
  let interactionCount = 0;
  let mapped = 0;
  let gaps = 0;
  let ui = 0;
  let acCount = 0;
  let interactionAcCount = 0;
  let tcRefs = 0;
  let tcPages = 0;

  for (const page of v1) {
    const entry = trace.pages[page.id];
    if (!entry) continue;
    const expected = pageEntry(page, map);
    if (entry.prd !== expected.prd) fail(`${page.id}: PRD path mismatch`);
    if (JSON.stringify(entry.interactions) !== JSON.stringify(expected.interactions)) {
      fail(`${page.id}: interactions drifted from PRD §8; run npm run prd:trace`);
    }
    if (JSON.stringify(entry.acceptance?.ac) !== JSON.stringify(expected.acceptance.ac)) {
      fail(`${page.id}: AC list drifted from PRD §9; run npm run prd:trace`);
    }
    if (JSON.stringify(entry.acceptance?.tc) !== JSON.stringify(expected.acceptance.tc)) {
      fail(`${page.id}: TC list drifted from generator; run npm run prd:trace`);
    }
    if (!entry.interactions?.length) fail(`${page.id}: no interactions`);

    for (const interaction of entry.interactions || []) {
      interactionCount += 1;
      if (!/^I-[a-z0-9-]+-\d{2}$/.test(interaction.id)) {
        fail(`${page.id}: bad interaction id ${interaction.id}`);
      }
      if (seenInteractions.has(interaction.id)) {
        fail(`${page.id}: duplicate interaction id ${interaction.id}`);
      }
      seenInteractions.add(interaction.id);
      if (!interaction.action) fail(`${interaction.id}: empty action`);
      if (!["mapped", "gap", "ui"].includes(interaction.status)) {
        fail(`${interaction.id}: bad status ${interaction.status}`);
      }
      if (interaction.status === "mapped") {
        mapped += 1;
        if (!interaction.api?.length) fail(`${interaction.id}: mapped without api`);
        for (const api of interaction.api || []) {
          if (!contracts.has(apiKey(api))) {
            fail(`${interaction.id}: ${api} not found in backend/api`);
          }
        }
      } else if (interaction.status === "gap") {
        gaps += 1;
      } else {
        ui += 1;
      }
      if (interaction.ac?.length) {
        interactionAcCount += 1;
        for (const ac of interaction.ac) {
          if (!entry.acceptance?.ac?.includes(ac)) {
            fail(`${interaction.id}: ${ac} not in ${page.id} AC list`);
          }
        }
      }
    }

    acCount += entry.acceptance?.ac?.length || 0;
    const pageTcs = entry.acceptance?.tc || [];
    tcRefs += pageTcs.length;
    if (pageTcs.length) tcPages += 1;
    for (const tc of pageTcs) {
      if (!tcs.has(tc)) fail(`${page.id}: ${tc} not found in docs/tests`);
    }
  }

  console.log(
    `coverage: pages ${v1.length}/${v1.length}, interactions ${interactionCount} ` +
      `(mapped ${mapped}, gap ${gaps}, ui ${ui}; interaction AC ${interactionAcCount}/${interactionCount}), ` +
      `AC ${acCount}, TC refs ${tcRefs} across ${tcPages} page(s)`,
  );
  console.log(failures ? `FAIL ${failures} issue(s)` : "PASS");
  return failures;
}

function main() {
  const args = process.argv.slice(2);
  const manifest = readJson(MANIFEST);
  if (!fs.existsSync(TRACE_MAP)) {
    console.error(`missing trace map: ${rel(TRACE_MAP)}`);
    return 2;
  }
  const map = readJson(TRACE_MAP);
  if (args.includes("--write")) {
    const trace = buildTrace(manifest, map);
    fs.writeFileSync(TRACE, JSON.stringify(trace, null, 2) + "\n", "utf8");
    const pages = Object.keys(trace.pages).length;
    const interactions = Object.values(trace.pages).reduce(
      (sum, page) => sum + page.interactions.length,
      0,
    );
    console.log(`wrote ${pages} page(s) / ${interactions} interaction(s) -> ${rel(TRACE)}`);
    return 0;
  }
  if (!fs.existsSync(TRACE)) {
    console.error(`missing trace: ${rel(TRACE)}; run --write first`);
    return 2;
  }
  const failures = check(manifest, readJson(TRACE), map);
  return failures ? 1 : 0;
}

process.exitCode = main();
