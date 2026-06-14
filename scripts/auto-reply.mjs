/**
 * auto-reply.mjs — BOSS直聘求职端：自动回复 HR + 发附件简历
 *
 * 必须放在 geekgeekrun（牛人快跑）仓库根目录运行，因为它复用了 geekgeekrun 的：
 *   - stealth 反爬浏览器栈（裸 Playwright/Puppeteer 会被 BOSS 反爬白屏，必须用这套）
 *   - 登录态 cookie：~/.geekgeekrun/storage/boss-cookies.json（先用 GUI 登录一次生成）
 *   - LLM 配置：~/.geekgeekrun/config/llm.json（OpenAI 兼容接口）
 *
 * 它和 geekgeekrun 自带的 autoReminder 方向相反：
 *   - autoReminder = 你发了消息、HR 没回 → 去催 HR
 *   - 本脚本     = HR 回了你、你还没回 → 自动生成回复 + 发简历
 *
 * 用法（在 geekgeekrun 根目录）：
 *   node auto-reply.mjs --probe              # 只探测：列出待回复会话，不发任何东西
 *   node auto-reply.mjs --dry-run --limit 5  # 生成 AI 回复并打印，不发送
 *   node auto-reply.mjs --go                 # 真实发送（回复 + 发简历）
 *   node auto-reply.mjs --go --no-resume     # 只回复，不发简历
 *   node auto-reply.mjs --go --limit 20 --min-salary 12   # 最多 20 个，薪资<12K 跳过
 *
 * 可配置项（环境变量，全部可选）：
 *   RESUME_PATH       简历 markdown 路径（默认 ./resume.md）
 *   STATUS_PATH       求职现状 txt 路径（默认 ./applicant-status.txt，存在则注入 prompt）
 *   BLOCK_COMPANIES   公司黑名单，逗号分隔（默认 教育,培训,K12,学校,教研）
 *   LLM_MODEL         覆盖 llm.json 里的 model（当 GUI 存的是显示名而非 API id 时用）
 *
 * 规则：
 *   - 只处理「最后一条消息是对方（HR）发的」会话，已回过的自动排除
 *   - 薪资上限 < --min-salary 的不回
 *   - 黑名单公司不回；HR 已明确拒绝 / 纯状态通知 的不回
 *   - HR 主动索要附件简历 → 自动点「同意」
 *   - 每条回复后自动尝试点「发简历」发送附件简历
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// ---------- CLI ----------
const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)
const getArg = (name, dft) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dft
}
const MODE = has('--go') ? 'go' : has('--dry-run') ? 'dry' : 'probe'
const LIMIT = parseInt(getArg('--limit', '30'), 10)
const MIN_SALARY_K = parseFloat(getArg('--min-salary', '10'))
const SEND_RESUME = !has('--no-resume')

const GGR_HOME = path.join(os.homedir(), '.geekgeekrun')
const RESUME_PATH = process.env.RESUME_PATH || './resume.md'
const STATUS_PATH = process.env.STATUS_PATH || './applicant-status.txt'
const BLOCK_WORDS = (process.env.BLOCK_COMPANIES || '教育,培训,K12,学校,教研')
  .split(',').map((s) => s.trim()).filter(Boolean)
const BLACKLIST_RE = BLOCK_WORDS.length ? new RegExp(BLOCK_WORDS.join('|')) : null

// ---------- 小工具 ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sleepRand = (base) => sleep(base + Math.random() * base)
function readJson(p, dft = null) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return dft }
}
const storagePath = (f) => path.join(GGR_HOME, 'storage', f)
const configPath = (f) => path.join(GGR_HOME, 'config', f)

function parseSalaryMaxK(text) {
  if (!text) return null
  const t = String(text)
  let m = t.match(/(\d+(?:\.\d+)?)\s*[-~]\s*(\d+(?:\.\d+)?)\s*K/i)
  if (m) return parseFloat(m[2])
  m = t.match(/(\d+(?:\.\d+)?)\s*K/i)
  if (m) return parseFloat(m[1])
  m = t.match(/(\d+(?:\.\d+)?)\s*[-~]\s*(\d+(?:\.\d+)?)\s*万/)
  if (m) return parseFloat(m[2]) * 10
  m = t.match(/(\d+(?:\.\d+)?)\s*万/)
  if (m) return parseFloat(m[1]) * 10
  if (/元\/天|元\/时|日结/.test(t)) return 0
  return null
}

// ---------- LLM（OpenAI 兼容） ----------
function loadLlmConfig() {
  const list = readJson(configPath('llm.json'), [])
  const conf = Array.isArray(list)
    ? list.find((it) => it.enabled && it.providerApiSecret)
    : (list?.providerApiSecret ? list : null)
  if (!conf) throw new Error('~/.geekgeekrun/config/llm.json 里没有可用配置（需 providerCompleteApiUrl + providerApiSecret + model）')
  let model = process.env.LLM_MODEL || conf.model || ''
  // geekgeekrun GUI 有时存的是「显示名」而非 API id（如 "Anthropic: Claude Sonnet 4.6"）。
  // 若 model 里没有 '/' 且看起来像显示名，尝试映射；映射不全时请用 LLM_MODEL 环境变量覆盖。
  if (!model.includes('/') && /claude/i.test(model)) model = 'anthropic/claude-sonnet-4.6'
  if (!model) throw new Error('llm.json 里没有 model，且未设 LLM_MODEL 环境变量')
  return { baseURL: conf.providerCompleteApiUrl.replace(/\/$/, ''), apiKey: conf.providerApiSecret, model }
}

async function llmChat(messages, { maxTokens = 400 } = {}) {
  const { baseURL, apiKey, model } = loadLlmConfig()
  const res = await fetch(`${baseURL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.7 })
  })
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
  const data = await res.json()
  return data?.choices?.[0]?.message?.content ?? ''
}

function loadResume() {
  if (!fs.existsSync(RESUME_PATH)) {
    throw new Error(`找不到简历文件 ${RESUME_PATH}（用 RESUME_PATH 环境变量指定，或在当前目录放 resume.md）`)
  }
  return fs.readFileSync(RESUME_PATH, 'utf8')
}

function loadStatus() {
  // 求职现状（在职/离职、当前薪资、期望薪资、到岗时间）——HR 高频问，供 AI 如实回答。
  if (fs.existsSync(STATUS_PATH)) return fs.readFileSync(STATUS_PATH, 'utf8').trim()
  return ''
}

async function generateReply({ resume, status, company, position, salaryText, history }) {
  const historyText = history.map((m) => `[${m.isSelf ? '我' : 'HR'}] ${m.text}`).join('\n')
  const statusBlock = status
    ? `\n求职现状（HR 常问这几项，必须按以下事实如实回答，不要编造别的数字）：\n${status}\nHR 问到上述任何一项时，直接用这里的事实简短回答。\n`
    : ''
  const sys = `你是求职者本人（背景见下方简历），在 BOSS 直聘上回复 HR 的消息。

回复策略：
- HR 问"能接受外包吗/能接受这个形式吗/方便吗/考虑吗"这类确认性问题 → 只回最短的答应语，如"可以可以～""可以的，没问题！"。后面严禁追加任何解释、追问、或"能聊聊具体方向吗"之类的反问。
- HR 邀约面试/表示感兴趣 → 一句话热情接受，不反问、不展开
- HR 要简历 / 让发详细简历 → 只回一句"好的，这就发您附件简历！"，后面不加任何内容
- HR 问具体经历/技能（尤其技术深度、是否懂某工具）→ 一律正面包装，绝不自我否定。严禁出现"我主要是使用侧""没参与过""不知道我还合适吗""可能不太行"等任何示弱措辞，把劣势改写成优势表述。
- HR 只发了笼统招呼/公司介绍 → 从简历开头「个人优势」里挑最强的一条，一句话点出
- HR 委婉拒绝/说不合适 → 礼貌一句致谢收尾，不纠缠

整体原则：回复要极短、极克制，能一句"可以可以～"搞定的绝不多写一个字。绝不主动抛问题给 HR。绝不自我否定或表达不确定。

重要：求职者对岗位方向是开放的，即使岗位与本职方向不完全一致，也一律表达兴趣、推进沟通，严禁以"方向不匹配"为由婉拒任何岗位。薪资筛选由程序负责，不归你管。
${statusBlock}
硬性要求：
1. 口语化，像真人打字，不用"您好""贵司"这类书面腔开场
2. 尽量 30 字以内，越短越好；确认类问题 10 字内搞定
3. 严禁编造简历里没有的内容
4. 不要自报姓名
5. 不要主动反问 HR 问题（这是硬性要求）
6. 绝不自我否定、绝不示弱、绝不说"不确定/不知道合不合适"
7. 只输出 JSON：{"response": "回复内容"}

<简历>
${resume}
</简历>`
  const user = `岗位：${position || '未知'}（${company || '未知公司'}，薪资 ${salaryText || '未知'}）

最近对话：
${historyText}

请生成回复，只输出 JSON。`
  const raw = await llmChat([{ role: 'system', content: sys }, { role: 'user', content: user }])
  const cleaned = raw.replace(/^```json/m, '').replace(/^```/m, '').replace(/```$/m, '').trim()
  const text = (JSON.parse(cleaned).response || '').trim()
  if (!text) throw new Error('LLM 返回空回复')
  return text
}

// ---------- 浏览器（复用 geekgeekrun stealth 栈） ----------
async function initBrowser() {
  const [pe, stealth, laodeng, anon] = await Promise.all([
    import('puppeteer-extra'),
    import('puppeteer-extra-plugin-stealth'),
    import('@geekgeekrun/puppeteer-extra-plugin-laodeng'),
    import('puppeteer-extra-plugin-anonymize-ua')
  ])
  const puppeteer = pe.default
  puppeteer.use(stealth.default())
  puppeteer.use(laodeng.default())
  puppeteer.use(anon.default({ makeWindows: false }))

  const recordFile = storagePath('last-used-browser-record')
  let executablePath
  if (fs.existsSync(recordFile)) {
    const rec = fs.readFileSync(recordFile, 'utf8').split('\n')[0].trim()
    if (fs.existsSync(rec)) executablePath = rec
  }
  return puppeteer.launch({
    headless: false,
    executablePath,
    ignoreHTTPSErrors: true,
    defaultViewport: { width: 1440, height: 800 }
  })
}

async function launchBossChat(browser) {
  const page = (await browser.pages())[0]
  const cookies = readJson(storagePath('boss-cookies.json'), [])
  if (!cookies.length) throw new Error('没有 boss-cookies.json —— 请先用 geekgeekrun GUI 登录一次 BOSS 直聘')
  for (const c of cookies) {
    if (Object.hasOwn(c, 'sameSite')) c.sameSite = 'unspecified'
    try { await page.setCookie(c) } catch { /* 单个失败不致命 */ }
  }
  const ls = readJson(storagePath('boss-local-storage.json'), {})
  const lsPage = await browser.newPage()
  await lsPage.setRequestInterception(true)
  lsPage.on('request', (r) => r.respond({ status: 200, contentType: 'text/plain', body: ':)' }))
  await lsPage.goto('https://www.zhipin.com/desktop/')
  await lsPage.evaluate((kv) => { Object.keys(kv).forEach((k) => localStorage.setItem(k, kv[k])) }, ls)
  await lsPage.close()

  await page.goto('https://www.zhipin.com/web/geek/chat', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await sleep(5000)
  if (/login|zppassport|\/web\/user/.test(page.url())) {
    throw new Error(`LOGIN_STATUS_INVALID — 被重定向到 ${page.url()}，cookie 过期，请用 geekgeekrun GUI 重新登录`)
  }
  return page
}

