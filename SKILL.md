---
name: boss-zhipin-autopilot
description: >-
  BOSS直聘求职全自动流水线：自动批量开聊岗位、AI 自动回复 HR 消息、自动发送附件简历。
  当用户想在 BOSS 直聘上自动投递/开聊/回复消息/发简历、或提到「牛人快跑 / geekgeekrun
  装不起来 / 打开白屏 / 自动回复 HR」时使用。基于开源项目 geekgeekrun(牛人快跑) +
  一个自研 auto-reply.mjs 脚本，内置完整的安装排坑流程，让新用户一次跑通。
---

# BOSS直聘求职自动化流水线

这个 skill 把 BOSS 直聘求职的三件事串成一条可复现的流水线：

1. **自动开聊** —— 批量给匹配岗位的 HR 发打招呼语（用开源项目 **geekgeekrun / 牛人快跑**）
2. **自动回复** —— HR 回了消息后，AI 读对话历史生成回复并发送（自研 `scripts/auto-reply.mjs`）
3. **自动发简历** —— 回复时自动点「发简历」，HR 主动索要时自动点「同意」

## 为什么需要这个 skill（核心认知，先读）

BOSS 直聘反爬很强。**裸 Playwright / 裸 Puppeteer 一打开消息页就会被反爬白屏（about:blank）**，
cookie 借过去也没用。能稳定跑通的唯一办法是复用 geekgeekrun 的反爬栈
（`puppeteer-extra-plugin-stealth` + 自带的 `laodeng` 插件 + `anonymize-ua`）。

所以本流水线**必须建在 geekgeekrun 仓库内部**：开聊用它本体，自动回复用放进它根目录的
`auto-reply.mjs`（这样能 import 到它的 stealth 插件、读它的登录 cookie 和 LLM 配置）。

geekgeekrun 自带一个 autoReminder 功能，但方向相反（你发了 HR 没回 → 去催）。
**它没有「HR 回了你 → 自动回复 + 发简历」的能力，这正是 `auto-reply.mjs` 补上的。**

## 执行顺序

按用户当前所处阶段，跳到对应步骤。**第一次用的人从第 1 步开始。**

### 第 1 步：安装 geekgeekrun（最容易卡的一步）

完整流程和**所有踩坑点**见 [`references/01-setup-geekgeekrun.md`](references/01-setup-geekgeekrun.md)。
里面覆盖：Node 版本坑（`assert {type:'json'}` 报错）、pnpm 安装、Electron sqlite ABI、
Chrome for Testing 下载、扫码登录生成 cookie。**安装时务必先读这份文档，逐条照做。**

### 第 2 步：配置筛选规则 + LLM + 简历

见 [`references/02-configure.md`](references/02-configure.md)：搜索关键词、薪资门槛、公司黑名单
（改 `~/.geekgeekrun/config/boss.json`）、LLM API key（`llm.json`，需 OpenAI 兼容接口）、
简历 markdown、求职现状（在职状态/薪资/到岗时间，给 AI 回 HR 用）。

模板在 [`templates/`](templates/)：`llm.json.example`、`resume.example.md`、`applicant-status.example.txt`。

### 第 3 步：跑开聊 + 自动回复 + 出报告

见 [`references/03-run-and-report.md`](references/03-run-and-report.md)。要点：

- **开聊**（geekgeekrun 本体）：
  ```bash
  cd <geekgeekrun根目录>/packages/ui
  GEEKGEEKRUN_AUTO_CHAT_LIMIT=140 pnpm -F geekgeekrun-ui exec electron . --mode=geekAutoStartWithBoss
  ```
- **自动回复**（先把 `scripts/auto-reply.mjs` 复制到 geekgeekrun 根目录）：
  ```bash
  cd <geekgeekrun根目录>
  node auto-reply.mjs --probe                       # 先探测，确认能读到会话、不被白屏
  node auto-reply.mjs --dry-run --limit 5           # 看 AI 会怎么回，不发送
  RESUME_PATH=./resume.md node auto-reply.mjs --go --min-salary 12   # 真发：回复+发简历
  ```
- **出 review 报告**：脚本把结果写到 `$TMPDIR/auto-reply-report.json`，可据此生成一份表格
  （HR消息 ↔ AI回复 对照）供人工优化话术。

## 安全 / 礼貌护栏（务必遵守）

- **真实发送（`--go`）= 不可逆的对外动作**。第一次跑某个账号前，必须先 `--probe` 再 `--dry-run`，
  确认无误，且向用户报告将要发多少条、预估 LLM 花费，得到确认后再 `--go`。
- **绝不静默连发**。跑 `--go` 前明确告诉用户筛选规则（薪资门槛、黑名单、岗位范围）。
- 出现验证码 / 登录失效 / 风控提示 → 立即停，交给用户人工处理，不要自动绕过。
- 简历、cookie、API key 属隐私，不要打印到终端或提交进 git（仓库已 `.gitignore`）。

## 关键文件

| 文件 | 作用 |
|------|------|
| `scripts/auto-reply.mjs` | 自动回复 + 发简历主脚本（复制到 geekgeekrun 根目录运行） |
| `references/01-setup-geekgeekrun.md` | 安装排坑全流程 |
| `references/02-configure.md` | 筛选规则 / LLM / 简历 / 求职现状配置 |
| `references/03-run-and-report.md` | 运行命令 + 生成 review 报告 |
| `templates/*` | llm.json、简历、求职现状的模板 |
