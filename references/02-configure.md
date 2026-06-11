# 第 2 步：配置筛选规则 + LLM + 简历

三处要配：**搜索/筛选规则**（开聊用）、**LLM**（写招呼语和回复用）、**简历 + 求职现状**（回复用）。

## A. 搜索关键词 + 薪资 + 黑名单 —— `~/.geekgeekrun/config/boss.json`

这是 geekgeekrun 开聊的配置。GUI 里也能改，但直接改 JSON 更快。改之前先备份：
```bash
cp ~/.geekgeekrun/config/boss.json ~/.geekgeekrun/config/boss.json.bak
```

关键字段：

| 字段 | 含义 | 示例 |
|------|------|------|
| `jobSourceList` | 搜索来源；`type:"search"` 的 `children` 里放关键词 | 见下 |
| `expectSalaryLow` / `expectSalaryHigh` | 薪资区间（K，月薪） | `12` / `999`（高的都要就填大数） |
| `expectJobDescRegExpStr` | 岗位描述正则过滤（排除用负向前瞻） | 见下 |
| `blockCompanyNameRegExpStr` | 公司名黑名单（正则，`|` 分隔） | `教育|培训|某前东家` |

**加搜索关键词**（用 Node 脚本安全追加，去重）：
```bash
node -e '
const fs=require("fs"),p=require("os").homedir()+"/.geekgeekrun/config/boss.json";
const d=JSON.parse(fs.readFileSync(p,"utf8"));
const kws=["AI产品经理","AI应用","大模型应用","AIGC产品经理"];  // 改成你要的
for(const s of d.jobSourceList||[]) if(s.type==="search"){
  const ex=new Set((s.children||[]).map(c=>c.keyword));
  for(const k of kws) if(!ex.has(k)) (s.children=s.children||[]).push({type:"search-kw",enabled:true,keyword:k});
}
fs.writeFileSync(p,JSON.stringify(d,null,2));
console.log("关键词:",d.jobSourceList.find(s=>s.type==="search").children.map(c=>c.keyword));
'
```

**关键词策略建议**：想挖「传统企业找人做 AI 赋能/提效」的岗位（HR 多不懂技术、好沟通、价值大），
可加 `数字化转型`、`数字化产品经理`、`AI应用`、`大模型应用`、`AIGC产品经理`；
纯 AI 原生公司的「AI产品经理」岗竞争激烈、HR 更专业，按需取舍。

**排除教育等岗位**（描述里出现这些词就跳过）：
```
"expectJobDescRegExpStr": "^(?!.*(教育|培训|K12|在线教育|学校|教研|教师|学生)).*$"
```

> 注意：`boss.json` 里有个 `fieldsForUseCommonConfig`，某些字段为 true 时会改从
> `common-job-condition-config.json` 读。改黑名单/薪资时两个文件都同步改最稳妥。

## B. LLM —— `~/.geekgeekrun/config/llm.json`

geekgeekrun 开聊写招呼语、`auto-reply.mjs` 写回复，都读这个。**必须是 OpenAI 兼容的
`/chat/completions` 接口**（OpenRouter、DeepSeek、硅基流动、火山方舟等都兼容）。

参考 [`templates/llm.json.example`](../templates/llm.json.example)。一条配置长这样：
```json
[{
  "providerCompleteApiUrl": "https://openrouter.ai/api/v1",
  "providerApiSecret": "sk-or-v1-你的key",
  "model": "anthropic/claude-sonnet-4.6",
  "enabled": true,
  "serveWeight": 100
}]
```

- `providerCompleteApiUrl`：到 `/v1` 为止（脚本会自己补 `/chat/completions`）。
- `model`：用 **API id**（如 `anthropic/claude-sonnet-4.6`、`deepseek-chat`），不要用 GUI 里的显示名。
  如果 GUI 存成了显示名导致回复脚本报错，跑脚本时加环境变量 `LLM_MODEL=正确id` 覆盖。
- 回复/招呼语很短，便宜的模型（`deepseek-chat` 等）完全够用，一轮几十条也就几块钱。

## C. 简历 + 求职现状（`auto-reply.mjs` 回复 HR 时用）

放在你跑脚本的目录（geekgeekrun 根目录），或用环境变量指定路径：

1. **简历** `resume.md`（必需）—— 纯文本/markdown 的简历，整篇会塞进 prompt，
   AI 据此引用真实经历回 HR。模板见 [`templates/resume.example.md`](../templates/resume.example.md)。
   默认读 `./resume.md`，也可 `RESUME_PATH=/path/to/resume.md`。

2. **求职现状** `applicant-status.txt`（可选但强烈建议）—— HR 高频问「在职还是离职 /
   目前薪资 / 期望薪资 / 多久到岗」，把答案写这里，AI 就能如实简短回答而不是瞎编。
   模板见 [`templates/applicant-status.example.txt`](../templates/applicant-status.example.txt)。
   默认读 `./applicant-status.txt`，也可 `STATUS_PATH=...`。

配好后 → 进入 [`03-run-and-report.md`](03-run-and-report.md) 开跑。