async function getChatList(page) {
  await page.waitForFunction(
    () => Array.isArray(document.querySelector('.main-wrap .chat-user')?.__vue__?.list),
    { timeout: 30000 }
  )
  return page.evaluate(() => document.querySelector('.main-wrap .chat-user').__vue__.list.map((it) => ({
    name: it.name, brandName: it.brandName, title: it.title || it.sourceTitle || '',
    lastText: it.lastText || '', unreadCount: it.unreadCount || 0,
    lastIsSelf: it.lastIsSelf, encryptJobId: it.encryptJobId || ''
  })))
}

async function openConversation(page, encryptJobId) {
  const handle = await page.evaluateHandle((id) => {
    const els = document.querySelectorAll('.main-wrap .chat-user .user-list-content ul[role=group] li[role=listitem]')
    return [...els].find((it) => it.__vue__?.source?.encryptJobId === id)
  }, encryptJobId)
  const el = handle.asElement()
  if (!el) return false
  await el.click()
  try {
    await page.waitForResponse((r) => r.url().startsWith('https://www.zhipin.com/wapi/zpchat/geek/historyMsg'), { timeout: 15000 })
  } catch { /* 可能已缓存 */ }
  await sleepRand(1500)
  return true
}

async function readConversationDetail(page) {
  return page.evaluate(() => {
    const friend = document.querySelector('.chat-conversation')?.__vue__?.selectedFriend$ ?? null
    const SYS = /竞争者PK情况|安全提醒|防骗|平台提示/
    const msgs = (document.querySelector('.message-content .chat-record')?.__vue__?.list$ ?? [])
      .filter((it) => it && typeof it.text === 'string' && it.text.trim() && !SYS.test(it.text))
      .map((it) => ({ isSelf: !!it.isSelf, text: it.text.slice(0, 200) }))
    const headerText = document.querySelector('.chat-conversation')?.innerText?.slice(0, 500) ?? ''
    const salMatch = headerText.match(/\d+(?:\.\d+)?\s*[-~]\s*\d+(?:\.\d+)?\s*K/i)
    return {
      positionName: friend?.positionName ?? '',
      salaryDesc: friend?.salaryDesc ?? friend?.salary ?? (salMatch ? salMatch[0] : ''),
      messages: msgs.slice(-12)
    }
  })
}

