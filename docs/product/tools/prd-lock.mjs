#!/usr/bin/env node
/**
 * PRD ↔ design/contract lock.
 *
 *   node docs/product/tools/prd-lock.mjs --write --reason "P1 pilot"
 *   node docs/product/tools/prd-lock.mjs --check
 *   node docs/product/tools/prd-lock.mjs --check --strict   # CI gate: full coverage + reason
 *   node docs/product/tools/prd-lock.mjs --accept parent/01-home --reason "..."
 *
 * The design page is the source of truth. A design source file, PRD file, or
 * contract file changing without an explicit accept is drift and exits 1.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const MANIFEST = path.join(ROOT, "docs/product/prd.manifest.json");
const LOCK = path.join(ROOT, "docs/product/prd.lock.json");
const DESIGN_SOURCES = ["index.html", "styles.css", "app.js", "tokens.css", "notes.md"];

const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join("/");
const sha = (abs) => crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function prdPathFor(page) {
  return path.join(ROOT, "docs/product/prd/pages", `${page.id.replace("/", "-")}.md`);
}

function designFiles(page) {
  const dir = path.join(ROOT, page.design);
  return DESIGN_SOURCES.filter((name) => fs.existsSync(path.join(dir, name)));
}

function snapshot(page) {
  const designDir = path.join(ROOT, page.design);
  const files = {};
  for (const name of designFiles(page)) files[name] = sha(path.join(designDir, name));
  const designCanonical = Object.keys(files)
    .sort()
    .map((name) => `${name}=${files[name]}`)
    .join("\n");
  const prdAbs = prdPathFor(page);
  const prd = fs.existsSync(prdAbs)
    ? { path: rel(prdAbs), hash: sha(prdAbs) }
    : null;
  const contracts = {};
  for (const file of page.contract?.files || []) {
    const abs = path.join(ROOT, file);
    if (fs.existsSync(abs)) contracts[file] = sha(abs);
  }
  return {
    scope: page.scope,
    design: {
      path: page.design,
      hash: crypto.createHash("sha256").update(designCanonical).digest("hex"),
      files,
    },
    prd,
    contracts,
    states: (page.states || []).map((state) => state.id),
  };
}

function writeLock(pages, reason, existing = null) {
  const output = existing || {
    schemaVersion: 1,
    generatedAt: new Date().toISOString().slice(0, 10),
    baseline: { tag: "design-v1.0.2", commit: "eadbf0bd" },
    pages: {},
  };
  output.generatedAt = new Date().toISOString().slice(0, 10);
  for (const page of pages) {
    const snap = snapshot(page);
    if (!snap.prd) continue;
    output.pages[page.id] = {
      ...snap,
      reviewedAt: new Date().toISOString().slice(0, 10),
      reason,
    };
  }
  fs.writeFileSync(LOCK, JSON.stringify(output, null, 2) + "\n", "utf8");
  return output;
}

function pageById(manifest, id) {
  return manifest.pages.find((page) => page.id === id);
}

function check(manifest, lock, { strict = false } = {}) {
  let failures = 0;
  for (const [id, locked] of Object.entries(lock.pages)) {
    const page = pageById(manifest, id);
    if (!page) {
      console.log(`DRIFT ${id}: page missing from manifest`);
      failures += 1;
      continue;
    }
    const current = snapshot(page);
    const issues = [];
    if (!current.prd) issues.push("PRD file missing");
    if (current.design.hash !== locked.design.hash) issues.push("design changed");
    if (current.prd?.hash !== locked.prd?.hash) issues.push("PRD changed");
    const contractKeys = new Set([
      ...Object.keys(current.contracts),
      ...Object.keys(locked.contracts),
    ]);
    for (const file of contractKeys) {
      if (current.contracts[file] !== locked.contracts[file]) {
        issues.push(`contract changed: ${file}`);
      }
    }
    if (JSON.stringify(current.states) !== JSON.stringify(locked.states)) {
      issues.push("state list changed");
    }
    if (strict) {
      if (!locked.reason || !String(locked.reason).trim()) issues.push("missing accept reason");
      if (!locked.reviewedAt) issues.push("missing reviewedAt");
    }
    if (issues.length) {
      failures += 1;
      console.log(`DRIFT ${id}: ${issues.join("; ")}`);
    } else {
      console.log(`OK    ${id}`);
    }
  }
  const lockedIds = new Set(Object.keys(lock.pages));
  for (const page of manifest.pages) {
    if (page.scope !== "v1") continue;
    if (!fs.existsSync(prdPathFor(page))) {
      if (strict) {
        console.log(`DRIFT ${page.id}: v1 PRD missing`);
        failures += 1;
      }
      continue;
    }
    if (!lockedIds.has(page.id)) {
      if (strict) {
        console.log(`DRIFT ${page.id}: v1 PRD exists but is not locked`);
        failures += 1;
      } else {
        console.log(`WARN  ${page.id}: PRD exists but is not locked`);
      }
    }
  }
  return failures;
}

function main() {
  const args = process.argv.slice(2);
  const manifest = readJson(MANIFEST);
  const has = (flag) => args.includes(flag);
  const value = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : null;
  };
  const reason = (value("--reason") || "").trim();
  const strict = has("--strict");

  if (has("--write")) {
    if (!reason) {
      console.error("--write requires --reason");
      return 2;
    }
    const pages = manifest.pages.filter((page) => page.scope === "v1");
    const output = writeLock(pages, reason);
    console.log(`wrote ${Object.keys(output.pages).length} page(s) -> ${rel(LOCK)}`);
    return 0;
  }

  if (has("--accept")) {
    const id = value("--accept");
    if (!id || !reason) {
      console.error("--accept <page> --reason \"...\"");
      return 2;
    }
    const page = pageById(manifest, id);
    if (!page) {
      console.error(`unknown page: ${id}`);
      return 2;
    }
    const lock = fs.existsSync(LOCK) ? readJson(LOCK) : {
      schemaVersion: 1,
      generatedAt: new Date().toISOString().slice(0, 10),
      baseline: { tag: "design-v1.0.2", commit: "eadbf0bd" },
      pages: {},
    };
    const snap = snapshot(page);
    if (!snap.prd) {
      console.error(`PRD file missing: ${rel(prdPathFor(page))}`);
      return 2;
    }
    lock.generatedAt = new Date().toISOString().slice(0, 10);
    lock.pages[id] = { ...snap, reviewedAt: new Date().toISOString().slice(0, 10), reason };
    fs.writeFileSync(LOCK, JSON.stringify(lock, null, 2) + "\n", "utf8");
    console.log(`accepted ${id}: ${reason}`);
    return 0;
  }

  if (!fs.existsSync(LOCK)) {
    console.error(`missing lock: ${rel(LOCK)}; run --write first`);
    return 2;
  }
  const failures = check(manifest, readJson(LOCK), { strict });
  console.log(failures ? `FAIL ${failures} page(s)` : "PASS");
  return failures ? 1 : 0;
}

process.exitCode = main();
