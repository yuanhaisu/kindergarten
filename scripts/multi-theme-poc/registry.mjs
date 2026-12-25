const kits = Object.freeze({
  'classic@1': Object.freeze({ home: 'ClassicHome', growth: 'GrowthFeed' }),
  'forest@1': Object.freeze({ home: 'ForestHome', growth: 'GrowthTimeline' })
})

export function presentation(id) {
  return typeof id === 'string' && Object.hasOwn(kits, id) ? kits[id] : null
}
