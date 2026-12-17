import { verifyRevision } from "./a12-source-revisions.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { pageFingerprint } from "../../scripts/parent-dna-sync.mjs"

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const BUNDLE = join(ROOT, "docs/design-evidence/a12-kindergarten-switch")
const REQUIRED_SCENARIOS = [
  "default",
  "confirm",
  "cancel",
  "success",
  "error",
  "return",
  "navigation-error",
  "return-home",
  "profile-entry"
]

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"))
}

function sha256Raw(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex")
}

function sha256Canonical(path) {
  const content = readFileSync(path, "utf8").replace(/\r\n/g, "\n")
  return createHash("sha256").update(content).digest("hex")
}

function assertBytes(path, expected, label) {
  assert.equal(sha256Raw(path), expected, `${label} byte hash`)
}

test("A12 evidence bundle hashes and references form a closed chain", () => {
  const manifest = readJson(join(BUNDLE, "manifest.json"))
  const reviewer = readJson(join(BUNDLE, "reviewer.json"))
  const vision = readJson(join(BUNDLE, "mcp-vision.json"))
  const log = readJson(join(BUNDLE, "interaction-log.json"))
  const runtimeRef = manifest.runtimeChecks
  assert.ok(runtimeRef?.uri, "runtime checks reference")
  assertBytes(join(BUNDLE, runtimeRef.uri), runtimeRef.sha256, "runtime checks")

  for (const ref of [
    manifest.capture.buildSession,
    manifest.verificationBuild.session,
    manifest.reviewer,
    manifest.mcpVision,
    manifest.interactionEvidence,
    runtimeRef
  ]) {
    assertBytes(join(BUNDLE, ref.uri), ref.sha256, ref.uri)
  }
  assertBytes(join(BUNDLE, "interaction-log.json"), reviewer.interactionLog.sha256, "reviewer interaction log")

  const artifactUris = manifest.artifacts.map((item) => item.uri)
  assert.equal(new Set(artifactUris).size, artifactUris.length, "artifact URIs must be unique")
  const pngUris = readdirSync(BUNDLE)
    .filter((name) => name.endsWith(".png"))
    .sort()
  assert.deepEqual([...artifactUris].sort(), pngUris, "every PNG must be owned by the manifest")

  const jsonUris = readdirSync(BUNDLE)
    .filter((name) => name.endsWith(".json") && name !== "manifest.json")
    .sort()
  const ownedJsonUris = [
    manifest.capture.buildSession.uri,
    manifest.verificationBuild.session.uri,
    manifest.reviewer.uri,
    manifest.mcpVision.uri,
    manifest.interactionEvidence.uri,
    runtimeRef.uri
  ].sort()
  assert.deepEqual(jsonUris, ownedJsonUris, "every JSON metadata file must be owned by the manifest")
  assert.equal(manifest.interactionEvidence.kind, "redacted structured interaction log", "interaction evidence kind")
  assert.equal(manifest.interactionEvidence.interactionLogRetained, true, "interaction log retention claim")
  assert.equal(manifest.interactionEvidence.rawTranscriptRetained, undefined, "ambiguous raw transcript claim removed")
  assert.equal(manifest.redaction.originalsInTrackedBundle, false, "unredacted originals are not tracked")
  assert.match(manifest.redaction.note, /not part of the closed chain/, "redaction note matches tracked files")

  const mainArtifacts = manifest.artifacts.filter((item) => item.supplemental !== true)
  for (const artifact of mainArtifacts) {
    assert.equal(artifact.width, 390, `${artifact.uri} viewport width`)
    assert.equal(artifact.height, 844, `${artifact.uri} viewport height`)
  }
  const confirmMain = mainArtifacts.find((item) => item.scenario === "confirm")
  assert.ok(confirmMain, "confirm scenario requires a 390x844 main artifact")
  const confirmCrop = manifest.artifacts.find((item) => item.uri === "kindergartens-confirm-redacted.png")
  assert.equal(confirmCrop?.supplemental, true, "native dialog crop must be supplemental")
  const profileRedactions = {
    "profile-entry": [78, 90, 345, 210],
    "return": [78, 165, 345, 240]
  }
  for (const scenario of ["profile-entry", "return"]) {
    const profile = mainArtifacts.find((item) => item.scenario === scenario)
    assert.ok(profile, `${scenario} profile artifact missing`)
    assert.deepEqual(profile.redactions, [{
      reason: "temporary parent nickname and phone metadata",
      box: profileRedactions[scenario]
    }], `${scenario} account row redaction`)
  }

  for (const artifact of manifest.artifacts) {
    assertBytes(join(BUNDLE, artifact.uri), artifact.sha256, artifact.uri)
    const visionResult = vision.results.find((item) => item.file === artifact.uri)
    assert.ok(visionResult, `${artifact.uri} missing vision result`)
    assert.equal(visionResult.sha256, artifact.sha256, `${artifact.uri} vision hash`)
    assert.equal(visionResult.verdict, "PASS", `${artifact.uri} vision verdict`)
  }
  assert.equal(vision.results.length, manifest.artifacts.length, "vision must cover exactly the manifest artifacts")
  assert.equal(reviewer.verdict, "PASS", "reviewer verdict")
  assert.equal(vision.verdict, "PASS", "vision verdict")
  for (const scenario of reviewer.scenarios) {
    assert.equal(scenario.verdict, "PASS", `${scenario.scenario} reviewer verdict`)
  }
  for (const result of vision.results) {
    assert.equal(result.sensitiveDataVisible, false, `${result.file} sensitive data`)
    assert.equal(result.stateRecognizable, true, `${result.file} state recognizable`)
  }

  const reviewerArtifacts = reviewer.scenarios.map((item) => item.resultArtifact.uri).sort()
  assert.deepEqual(reviewerArtifacts, mainArtifacts.map((item) => item.uri).sort(), "reviewer must cover exactly the main artifacts")
  for (const scenario of reviewer.scenarios) {
    const artifact = mainArtifacts.find((item) => item.uri === scenario.resultArtifact.uri)
    assert.ok(artifact, `${scenario.scenario} artifact missing from manifest`)
    assert.equal(scenario.resultArtifact.sha256, artifact.sha256, `${scenario.scenario} artifact hash`)
    assert.equal(scenario.resultArtifact.capturedAt, artifact.capturedAt, `${scenario.scenario} artifact capture time`)
  }
  for (const supplemental of manifest.artifacts.filter((item) => item.supplemental === true)) {
    const reference = reviewer.supplementalArtifacts?.find((item) => item.uri === supplemental.uri)
    assert.ok(reference, `${supplemental.uri} missing reviewer supplemental reference`)
    assert.equal(reference.scenario, supplemental.scenario, `${supplemental.uri} supplemental scenario`)
    assert.equal(reference.sha256, supplemental.sha256, `${supplemental.uri} supplemental hash`)
  }

  for (const [name, expected] of Object.entries(manifest.sourceHashes)) {
    if (!verifyRevision(ROOT, name, expected)) {
      assert.equal(sha256Canonical(join(ROOT, name)), expected, `${name} canonical source hash`)
    }
  }

  const captureBuild = manifest.capture.build
  for (const candidate of [log.build, reviewer.build]) {
    assert.equal(candidate.commit, captureBuild.commit)
    assert.equal(candidate.tree, captureBuild.tree)
    assert.equal(candidate.dirty, captureBuild.dirty)
    assert.equal(candidate.sourceSha256, captureBuild.sourceSha256)
    assert.equal(candidate.designSourceSha256, captureBuild.designSourceSha256)
    assert.equal(candidate.buildSha256, captureBuild.sha256)
    assert.equal(candidate.startedAt, captureBuild.startedAt)
    assert.equal(candidate.completedAt, captureBuild.completedAt)
    assert.equal(candidate.command, captureBuild.command)
  }
  assert.deepEqual(log.verificationBuild, manifest.verificationBuild, "interaction log verification build")
  assert.deepEqual(reviewer.verificationBuild, manifest.verificationBuild, "reviewer verification build")

  assert.ok(manifest.capture.buildSession?.uri, "capture build session reference")
  assert.ok(manifest.verificationBuild.session?.uri, "verification build session reference")
  assert.notEqual(manifest.capture.buildSession.uri, manifest.verificationBuild.session.uri, "capture and verification sessions must be distinct files")
  assertBytes(join(BUNDLE, manifest.capture.buildSession.uri), manifest.capture.buildSession.sha256, "capture build session")
  assertBytes(join(BUNDLE, manifest.verificationBuild.session.uri), manifest.verificationBuild.session.sha256, "verification build session")

  const captureSession = readJson(join(BUNDLE, manifest.capture.buildSession.uri))
  assert.equal(captureSession.commit, captureBuild.commit)
  assert.equal(captureSession.tree, captureBuild.tree)
  assert.equal(captureSession.dirty, captureBuild.dirty)
  assert.equal(captureSession.sourceSha256, captureBuild.sourceSha256)
  assert.equal(captureSession.designSha256, captureBuild.designSourceSha256)
  assert.equal(captureSession.distSha256, captureBuild.sha256)
  assert.equal(captureSession.startedAt, captureBuild.startedAt)
  assert.equal(captureSession.completedAt, captureBuild.completedAt)
  assert.equal(captureSession.command, captureBuild.command)

  const verificationSession = readJson(join(BUNDLE, manifest.verificationBuild.session.uri))
  assert.equal(verificationSession.commit, manifest.verificationBuild.commit)
  assert.equal(verificationSession.tree, manifest.verificationBuild.tree)
  assert.equal(verificationSession.dirty, manifest.verificationBuild.dirty)
  assert.equal(verificationSession.sourceSha256, manifest.verificationBuild.sourceSha256)
  assert.equal(verificationSession.designSha256, manifest.verificationBuild.designSourceSha256)
  assert.equal(verificationSession.distSha256, manifest.verificationBuild.sha256)
  assert.equal(verificationSession.startedAt, manifest.verificationBuild.startedAt)
  assert.equal(verificationSession.completedAt, manifest.verificationBuild.completedAt)
  assert.equal(verificationSession.command, manifest.verificationBuild.command)

  const runtime = readJson(join(BUNDLE, runtimeRef.uri))
  const captureCompleted = Date.parse(captureBuild.completedAt)
  const captureStarted = Date.parse(log.capturedAt)
  const captureFinished = Date.parse(log.completedAt)
  const verificationStarted = Date.parse(manifest.verificationBuild.startedAt)
  const verificationCompleted = Date.parse(manifest.verificationBuild.completedAt)
  assert.ok(captureCompleted <= captureStarted, "capture starts after capture build")
  assert.ok(captureStarted <= captureFinished, "capture log start/end order")
  assert.ok(captureFinished <= verificationStarted, "verification build starts after capture")
  assert.ok(verificationCompleted <= Date.parse(reviewer.reviewedAt), "review follows verification build")
  assert.ok(verificationCompleted <= Date.parse(vision.analyzedAt), "vision follows verification build")
  assert.ok(captureFinished <= Date.parse(runtime.generatedAt), "runtime checks follow capture")
  assert.ok(Date.parse(runtime.generatedAt) <= Date.parse(reviewer.reviewedAt), "review follows runtime checks")
  for (const step of log.steps) {
    assert.equal(step.artifact.capturedAt, step.completedAt, `${step.scenario} artifact capture time`)
  }
})

