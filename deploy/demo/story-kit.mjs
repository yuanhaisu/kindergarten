// Node 22. The draft selects fictional role cards. No free text, uploaded
// media, product configuration or application data enters this rehearsal.
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cards = {
  书脊上的月亮: {
    age: '中班',
    observation: '孩子记得封面上的月亮，书放回一排书里，却怎么也找不到了。把手指沿着书脊移过去，终于摸到一枚小小的弯月。',
    invitation: '合上两本绘本，只露出书脊，请孩子带你找一本。你靠什么认出来的？',
    family: '我猜是最厚的那本。孩子把两本并在一起，指给我看，只有一本的月亮旁边有颗星。',
    reply: '原来你连月亮旁边的小星星也看见了。如果我只记得那颗星，可以怎么找到这本书？',
    followup: '把两本带月亮的书放在一起，听听孩子给第一次找书的伙伴补充了什么线索。'
  },
  还差一个转弯: {
    age: '中班',
    observation: '小纸船沿地垫边走，拐过椅子就迷路了。孩子画了一个大箭头，又跑到对面看了看，把箭头转了半圈。',
    invitation: '用两本合上的书摆一道弯，请孩子用手势带你绕过去。',
    family: '我走反了。孩子跑到我旁边，和我朝同一个方向站好，再伸手指路。',
    reply: '你换了一个位置，我就看懂了。要是手里还捧着小纸船，你想留下什么记号？',
    followup: '给另一组留一张小地图，留意读图人在哪儿停下来，请画图的人先听完再改。'
  },
  小兔借座: {
    age: '小班',
    observation: '两只玩偶都想坐窗边。孩子抱着小兔等了一会儿，把自己的软垫挪到小熊旁边，轻轻拍了拍空出来的地方。',
    invitation: '请孩子替两只玩偶安排听故事的位置。等一等，看看孩子先做什么。',
    family: '小兔被放在了垫子外面。原来它想先看看，小朋友给它留着位置呢。',
    reply: '你给小兔留了选择的时间。下回小兔想进来时，我们怎么知道呢？',
    followup: '再读一页，让玩偶做个点头或伸手的动作，看看孩子会怎样邀请它。'
  },
  给袜子找朋友: {
    age: '小班',
    observation: '一只带圆点的袜子和一只带条纹的袜子挨在一起。孩子说它们都是蓝的，又把两只袜口拉齐，发现一只高一只矮。',
    invitation: '把几只干净的袜子摊开，请孩子挑出想放在一起的两只。先听理由。',
    family: '我以为孩子要选相同颜色，结果两只脚跟上都有一只小猫。',
    reply: '那两只小猫藏得真巧。能带我看看你从哪儿开始找的吗？',
    followup: '换一组布片，让孩子给伙伴演示找朋友的方法，听听第二种分法。'
  },
  影子走了几步: {
    age: '大班',
    observation: '两幅窗边纸屋的画上，影子一长一短。两组都说自己描得很准。孩子们把画叠到一起，发现连纸屋的位置也没重合。',
    invitation: '在桌上选一件有影子的物品，给它的位置做记号。再观察时，你会先核对哪一处？',
    family: '画完影子我挪开了杯子。孩子叫我等等，沿着杯底又画了一圈，说这样才能放回去。',
    reply: '这一圈帮大家记住了杯子站在哪里。下次再比影子，我们还要记下什么？',
    followup: '把描影子的纸交给另一组，试着还原纸屋的位置，再讨论哪些变化现在还说不准。'
  },
  听得懂的说明书: {
    age: '大班',
    observation: '按图搭出来的两座小屋，一座门在左边，一座门在右边。孩子们翻来覆去读图，才发现图上没有画从哪边看。',
    invitation: '请孩子用几块大积木搭一座小屋。你背对小屋听孩子说，再试着搭一次。',
    family: '孩子说把长积木放上去。我竖着放了，孩子补了一句，像屋顶那样躺下来。',
    reply: '加上屋顶这个比方，我就知道怎么放了。要是只能画图，你会怎样表示躺下来？',
    followup: '让没参与搭建的伙伴试读说明书，把最需要解释的那一步单独画大。'
  }
}

