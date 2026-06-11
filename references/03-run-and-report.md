# 第 3 步：运行 + 生成 review 报告

## A. 自动开聊（geekgeekrun 本体）

给匹配岗位的 HR 批量发打招呼语。`GEEKGEEKRUN_AUTO_CHAT_LIMIT` 控制本轮最多开聊多少个。

```bash
cd <geekgeekrun根目录>/packages/ui
GEEKGEEKRUN_AUTO_CHAT_LIMIT=140 pnpm -F geekgeekrun-ui exec electron . --mode=geekAutoStartWithBoss
```

- 这会用 stealth 浏览器打开 BOSS、按 `boss.json` 的关键词搜岗、逐个开聊。
- 招呼语由 geekgeekrun 用 `llm.json` 的模型生成。
- 出现验证码/风控就停，人工处理。

> 想后台跑、用完不挂住终端，可在命令前后自行加进程管理；注意关窗口 ≠ 杀进程，
> 必要时 `pkill -f geekAutoStartWithBoss`。

## B. 自动回复 + 发简历（auto-reply.mjs）

**先把脚本复制到 geekgeekrun 根目录**（必须在这里跑，才能 import 它的 stealth 插件）：
```bash
cp <本skill目录>/scripts/auto-reply.mjs <geekgeekrun根目录>/
cp <本skill目录>/templates/resume.example.md <geekgeekrun根目录>/resume.md          # 换成你的真简历
cp <本skill目录>/templates/applicant-status.example.txt <geekgeekrun根目录>/applicant-status.txt  # 改成你的现状
cd <geekgeekrun根目录>
```

**三段式安全流程（务必按顺序，不要一上来就 --go）：**

```bash
# 1) PROBE：只读，列出待回复会话，确认能读到列表、不被反爬白屏
node auto-reply.mjs --probe --limit 8

# 2) DRY-RUN：生成 AI 回复并打印，但不发送，检查话术质量
node auto-reply.mjs --dry-run --limit 5

# 3) GO：真实发送（回复 + 发简历）。确认无误、告知用户预估条数和花费后再跑
node auto-reply.mjs --go --min-salary 12
```

常用参数 / 环境变量：

| 选项 | 作用 |
|------|------|
| `--probe` / `--dry-run` / `--go` | 只探测 / 生成不发 / 真发（三选一，默认 probe） |
| `--limit N` | 本轮最多处理 N 个会话（默认 30） |
| `--min-salary K` | 薪资上限 < K 的跳过（默认 10） |
| `--no-resume` | 只回复，不发附件简历 |
| `RESUME_PATH=...` | 简历路径（默认 `./resume.md`） |
| `STATUS_PATH=...` | 求职现状路径（默认 `./applicant-status.txt`） |
| `BLOCK_COMPANIES=a,b,c` | 公司黑名单关键词（默认 `教育,培训,K12,学校,教研`） |
| `LLM_MODEL=...` | 覆盖 llm.json 的 model（显示名导致报错时用） |

**脚本自动跳过**：薪资不够 / 黑名单公司 / HR 已明确拒绝 / 纯状态通知（已读/已查看简历）。
**只处理**「最后一条是 HR 发的」会话（你已回过的会自动排除，不会重复打扰）。

## C. 生成 review 报告（可选，推荐）

每轮 `--go` / `--dry-run` 后，结果写到 `$TMPDIR/auto-reply-report.json`，包含每条的
`hrLast`（HR 发来的消息）、`reply`（AI 的回复）、`position`、`salary`、是否发简历。

可据此生成一张「HR消息 ↔ AI回复」对照表（飞书文档、Markdown、HTML 皆可），人工复盘话术、
找出需要优化的回复，再回到 `02-configure.md` 调 prompt（在 `auto-reply.mjs` 的
`generateReply()` 里）或求职现状。

报告字段示例：
```json
[
  { "tag": "某公司 · 张女士", "action": "replied", "position": "AI产品经理",
    "salary": "15-25K", "hrLast": "考虑外包形式吗", "reply": "可以的，没问题～",
    "resume": { "ok": true } },
  { "tag": "某公司 · 李先生", "action": "skip-salary", "salary": "8-9K" }
]
```

`action` 取值：`replied`(已回) / `agreed-resume-request`(HR要简历已点同意) /
`skip-salary`(薪资低) / `skip-rejected`(HR已拒) / `skip-status`(状态通知) /
`skip-blacklist`(黑名单) / `dry-run`(试跑未发)。