test("A12 artifact reuse limitation matches the captured hashes", () => {
  const manifest = readJson(join(BUNDLE, "manifest.json"))
  const artifacts = new Map(manifest.artifacts.map((item) => [item.scenario, item]))
  assert.equal(artifacts.get("default").sha256, artifacts.get("cancel").sha256, "default and cancel share the unchanged list state")
  assert.notEqual(artifacts.get("success").sha256, artifacts.get("return-home").sha256, "home success and return are distinct captures")
  assert.match(manifest.limitations.join("\n"), /home-success and home-return are distinct captures/, "limitation describes actual artifact reuse")
})

test("A12 runtime checks prove the 390x844 viewport is clean", () => {
  const manifest = readJson(join(BUNDLE, "manifest.json"))
  const runtime = readJson(join(BUNDLE, manifest.runtimeChecks.uri))
  assert.equal(runtime.verdict, "PASS")
  assert.deepEqual(runtime.viewport, { width: 390, height: 844, deviceScaleFactor: 1 })
  const routes = new Map(runtime.routes.map((item) => [item.route, item]))
  for (const route of ["pages/kindergartens/index", "pages/index/index", "pages/profile/index"]) {
    const check = routes.get(route)
    assert.ok(check, `${route} runtime check missing`)
    assert.equal(check.consoleErrors, 0, `${route} console errors`)
    assert.equal(check.pageExceptions, 0, `${route} page exceptions`)
    assert.equal(check.horizontalOverflow, false, `${route} horizontal overflow`)
    assert.deepEqual(check.events, [], `${route} raw runtime events`)
  }
})