function draft(scope) {
  const key = code => scope + '-' + code
  return {
    kind: '内部虚构试讲', scope, version: 1,
    classes: ['中班', '小班', '大班'].map((age, i) => ({
      key: key('C0' + (i + 1)), age, teacher: key('T0' + (i + 1))
    })),
    families: ['C01', 'C02', 'C02', 'C03'].map((group, i) => ({
      child: key('K0' + (i + 1)), guardian: key('P0' + (i + 1)), group: key(group)
    })),
    sources: ['书脊上的月亮', '小兔借座', '影子走了几步'].map((card, i) => ({
      key: key('S0' + (i + 1)), origin: '原创虚构脚本', card
    })),
    events: [['K01'], ['K02', 'K03'], ['K04']].map((children, i) => ({
      key: key('E0' + (i + 1)), source: key('S0' + (i + 1)), teacher: key('T0' + (i + 1)),
      child: key(children[0]), guardian: key(children[0].replace('K', 'P')),
      cast: children.map(key), recipients: children.map(key)
    }))
  }
}

function inspect(kit, scope) {
  const gaps = []
  const issue = message => gaps.push(message)
  function fields(item, names, label) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      issue(label + ' 应为对象')
      return false
    }
    if (Object.keys(item).some(name => !names.includes(name))) issue(label + ' 含非模板字段')
    for (const name of names) if (!Object.hasOwn(item, name)) issue(label + ' 缺少 ' + name)
    return true
  }
  if (!fields(kit, ['kind', 'scope', 'version', 'classes', 'families', 'sources', 'events'], '草稿')) return { gaps }
  if (kit.kind !== '内部虚构试讲' || kit.scope !== scope) issue('草稿归属不符')
  if (!Number.isInteger(kit.version) || kit.version < 1 || kit.version > 9999) issue('version 应为 1 至 9999 的整数')
  const registry = new Map()
  function register(key, prefix, row, label) {
    if (typeof key !== 'string' || !new RegExp('^' + scope + '-' + prefix + '(?:0[1-9]|[1-9][0-9])$').test(key)) {
      issue(label + ' 需要本园 ' + prefix + ' 编号')
    } else if (registry.has(key)) issue(label + ' 编号重复')
    else registry.set(key, row)
  }
  function rows(name, names, visit) {
    const list = kit[name]
    if (!Array.isArray(list) || !list.length || list.length > 99) return issue(name + ' 需要 1 至 99 条记录')
    list.forEach((row, i) => {
      const label = name + '[' + i + ']'
      if (fields(row, names, label)) visit(row, label)
    })
  }
  rows('classes', ['key', 'age', 'teacher'], (row, label) => {
    register(row.key, 'C', row, label)
    register(row.teacher, 'T', row, label)
    if (!['小班', '中班', '大班'].includes(row.age)) issue(label + ' 缺少有效年龄段')
  })
  rows('families', ['child', 'guardian', 'group'], (row, label) => {
    register(row.child, 'K', row, label)
    register(row.guardian, 'P', row, label)
    if (registry.get(row.group)?.key !== row.group || !row.group) issue(label + ' 班级未登记')
  })
  rows('sources', ['key', 'origin', 'card'], (row, label) => {
    register(row.key, 'S', row, label)
    if (row.origin !== '原创虚构脚本' || typeof row.card !== 'string' || !Object.hasOwn(cards, row.card)) issue(label + ' 请选已登记的原创虚构卡')
  })
  const scenes = []
  rows('events', ['key', 'source', 'teacher', 'child', 'guardian', 'cast', 'recipients'], (e, label) => {
    register(e.key, 'E', e, label)
    const source = registry.get(e.source)
    const family = registry.get(e.child)
    const group = registry.get(family?.group)
    if (typeof source?.card !== 'string' || !Object.hasOwn(cards, source.card)) return issue(label + ' 缺少本园故事来源')
    if (!family || e.child !== family.child || e.guardian !== family.guardian) return issue(label + ' 幼儿与监护人不匹配')
    if (!group || group.teacher !== e.teacher) return issue(label + ' 教师不属于该班')
    if (cards[source.card]?.age !== group.age) return issue(label + ' 情景卡年龄与班级不符')
    const children = e.cast
    const recipients = e.recipients
    if (![children, recipients].every(list => Array.isArray(list) && list.includes(e.child) &&
      new Set(list).size === list.length && list.every(id => {
        const member = registry.get(id)
        return member?.child === id && member.group === group.key
      })) || children.length !== recipients.length || children.some(id => !recipients.includes(id))) {
      return issue(label + ' 出镜和接收幼儿须为同一组本班幼儿，含主角，不可漏选或重复')
    }
    scenes.push({ ...e, group, title: source.card, ...cards[source.card] })
  })
  if (!gaps.length) {
    const cast = new Set(scenes.flatMap(scene => scene.cast))
    kit.classes.forEach((group, i) => { if (!scenes.some(s => s.group === group)) issue('classes[' + i + '] 尚未安排事件') })
    kit.families.forEach((family, i) => { if (!cast.has(family.child)) issue('families[' + i + '] 尚未参与事件') })
    kit.sources.forEach((source, i) => { if (!scenes.some(s => s.source === source.key)) issue('sources[' + i + '] 尚未引用') })
  }
  return { gaps, scenes }
}

