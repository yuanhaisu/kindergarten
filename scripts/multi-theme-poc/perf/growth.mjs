// Only applied to the disposable growth page. Marks are relative to its onShow.
// Attach each completion to its own ticket; never add the two parallel waits.
export const growthPatches = [
  ['    await loadEntitlements(true)', `    const stamp = key => {
      if (labTicket?.seq === labId && labTicket.start) {
        labTicket[key] = Date.now() - labTicket.start
      }
    }
    stamp('login')
    await loadEntitlements(true)`],
  ['    if (!hasModule("growth"))', `    stamp('rights')
    if (!hasModule("growth"))`],
  ['    const [overviewRes, feedRes] = await Promise.all([', `    const done = key => result => {
      stamp(key)
      return result
    }
    stamp('pair')
    const [overviewRes, feedRes] = await Promise.all([`],
  ['      fetchParentHomeOverview(sid),', "      fetchParentHomeOverview(sid).then(done('overview')),"],
  [`      fetchGrowthFeed({ page: 1, page_size: PAGE_SIZE, student_id: sid || undefined })
    ])`, `      fetchGrowthFeed({ page: 1, page_size: PAGE_SIZE, student_id: sid || undefined }).then(done('feed'))
    ])
    stamp('joined')`],
  [' labTick(()=>wx.nextTick(()=>{', ` labTick(()=>{
  const vue = Date.now() - t.start
  wx.nextTick(()=>{
  const wxTick = Date.now() - t.start`],
  [`   labRows.value=[line(167,Math.min(65535,start),elapsed),line(184,ready,tap)]
  }).exec()
 }))`, `   const marks = [t.login,t.rights,t.pair,t.overview,t.feed,t.joined,vue,wxTick]
   if (!marks.every(v => Number.isInteger(v) && v >= 0 && v <= elapsed)) return
   labRows.value=[
    line(167,Math.min(65535,start),elapsed),line(184,ready,tap),
    line(193,t.login,t.rights),line(194,t.pair,t.overview),
    line(195,t.feed,t.joined),line(196,vue,wxTick)
   ]
  }).exec()
  })
 })`],
  ['display:flex;height:12px;width:100vw','display:flex;height:6px;width:100vw'],
  ['width:1.5625vw;height:12px','width:1.5625vw;height:6px']
]