test("A12 runtime checks bind the reviewed interaction log and build sessions", () => {
  const manifest = readJson(join(BUNDLE, "manifest.json"))
  const runtime = readJson(join(BUNDLE, manifest.runtimeChecks.uri))
  const log = readJson(join(BUNDLE, "interaction-log.json"))
  const captureSession = readJson(join(BUNDLE, manifest.capture.buildSession.uri))
  const verificationSession = readJson(join(BUNDLE, manifest.verificationBuild.session.uri))

  assert.equal(runtime.rawInteractionLogSha256, undefined, "ambiguous raw interaction log field removed")
  assert.equal(runtime.interactionLogSha256, sha256Raw(join(BUNDLE, "interaction-log.json")), "runtime interaction log byte hash")
  assert.equal(runtime.interactionLogSha256, manifest.interactionEvidence.sha256, "runtime and manifest interaction log hash")

  const bindings = [
    ["captureBuildSession", manifest.capture.buildSession, captureSession, manifest.capture.build],
    ["verificationBuildSession", manifest.verificationBuild.session, verificationSession, manifest.verificationBuild]
  ]
  for (const [name, ref, session, build] of bindings) {
    const binding = runtime.buildBindings?.[name]
    assert.ok(binding, `${name} runtime binding missing`)
    assert.equal(binding.uri, ref.uri, `${name} URI`)
    assert.equal(binding.sha256, ref.sha256, `${name} session hash`)
    assert.equal(binding.commit, session.commit, `${name} commit`)
    assert.equal(binding.tree, session.tree, `${name} tree`)
    assert.equal(binding.dirty, session.dirty, `${name} dirty flag`)
    assert.equal(binding.sourceSha256, session.sourceSha256, `${name} source fingerprint`)
    assert.equal(binding.designSha256, session.designSha256, `${name} design fingerprint`)
    assert.equal(binding.distSha256, session.distSha256, `${name} dist fingerprint`)
    assert.equal(binding.startedAt, session.startedAt, `${name} start`)
    assert.equal(binding.completedAt, session.completedAt, `${name} completion`)
    assert.equal(binding.command, session.command, `${name} command`)
    assert.equal(binding.commit, build.commit, `${name} manifest commit`)
    assert.equal(binding.tree, build.tree, `${name} manifest tree`)
    assert.equal(binding.sourceSha256, build.sourceSha256, `${name} manifest source fingerprint`)
    assert.equal(binding.designSha256, build.designSourceSha256, `${name} manifest design fingerprint`)
    assert.equal(binding.distSha256, build.sha256, `${name} manifest dist fingerprint`)
  }
  assert.equal(runtime.buildBindings.captureBuildSession.distSha256, runtime.buildBindings.verificationBuildSession.distSha256, "capture and verification dist fingerprints")
  assert.ok(Date.parse(captureSession.completedAt) <= Date.parse(runtime.generatedAt), "runtime checks follow capture build")
  assert.ok(Date.parse(runtime.generatedAt) <= Date.parse(verificationSession.startedAt), "verification rebuild follows runtime checks")

  const runtimeClicks = new Map(runtime.clickEvidence.map((item) => [item.scenario, item]))
  assert.deepEqual([...runtimeClicks.keys()].sort(), [...REQUIRED_SCENARIOS].sort(), "runtime click scenarios")
  for (const step of log.steps) {
    const evidence = runtimeClicks.get(step.scenario)
    assert.ok(evidence, `${step.scenario} runtime click evidence missing`)
    assert.deepEqual(evidence.clicked, step.observed.clicked, `${step.scenario} clicked evidence`)
    assert.equal(evidence.route, step.observed.route, `${step.scenario} clicked route`)
  }
})