function guide(kit, scenes) {
  const first = scenes[0]
  const lines = [
    '# 合成园 ' + kit.scope + ' · 内部试讲第 ' + kit.version + ' 版',
    '全程为虚构口述练习。只用纸笔，不登录、不发送、不计入任何园所数据。主持人保管全文，分别请同伴演教师、家长和园长。人数不足时分轮换角。',
    '## 3 分钟 · 谁还在等老师',
    '0–1 分钟，念第一张「' + first.title + '」的班级观察。停下来问，孩子遇到了什么难题？请听众说出一个看得见的动作。',
    '1–2 分钟，家长单独给教师读家庭发现。主持人念出班级和教师编号，给园长一张纸，只写班级编号和「待回应 1」。请园长决定要找哪位老师。',
    '2–3 分钟，请老师先复述孩子的做法，再提一个还可以试的问题。听听家长能否说出下一步。',
    '## 10 分钟 · 把回应送回家庭',
    '先走 3 分钟路线。3–5 分钟，教师读家庭邀请，家长用自己的话复述任务。若家长说不出怎么参与，删去一句抽象的要求。',
    '5–8 分钟，比较刚才的回答和卡片里的教师回应。圈出一句只有读过这户反馈才能说出的话，重写一句泛泛的表扬。',
    '8–10 分钟，家长复述建议。园长在纸上把待回应从 1 改为 0，提交仍为 1。家长的原话不交给园长。',
    '## 30 分钟 · 看见下一次尝试',
    '先走 10 分钟路线。10–16 分钟，教师和家长换角，选另一张卡或重演原卡。把教师跟进演一遍，让旁观者描述孩子改变了什么。',
    '16–22 分钟，按卡片核对画面和接收范围。遇到合影，逐一念完出镜编号，各家庭只练自己的对话。请观察者指出哪些内容不能公开。',
    '22–27 分钟，换一位同伴当园长。只读班级和待回应总数，让他提出一个既能帮助老师、又不索取家庭原文的问题。',
    '27–30 分钟，记下一条可改进的邀请与一项需另行核实的功能。收回角色卡，重置纸面计数。没有据此完成手机、品牌或权限验收。',
    '## 角色卡 · 主持人分段读给对应角色'
  ]
  for (const s of scenes) {
    lines.push(
      '### ' + s.key + ' · ' + s.title + '（' + s.age + '）',
      [s.group.key, '教师 ' + s.teacher, '幼儿 ' + s.child, '监护人 ' + s.guardian].join(' · '),
      '**班级观察**　' + s.observation,
      '**家庭邀请**　' + s.invitation,
      '**家庭发现**　' + s.family,
      '**教师回应**　' + s.reply,
      '**下一次观察**　' + s.followup,
      '脚本 ' + s.source + '。拟出镜幼儿 ' + s.cast.join('、') + '。拟接收幼儿 ' + s.recipients.join('、') +
        (s.cast.length > 1 ? '。合影只作内部讨论，不作为家庭单人图。' : '。单人场景仍须另验教师点名与接收权限。')
    )
  }
  return lines.join('\n\n') + '\n'
}