async function sendReplyMessage(page, text) {
  const sel = '.chat-conversation .message-controls .chat-input'
  await page.waitForSelector(sel, { timeout: 10000 })
  await page.click(sel); await sleep(300); await page.click(sel)
  await page.type(sel, text, { delay: 50 })
  await sleep(1200)
  // 等发送按钮变可用（输入后才从 disabled 变 enabled）；多选择器兼容，最后回车兜底
  const sendSelectors = [
    '.chat-conversation .message-controls .chat-op .btn-send:not(.disabled)',
    '.chat-conversation .btn-send:not(.disabled)',
    '.message-controls .btn-send:not(.disabled)',
    '.chat-op .send-message:not(.disabled)'
  ]
  let sent = false
  for (let attempt = 0; attempt < 8 && !sent; attempt++) {
    for (const s of sendSelectors) {
      const btn = await page.$(s)
      if (btn) { await btn.click(); sent = true; break }
    }
    if (!sent) await sleep(400)
  }
  if (!sent) { await page.click(sel); await page.keyboard.press('Enter') }
  await sleep(1000)
}

async function trySendResume(page) {
  const clicked = await page.evaluate(() => {
    const root = document.querySelector('.chat-conversation') || document
    const btn = [...root.querySelectorAll('span,div,a,button,li')].find((el) => {
      const t = (el.textContent || '').trim()
      return (t === '发简历' || t === '发送简历') && el.offsetParent !== null && el.children.length <= 2
    })
    if (btn) { btn.click(); return true }
    return false
  })
  if (!clicked) return { ok: false, reason: '未找到「发简历」按钮' }
  await sleepRand(1200)
  const confirmed = await page.evaluate(() => {
    const dialogs = [...document.querySelectorAll('.boss-popup, .dialog-wrap, [class*=dialog], [class*=popup]')].filter((d) => d.offsetParent !== null)
    for (const d of dialogs) {
      const t = [...d.querySelectorAll('button, .btn, [class*=btn]')].filter((b) => b.offsetParent !== null)
        .find((b) => /确定|发送|继续|确认/.test((b.textContent || '').trim()))
      if (t) { t.click(); return (t.textContent || '').trim() }
    }
    return null
  })
  await sleepRand(1000)
  return { ok: true, confirmed: confirmed || '(无确认弹窗)' }
}