test("A12 interaction chronology is self-consistent", () => {
  const log = readJson(join(BUNDLE, "interaction-log.json"))
  const reviewer = readJson(join(BUNDLE, "reviewer.json"))
  const steps = new Map(log.steps.map((step) => [step.scenario, step]))
  assert.deepEqual([...steps.keys()].sort(), [...REQUIRED_SCENARIOS].sort())

  let previousCompletedAt = 0
  for (const step of log.steps) {
    const startedAt = Date.parse(step.startedAt)
    const completedAt = Date.parse(step.completedAt)
    assert.ok(Number.isFinite(startedAt) && Number.isFinite(completedAt), `${step.scenario} timestamps`)
    assert.ok(startedAt <= completedAt, `${step.scenario} start/end order`)
    assert.ok(startedAt >= previousCompletedAt, `${step.scenario} overlaps previous step`)
    previousCompletedAt = completedAt
    for (const item of [
      ...(step.requests || []),
      ...(step.modals || []),
      ...(step.switchTabs || [])
    ]) {
      const timestamp = Date.parse(item.timestamp)
      assert.ok(timestamp >= startedAt && timestamp <= completedAt, `${step.scenario} event outside step`)
    }
    const review = reviewer.scenarios.find((item) => item.scenario === step.scenario)
    assert.ok(review, `${step.scenario} reviewer scenario missing`)
    assert.equal(review.timestamp, step.startedAt, `${step.scenario} reviewer start`)
    assert.equal(review.completedAt, step.completedAt, `${step.scenario} reviewer end`)
  }
})