function run([action, scope, ...rest]) {
  if (!['init', 'check', 'guide'].includes(action) || !/^[a-z]{2,16}$/.test(scope ?? '') ||
      /^(con|prn|aux|nul)$/.test(scope) || rest.length) {
    throw new Error('用法 node deploy/demo/story-kit.mjs init|check|guide sprout，代号只用 2 至 16 位小写字母，不含真实名称')
  }
  let dir = realpathSync(fileURLToPath(new URL('../../', import.meta.url)))
  for (const part of ['_verify', 'story-kits', scope]) {
    dir = join(dir, part)
    if (action === 'init') {
      try { mkdirSync(dir, { mode: 0o700 }) }
      catch (err) { if (err.code !== 'EEXIST' || part === scope) throw err }
    }
    if (!lstatSync(dir).isDirectory() || realpathSync(dir) !== dir) throw new Error('拒绝目录链接或路径错配')
  }
  const file = join(dir, 'draft.json')
  const location = '_verify/story-kits/' + scope + '/'
  const options = { flag: 'wx', mode: 0o600 }
  if (action === 'init') {
    writeFileSync(file, JSON.stringify(draft(scope), null, 2) + '\n', options)
    console.log(location + 'draft.json 已创建。只改虚构关系和选卡，不填姓名、联系方式、账号或图片。')
    console.log(Object.entries(cards).map(([name, card]) => card.age + ' · ' + name).join('\n'))
    return
  }
  const info = lstatSync(file)
  if (!info.isFile() || info.nlink !== 1 || info.size > 128 * 1024) throw new Error('草稿必须是本园独立 JSON 文件，最大 128 KiB')
  const raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const kit = JSON.parse(raw)
  const { gaps, scenes } = inspect(kit, scope)
  // JSON.parse silently drops earlier duplicates. No approved value contains
  // a colon, so any extra separators indicate hidden fields in a valid draft.
  if (!gaps.length && raw.split(':').length !== JSON.stringify(kit).split(':').length) gaps.push('草稿中有重复字段')
  if (gaps.length) throw new Error('草稿未通过，共 ' + gaps.length + ' 处待核对\n' + gaps.slice(0, 12).join('\n'))
  console.log('仅内部虚构试讲。班级 %d，教师 %d，幼儿 %d，监护人 %d，来源 %d，事件 %d，合影脚本 %d，缺项 0。',
    kit.classes.length, kit.classes.length, kit.families.length, kit.families.length, kit.sources.length, scenes.length, scenes.filter(s => s.cast.length > 1).length)
  if (action === 'guide') {
    const name = 'guide-v' + kit.version + '.md'
    writeFileSync(join(dir, name), guide(kit, scenes), options)
    console.log(location + name + ' 已生成。编辑草稿后递增 version，再检查并生成新版本。')
  }
}

try {
  run(process.argv.slice(2))
} catch (err) {
  if (err.code === 'EEXIST') console.error('园目录或该版手册已存在。请换代号或在原草稿中递增 version。')
  else if (err instanceof SyntaxError || err.code) console.error('请检查虚构草稿的格式、目录或权限。未覆盖原件。')
  else console.error(err.message)
  process.exitCode = 1
}
