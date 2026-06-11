# boss-zhipin-autopilot 🤖

BOSS 直聘求职**全自动流水线**，做成一个 [Claude Code](https://claude.com/claude-code) Skill：

1. **自动批量开聊** —— 按关键词/薪资筛岗，自动给 HR 发打招呼语
2. **AI 自动回复** —— HR 回消息后，读对话历史生成回复并发送
3. **自动发简历** —— 回复时自动发附件简历；HR 主动索要时自动点「同意」

> 基于开源项目 [geekgeekrun（牛人快跑）](https://github.com/geekgeekrun/geekgeekrun) +
> 一个自研的 `auto-reply.mjs`。**内置完整的安装排坑流程**，目标是让你不用像第一次那样折腾几天。

## 为什么不是裸 Playwright

BOSS 直聘反爬很强，**裸 Playwright/Puppeteer 一打开就白屏**。能稳定跑通的唯一办法是复用
geekgeekrun 的 stealth 反爬栈。所以本流水线建在 geekgeekrun 内部：开聊用它本体，自动回复
用放进它根目录的 `auto-reply.mjs`（geekgeekrun 自带的 autoReminder 只会「催没回你的 HR」，
不会「回复 HR + 发简历」，这正是本脚本补上的）。

## 怎么用

### 作为 Claude Code Skill（推荐）
把整个文件夹放进 `~/.claude/skills/`，然后对 Claude 说：
> 帮我用 boss-zhipin-autopilot 在 BOSS 直聘上自动开聊和回复

Claude 会读 [`SKILL.md`](SKILL.md) 带你走完安装→配置→运行。

### 手动跟着文档做
1. [`references/01-setup-geekgeekrun.md`](references/01-setup-geekgeekrun.md) —— 安装 geekgeekrun + 所有踩坑解法
2. [`references/02-configure.md`](references/02-configure.md) —— 配关键词/薪资/黑名单 + LLM + 简历
3. [`references/03-run-and-report.md`](references/03-run-and-report.md) —— 跑开聊 + 自动回复 + 出报告

## ⚠️ 使用须知

- 仅用于**自己求职**调研，遵守 BOSS 直聘用户协议，后果自负。
- `--go` 是真发消息给 HR 的不可逆动作。务必先 `--probe` → `--dry-run` → 确认后再 `--go`。
- 简历 / cookie / API key 是隐私，已在 `.gitignore` 排除，**不要提交**。
- LLM 需要 OpenAI 兼容接口（OpenRouter / DeepSeek / 硅基流动等），费用很低（一轮几块钱）。

## 致谢
- [geekgeekrun / 牛人快跑](https://github.com/geekgeekrun/geekgeekrun) —— 反爬开聊底座
