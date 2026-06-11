# 第 1 步：安装 geekgeekrun（牛人快跑）

geekgeekrun 是开源的 BOSS 直聘自动开聊工具（Electron + Puppeteer）。本流水线建在它内部。
这一步最容易卡，下面把**每一个坑和解法**都列出来，照着走基本能一次跑通。

> 官方仓库：https://github.com/geekgeekrun/geekgeekrun

## 0. 环境要求

| 依赖 | 版本 | 说明 |
|------|------|------|
| Node.js | **20.x**（推荐 20.16.0） | ⚠️ 用 Node 22 会踩 `assert {type:'json'}` 报错，见坑 A |
| pnpm | ≥ 8.15.9 | 这是 pnpm workspace 项目，**必须用 pnpm**，不能用 npm/yarn |
| macOS / Windows | — | 本文档以 macOS (Apple Silicon) 为例 |

强烈建议用 nvm 装 Node 20，从根上避开坑 A：
```bash
# 装 nvm 后
nvm install 20
nvm use 20
node -v   # 应显示 v20.x
npm i -g pnpm
```

## 1. 克隆 + 安装依赖

```bash
git clone https://github.com/geekgeekrun/geekgeekrun.git
cd geekgeekrun
pnpm install
```

### 坑 A：`SyntaxError: Unexpected identifier 'assert'`

**现象**：`node` 跑入口时报
`import xxx from './xxx.json' assert { type: 'json' }` → `Unexpected identifier 'assert'`。

**原因**：旧的 import 断言语法 `assert {type:'json'}` 在 **Node 22+ 已废弃**，新语法是 `with {type:'json'}`。

**解法（二选一）**：
- **推荐**：直接用 **Node 20**（`nvm use 20`），旧语法在 20 里仍能跑，无需改代码。
- **若被迫用 Node 22**：把仓库里所有 `assert { type: 'json' }` 批量改成 `with { type: 'json' }`：
  ```bash
  # 在 geekgeekrun 根目录
  python3 - <<'EOF'
  import re, pathlib, glob
  files = [f for f in glob.glob('packages/**/*.mjs', recursive=True) if 'node_modules' not in f]
  pat = re.compile(r"assert\s*\{\s*type:\s*'json'\s*\}")
  for p in files:
      t = pathlib.Path(p).read_text()
      n = pat.sub("with { type: 'json' }", t)
      if n != t: pathlib.Path(p).write_text(n); print('fixed', p)
  EOF
  ```
  （macOS 的 `sed` 不支持 `\s*`，所以用 Python。涉及文件通常是
  `packages/geek-auto-start-chat-with-boss/runtime-file-utils.mjs` 等。）

### 坑 B：`Cannot find package '@geekgeekrun/sqlite-plugin'`

**原因**：workspace 内部包没链接好。**解法**：在根目录重新 `pnpm install`（不是 npm install）。

### 坑 C：Electron 下 better-sqlite3 ABI 不匹配

**现象**：启动 GUI 时 sqlite 相关原生模块报 ABI/版本错误。
**解法**：
```bash
pnpm -F geekgeekrun-ui exec electron-builder install-app-deps
```

## 2. 首次启动 GUI（下载浏览器 + 扫码登录）

```bash
cd geekgeekrun
pnpm -F geekgeekrun-ui dev
```

GUI 起来后：
1. 按提示**下载 Chrome for Testing**（geekgeekrun 自己管理的浏览器，自动化用它而非系统 Chrome）。
   下载后路径记录在 `~/.geekgeekrun/storage/last-used-browser-record`。
2. **扫码登录 BOSS 直聘**。登录成功后，cookie 和 localStorage 会存到：
   - `~/.geekgeekrun/storage/boss-cookies.json` ← 自动回复脚本要用这个
   - `~/.geekgeekrun/storage/boss-local-storage.json`

### 坑 D：自动化浏览器一打开就白屏 / about:blank

**这是最关键的认知，不是 bug：** BOSS 直聘反爬会让**没有 stealth 伪装的浏览器**白屏。
- 如果你想自己写 Playwright/Puppeteer 脚本直连 BOSS —— **放弃这条路**，必然白屏。
- 正确做法：**所有自动化都跑在 geekgeekrun 的 stealth 浏览器栈里**（开聊用本体，
  回复用放进根目录的 `auto-reply.mjs`，它会 import geekgeekrun 的 stealth 插件）。

### 坑 E：登录态过期 / cookie 失效

`auto-reply.mjs` 报 `LOGIN_STATUS_INVALID — 被重定向到登录页`。
**解法**：重新用 GUI（`pnpm -F geekgeekrun-ui dev`）扫码登录一次，刷新
`~/.geekgeekrun/storage/boss-cookies.json`。脚本会自动读最新的。

## 3. 验证安装成功

能成功完成以下任一项即代表装好了：
- GUI 能起来、能扫码登录、`~/.geekgeekrun/storage/boss-cookies.json` 有内容；
- 或命令行开聊能跑起来（见 `03-run-and-report.md`）。

装好后 → 进入 [`02-configure.md`](02-configure.md) 配置筛选规则。