test("A12 required interactions retain real input observations", () => {
  const log = readJson(join(BUNDLE, "interaction-log.json"))
  for (const scenario of REQUIRED_SCENARIOS) {
    const step = log.steps.find((item) => item.scenario === scenario)
    assert.ok(step, `${scenario} step missing`)
    const clicked = step.observed?.clicked
    assert.ok(clicked, `${scenario} clicked evidence missing`)
    assert.ok(Number.isFinite(clicked.x) && Number.isFinite(clicked.y), `${scenario} click coordinates`)
    assert.equal(typeof clicked.text, "string", `${scenario} click text`)
    assert.ok(clicked.text.length > 0, `${scenario} click text must not be empty`)
    assert.equal(clicked.timestamp, undefined, `${scenario} misleading click timestamp`)
    assert.equal(clicked.inputDispatchedAt, undefined, `${scenario} unrecorded input dispatch timestamp`)
    const observedAt = Date.parse(clicked.observedAt)
    assert.ok(Number.isFinite(observedAt), `${scenario} observedAt timestamp`)
    assert.ok(observedAt >= Date.parse(step.startedAt) && observedAt <= Date.parse(step.completedAt), `${scenario} observation outside step`)
  }
})

test("A12 native dialog inputs retain trusted click proof", () => {
  const manifest = readJson(join(BUNDLE, "manifest.json"))
  const log = readJson(join(BUNDLE, "interaction-log.json"))
  const verification = log.nativeInputVerification
  assert.equal(verification?.verdict, "PASS", "native input verification verdict")
  assert.deepEqual(verification.entries.map((item) => item.scenario).sort(), [
    "native-cancel",
    "native-confirm",
    "native-error",
    "native-navigation-error"
  ].sort(), "native input scenarios")
  const artifacts = new Map(manifest.artifacts.map((item) => [item.uri, item]))
  for (const entry of verification.entries) {
    const input = entry.input
    assert.ok(Date.parse(input.inputDispatchedAt) <= Date.parse(input.trustedEvent.timestamp), `${entry.scenario} dispatch precedes trusted event`)
    assert.ok(Date.parse(input.trustedEvent.timestamp) <= Date.parse(entry.completedAt), `${entry.scenario} trusted event inside capture`)
    assert.equal(input.trustedEvent.isTrusted, true, `${entry.scenario} trusted event`)
    assert.ok(Date.parse(entry.beforeArtifact.capturedAt) <= Date.parse(input.inputDispatchedAt), `${entry.scenario} before capture precedes input`)
    assert.ok(Date.parse(input.inputDispatchCompletedAt) <= Date.parse(entry.afterArtifact.capturedAt), `${entry.scenario} after capture follows input`)
    assert.match(input.method, /Input\.dispatchMouseEvent|SendInput/, `${entry.scenario} input method`)
    if (input.osInputAttempt.result === "dispatched") {
      assert.match(input.method, /SendInput/, `${entry.scenario} dispatched OS input method`)
    } else {
      assert.match(input.method, /Input\.dispatchMouseEvent/, `${entry.scenario} trusted CDP fallback method`)
    }
    for (const [kind, artifact] of [["before", entry.beforeArtifact], ["after", entry.afterArtifact]]) {
      const owned = artifacts.get(artifact.uri)
      assert.ok(owned, `${entry.scenario} ${kind} artifact missing from manifest`)
      assert.equal(owned.sha256, artifact.sha256, `${entry.scenario} ${kind} artifact hash`)
      assert.equal(owned.supplemental, true, `${entry.scenario} ${kind} artifact supplemental`)
      assertBytes(join(BUNDLE, artifact.uri), artifact.sha256, `${entry.scenario} ${kind} artifact`)
    }
  }
})

