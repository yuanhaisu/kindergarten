import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './export.mjs'
import { pinnedRun, verify } from './proof.mjs'

const names = (reference, candidate) => [...new Set([
  ...Object.keys(reference.frames), ...Object.keys(candidate.frames)
])].sort()

// Never resize or align the images. A changed environment needs a fresh review.
export function differences(reference, candidate, pixels) {
  assert.equal(reference.browser,candidate.browser,'browser version changed')
  assert.deepEqual(reference.environment,candidate.environment,'render environment changed')
  const changes=[]
  let exact=0
  for (const file of names(reference,candidate)) {
    const a=reference.frames[file], b=candidate.frames[file]
    if (!a || !b) {
      changes.push({file,reason:a?'removed':'added'})
      continue
    }
    const reasons=[]
    if (a.fixture!==b.fixture) reasons.push('fixture')
    const comparable = ({ready,...observed})=>JSON.stringify(observed)
    if (comparable(a.observed)!==comparable(b.observed)) reasons.push('observation')
    if (JSON.stringify(a.intents)!==JSON.stringify(b.intents)) reasons.push('interaction')
    let changedPixels=0
    if (a.sha!==b.sha) {
      changedPixels=pixels(file)
      if(changedPixels) reasons.push('pixels')
    }
    if (reasons.length) changes.push({file,reason:reasons.join('+'),changedPixels})
    else exact++
  }
  return {scope:'offline-only',sameInputs:reference.inputs===candidate.inputs,exact,changes}
}

export function compare(previous, current) {
  const a=pinnedRun(previous.dir,previous.digest)
  const b=verify(current.dir,current.digest)
  assert.notEqual(previous.digest,current.digest,'recapture independently')
  assert.notEqual(a.run,b.run,'run reused')
  return differences(a,b,file=>{
    const [before,after]=[previous,current].map(r=>PNG.sync.read(readFileSync(join(r.dir,'shots',file))))
    assert.equal(before.width,after.width)
    assert.equal(before.height,after.height)
    let count=0
    for(let i=0;i<before.data.length;i+=4) {
      if(before.data.readUInt32LE(i)!==after.data.readUInt32LE(i)) count++
    }
    return count
  })
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const args=process.argv.slice(2)
  assert([2,4].includes(args.length),'run digest [candidate candidateDigest]')
  function entry(name,digest) {
    assert(/^[A-Za-z0-9][-a-zA-Z0-9_]{0,63}$/.test(name))
    return {dir:join(root,'_verify','themes-'+name),digest}
  }
  const previous=entry(args[0],args[1])
  if (args.length===2) {
    const report=verify(previous.dir,previous.digest)
    console.log('Current offline frames verified:',Object.keys(report.frames).length)
  } else {
    const result=compare(previous,entry(args[2],args[3]))
    console.log(JSON.stringify(result,null,2))
    if (result.changes.length || !result.sameInputs) process.exitCode=1
  }
}