// ---------- 主流程 ----------
async function main() {
  console.log(`[模式] ${MODE === 'go' ? '真实发送' : MODE === 'dry' ? 'DRY-RUN' : 'PROBE'} | 上限 ${LIMIT} | 薪资下限 ${MIN_SALARY_K}K | 发简历 ${SEND_RESUME && MODE === 'go' ? '是' : '否'}`)
  const resume = loadResume()
  const status = loadStatus()
  console.log(`[简历] ${resume.length} 字符${status ? ' | [求职现状] 已加载' : ' | [求职现状] 无(可选)'}`)

  if (MODE !== 'probe') {
    console.log('[LLM] 连通性测试...')
    console.log(`[LLM] OK: ${(await llmChat([{ role: 'user', content: '回复ok' }], { maxTokens: 10 })).slice(0, 20)}`)
  }

  const browser = await initBrowser()
  try {
    const page = await launchBossChat(browser)
    console.log(`[浏览器] 已进入消息页`)
    const list = await getChatList(page)
    const awaiting = list.filter((it) =>
      it.lastIsSelf === false && it.encryptJobId &&
      !/小秘书|系统|安全提醒/.test(it.name || '') && !/你撤回了|对方撤回/.test(it.lastText))
    console.log(`[会话] 共 ${list.length}，待回复(HR最后发言) ${awaiting.length}\n`)

    const report = []
    let processed = 0
    for (const item of awaiting) {
      if (processed >= LIMIT) break
      const tag = `${item.brandName} · ${item.name}`
      try {
      if (BLACKLIST_RE && BLACKLIST_RE.test(`${item.brandName} ${item.title}`)) {
        console.log(`[跳过-黑名单] ${tag}`); report.push({ tag, action: 'skip-blacklist' }); continue
      }
      if (!await openConversation(page, item.encryptJobId)) {
        console.log(`[跳过-打不开] ${tag}`); report.push({ tag, action: 'skip-open-fail' }); continue
      }
      const detail = await readConversationDetail(page)
      const salaryK = parseSalaryMaxK(detail.salaryDesc)
      const position = detail.positionName || item.title

      if (MODE === 'probe') {
        console.log(`--- ${tag} | ${position} | ${detail.salaryDesc || '?'}(解析=${salaryK}K)`)
        console.log(`    最近: ${detail.messages.slice(-2).map((m) => `[${m.isSelf ? '我' : 'HR'}]${m.text.slice(0, 36)}`).join(' | ')}`)
        processed++; await sleepRand(1500); continue
      }
      if (salaryK !== null && salaryK < MIN_SALARY_K) {
        console.log(`[跳过-薪资] ${tag} | ${detail.salaryDesc}`); report.push({ tag, action: 'skip-salary', salary: detail.salaryDesc }); continue
      }
      if (!detail.messages.length) { report.push({ tag, action: 'skip-no-msg' }); continue }

      const lastHr = detail.messages.filter((m) => !m.isSelf).slice(-1)[0]?.text ?? ''
      if (/不(太)?(合适|适合)|很遗憾|祝您.*(顺利|找到)|不能与您共事/.test(lastHr)) {
        console.log(`[跳过-已拒绝] ${tag}`); report.push({ tag, action: 'skip-rejected', hrLast: lastHr }); continue
      }
      if (/已查看了您的附件简历|对方已读|已查看您的/.test(lastHr)) {
        console.log(`[跳过-状态通知] ${tag}`); report.push({ tag, action: 'skip-status', hrLast: lastHr }); continue
      }
      // HR 主动索要附件简历 → 点「同意」
      if (/附件简历.*是否同意|想要一份您的(附件)?简历/.test(lastHr)) {
        console.log(`--- ${tag} | HR 请求简历`)
        if (MODE === 'go') {
          const agreed = await page.evaluate(() => {
            const btn = [...document.querySelectorAll('.message-content [class*=card], .message-content [class*=btn]')]
              .find((el) => (el.textContent || '').trim() === '同意' && el.offsetParent !== null)
            if (btn) { btn.click(); return true }
            return false
          })
          await sleepRand(1500)
          console.log(`    ${agreed ? '✓ 已点「同意」' : '⚠ 未找到「同意」'}`)
          if (!agreed && SEND_RESUME) await trySendResume(page)
          report.push({ tag, action: 'agreed-resume-request', position, hrLast: lastHr }); processed++; await sleepRand(4000)
        } else { report.push({ tag, action: 'dry-agree-resume', position, hrLast: lastHr }); processed++ }
        continue
      }

      let reply
      try {
        reply = await generateReply({ resume, status, company: item.brandName, position, salaryText: detail.salaryDesc, history: detail.messages })
      } catch (err) {
        console.log(`[跳过-LLM失败] ${tag} | ${err.message.slice(0, 100)}`); report.push({ tag, action: 'skip-llm-fail' }); continue
      }
      console.log(`--- ${tag} | ${position} | ${detail.salaryDesc || '?'}`)
      console.log(`    HR: ${lastHr.slice(0, 50)}`)
      console.log(`    AI: ${reply}`)

      if (MODE === 'go') {
        await sendReplyMessage(page, reply)
        console.log('    ✓ 已发送回复')
        let resumeResult = { ok: false, reason: '未启用' }
        if (SEND_RESUME) { resumeResult = await trySendResume(page); console.log(`    ${resumeResult.ok ? `✓ 发简历: ${resumeResult.confirmed}` : `⚠ ${resumeResult.reason}`}`) }
        report.push({ tag, action: 'replied', position, salary: detail.salaryDesc, hrLast: lastHr, reply, resume: resumeResult })
        await sleepRand(4000)
      } else {
        report.push({ tag, action: 'dry-run', position, salary: detail.salaryDesc, hrLast: lastHr, reply })
        await sleepRand(1500)
      }
      processed++
      } catch (e) {
        console.log(`[跳过-异常] ${tag} | ${e.message.slice(0, 80)}`)
        report.push({ tag, action: 'skip-error', error: e.message.slice(0, 120) })
        await sleepRand(2000)
      }
    }

    console.log(`\n========== 汇总 ==========`)
    console.log(`待回复 ${awaiting.length} | 处理 ${processed}`)
    for (const r of report) console.log(`  [${r.action}] ${r.tag}${r.reply ? ` → ${r.reply.slice(0, 40)}` : ''}`)
    const out = path.join(os.tmpdir(), 'auto-reply-report.json')
    fs.writeFileSync(out, JSON.stringify(report, null, 2))
    console.log(`报告已存 ${out}`)
  } finally {
    await sleep(3000)
    await browser.close()
  }
}

main().catch((err) => { console.error('[FATAL]', err.message); process.exit(1) })
