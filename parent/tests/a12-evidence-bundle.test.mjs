import test from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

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

  for (const ref of [
    manifest.capture.buildSession,
    manifest.reviewer,
    manifest.mcpVision,
    manifest.interactionEvidence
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

  for (const artifact of manifest.artifacts) {
    assertBytes(join(BUNDLE, artifact.uri), artifact.sha256, artifact.uri)
    const visionResult = vision.results.find((item) => item.file === artifact.uri)
    assert.ok(visionResult, `${artifact.uri} missing vision result`)
    assert.equal(visionResult.sha256, artifact.sha256, `${artifact.uri} vision hash`)
    assert.equal(visionResult.verdict, "PASS", `${artifact.uri} vision verdict`)
  }
  assert.equal(vision.results.length, manifest.artifacts.length, "vision must cover exactly the manifest artifacts")

  const reviewerArtifacts = reviewer.scenarios.map((item) => item.resultArtifact.uri).sort()
  assert.deepEqual(reviewerArtifacts, [...artifactUris].sort(), "reviewer must cover exactly the manifest artifacts")
  for (const scenario of reviewer.scenarios) {
    const artifact = manifest.artifacts.find((item) => item.uri === scenario.resultArtifact.uri)
    assert.ok(artifact, `${scenario.scenario} artifact missing from manifest`)
    assert.equal(scenario.resultArtifact.sha256, artifact.sha256, `${scenario.scenario} artifact hash`)
  }

  for (const [name, expected] of Object.entries(manifest.sourceHashes)) {
    assert.equal(sha256Canonical(join(ROOT, name)), expected, `${name} canonical source hash`)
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

test("A12 required interactions retain real click events", () => {
  const log = readJson(join(BUNDLE, "interaction-log.json"))
  for (const scenario of REQUIRED_SCENARIOS) {
    const step = log.steps.find((item) => item.scenario === scenario)
    assert.ok(step, `${scenario} step missing`)
    const clicked = step.observed?.clicked
    assert.ok(clicked, `${scenario} clicked evidence missing`)
    assert.ok(Number.isFinite(clicked.x) && Number.isFinite(clicked.y), `${scenario} click coordinates`)
    assert.equal(typeof clicked.text, "string", `${scenario} click text`)
    assert.ok(clicked.text.length > 0, `${scenario} click text must not be empty`)
    const clickedAt = Date.parse(clicked.timestamp)
    assert.ok(Number.isFinite(clickedAt), `${scenario} click timestamp`)
    assert.ok(clickedAt >= Date.parse(step.startedAt) && clickedAt <= Date.parse(step.completedAt), `${scenario} click outside step`)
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
})

test("A12 evidence does not accept 31-profile", () => {
  const lock = readJson(join(ROOT, "docs/design-previews/2026-11-13-parent-dna-opendesign/parent-dna.lock.json"))
  assert.equal(lock.pages["31-profile"].status, "pending")
  assert.equal(lock.pages["31-profile"].codeSha256, null)
  assert.equal(lock.pages["31-profile"].reviewedAt, null)
})