test("A12 navigation-error evidence uses the real hero identity", () => {
  const log = readJson(join(BUNDLE, "interaction-log.json"))
  const reviewer = readJson(join(BUNDLE, "reviewer.json"))
  const step = log.steps.find((item) => item.scenario === "navigation-error")
  const review = reviewer.scenarios.find((item) => item.scenario === "navigation-error")
  assert.ok(step && review)
  assert.equal(step.observed.heroBefore.name, "A12验证园-新")
  assert.equal(step.observed.heroAfter.name, "A12验证园-旧")
  assert.notEqual(step.observed.heroBefore.accentBackground, step.observed.heroAfter.accentBackground)
  assert.deepEqual(review.observed, step.observed)
})

test("A12 toolchain declaration matches the captured runtime", () => {
  const manifest = readJson(join(BUNDLE, "manifest.json"))
  const log = readJson(join(BUNDLE, "interaction-log.json"))
  const catalog = readFileSync(join(ROOT, "docs/tests/TEST_CATALOG.md"), "utf8")
  const kgsSection = catalog.slice(catalog.indexOf("### 多园手动切园 (KGS)"))
  assert.equal(manifest.capture.cdpPort, 9222)
  assert.equal(log.cdpPort, 9222)
  assert.match(manifest.capture.tool, /CDP/)
  assert.match(manifest.capture.tool, /Electron native-dialog DOM/)
  assert.equal(log.tool, manifest.capture.tool)
  assert.match(kgsSection, /CDP 9222/)
  assert.match(kgsSection, /Electron native-dialog DOM/)
  assert.doesNotMatch(kgsSection, /9222\/9420/)
  const kgs0002 = kgsSection.split("\n").find((line) => line.includes("TC-NEW-KGS-0002"))
  assert.ok(kgs0002, "KGS-0002 catalog row")
  assert.match(kgs0002, /\| Unit \|/, "KGS-0002 E2E claim downgraded to Unit")
  assert.match(kgs0002, /loading\/empty\/403 仅 Unit/, "KGS-0002 uncovered runtime states disclosed")
})

test("A12 园所切换不能替代 31-profile 的独立页面验收", () => {
  const a12 = readJson(join(BUNDLE, "manifest.json"))
  assert.ok(a12.limitations.includes("31-profile remains pending; profile screenshots are entry/return evidence only."))
  const lock = readJson(join(ROOT, "docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json"))
  const page = lock.pages["31-profile"]
  if (page.status === "pending") {
    // 首次登记为空，reopen 后保留当前指纹。两种情况都不能持有验收证据。
    if (page.codeSha256 !== null) {
      assert.equal(page.route, "pages/profile/index")
      const current = pageFingerprint(page.route)
      assert.equal(page.codeSha256, current.sha256)
      assert.equal(page.depsSha, current.depsSha)
    }
    assert.equal(page.reviewedAt, null)
    assert.ok(!page.evidence)
    return
  }

  assert.equal(page.status, "accepted")
  assert.match(page.reviewedAt, /^\d{4}-\d{2}-\d{2}$/)
  assert.match(page.codeSha256, /^[a-f0-9]{64}$/)
  assert.equal(page.evidence.manifest, "docs/design-evidence/parent/31-profile.json")
  const path = join(ROOT, page.evidence.manifest)
  assertBytes(path, page.evidence.sha256, "独立的个人页验收清单")
  const targets = readJson(path).targets
  assert.equal(targets.length, 1)
  const [target] = targets
  assert.equal(target.surface, "parent")
  assert.equal(target.targetType, "page")
  assert.equal(target.targetId, "31-profile")
  assert.equal(target.route, "pages/profile/index")
  assert.equal(target.source, "parent/src/pages/profile/index.vue")
  assert.equal(target.codeSha256, page.codeSha256)
  assert.equal(target.designSha256, page.designSha)
  const historical = new Set(a12.artifacts.map(item => item.sha256))
  for (const state of ["default", "switch-child"]) {
    const shot = target.screenshots.find(item => item.state === state)
    assert.ok(shot && !historical.has(shot.sha256), state)
    const review = target.reviews.find(item => item.state === state)
    assert.equal(review.screenshotSha256, shot.sha256)
    for (const key of ["reviewer", "semanticGate", "mcpVision"]) {
      assert.equal(review[key].verdict, "PASS", state + " " + key)
    }
    assert.ok(target.interactions.some(item => item.state === state && item.ok &&
      item.targetId === target.targetId && item.buildSha256 === target.build.sha256 &&
      item.screenshotSha256 === shot.sha256), state)
  }
})
