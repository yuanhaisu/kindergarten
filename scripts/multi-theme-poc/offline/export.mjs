import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, readdirSync, realpathSync, lstatSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { pressures, tokenSheet } from './brand.mjs'
import { matrix, label, shortcuts, titles, tabs } from './specimens.mjs'
import { render } from './views.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const root = resolve(here,'../../..')
export const sha = value => createHash('sha256').update(value).digest('hex')
export const fileHash = path => sha(readFileSync(path))
export const canonical = value => sha(JSON.stringify(value))

export function folder(name) {
  assert(typeof name==='string' && /^[A-Za-z0-9][-a-zA-Z0-9_]{0,63}$/.test(name), 'use a fresh run name')
  const base = join(root,'_verify')
  mkdirSync(base,{recursive:true})
  assert.equal(realpathSync(base),base)
  const target = join(base,'themes-'+name)
  mkdirSync(target)
  return target
}

export function hashes(dir) {
  const map = {}
  for (const entry of readdirSync(dir,{recursive:true}).sort()) {
    const file = join(dir,entry)
    const st = lstatSync(file)
    assert(!st.isSymbolicLink(),'links not allowed')
    if (st.isFile()) map[entry.replaceAll('\\','/')]=fileHash(file)
  }
  return map
}

export function sources() {
  const names = ['package-lock.json','shared-design-tokens/tokens.json','parent/src/utils/kindergartenBrand.mjs',
    'scripts/multi-theme-poc/registry.mjs',
    'scripts/dna-run/fixtures/flowers.png','scripts/dna-run/fixtures/snowman.png',
    ...shortcuts.map(([key])=>'parent/src/static/icons/dna-home/icon-'+key+'.svg'),
    ...tabs.map(([key])=>'parent/src/static/icons/dna/pine/icon-'+key+'.svg'),
    'docs/design-previews/2026-11-13-parent-dna-opendesign/_shared/lib/cdp.mjs']
  const scripts = Object.fromEntries(Object.entries(hashes(here)).filter(([file])=>/\.(?:m?js|css)$/.test(file)))
  return {scripts, inputs:Object.fromEntries(names.map(path=>[path,fileHash(join(root,path))]))}
}

function gallery(list) {
  const nav=Object.entries(pressures).map(([key,[title]])=>`<option value="${key}">${key} · ${title}</option>`).join('')
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'">
<title>家长端 · 离线设计对照</title><link rel="stylesheet" href="tokens.css">
<style>
body{background:var(--soft);color:var(--ink);font:var(--type-md)/1.6 var(--font-base);margin:0 auto;padding:var(--space-2xl);max-width:1280px}
h1{font:var(--type-h1) var(--font-serif);margin:0 0 var(--space-md)}p{color:var(--body)}
select{color:inherit;background:var(--surface);font:inherit;min-height:44px;border:1px solid var(--leaf);padding:0 var(--space-md);border-radius:var(--radius-lg);max-width:100%}
main,form{display:flex;gap:var(--space-xl);flex-wrap:wrap}section{width:min(390px,100%)}iframe{display:block;width:100%;height:844px;border:0}a{color:inherit}h2{font:var(--type-2xl) var(--font-serif)}
</style><h1>家长端 · 两种布局与品牌对照</h1>
<p>虚构样本，未接入小程序。筛选和照片可在本地查看，其余按钮只显示操作意图。选择标题可单独打开页面。</p>
<form><select id="page" aria-label="页面"><option value="home">首页</option><option value="growth">成长时光</option></select>
<select id="state" aria-label="样本">${nav}</select>
<label><input id="blind" type="checkbox">遮住园名、标志和品牌色，比较布局</label></form><main></main>
<template>${list.map(f=>`<section data-page="${f.page}" data-state="${f.state}"><h2><a href="${label(f)}.html">${f.key} · ${titles[f.key]}</a></h2></section>`).join('')}</template>
<script src="gallery.js"></script></html>`
}

export function build(out) {
  const dir = join(out,'site')
  mkdirSync(dir)
  mkdirSync(join(dir,'assets'))
  const save=(name,data)=>writeFileSync(join(dir,name),data,{flag:'wx'})
  const list = matrix()
  for (const name of ['specimen.css','intent.js','gallery.js']) save(name,readFileSync(join(here,name)))
  save('tokens.css',tokenSheet())
  save('index.html',gallery(list))
  for (const f of list) save(label(f)+'.html',render(f))
  for (const [key] of [...shortcuts,...tabs]) {
    const path=shortcuts.some(([k])=>k===key)?'dna-home':'dna/pine'
    const file=join(root,'parent/src/static/icons',path,'icon-'+key+'.svg')
    save('assets/'+key+'.svg',readFileSync(file))
  }
  save('assets/flowers.png',readFileSync(join(root,'scripts/dna-run/fixtures/flowers.png')))
  save('assets/snowman.png',readFileSync(join(root,'scripts/dna-run/fixtures/snowman.png')))
  return {dir, list, files:hashes(dir)}
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const {dir,list} = build(folder(process.argv[2]))
  console.log(list.length+' offline specimens',join(dir,'index.html'))
}
