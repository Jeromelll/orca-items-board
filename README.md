# Orca Items Board（跨 Bot 工单看板）

一个 Orca 桌面端侧边栏插件：把本机所有 Orca Bot 的 Items（工单）聚合成一块只读看板，不用再逐个 bot 点进去看。

![工单看板截图（假数据演示）](docs/screenshots/board.png)

> 截图为仓库内的假数据演示场景，不含任何真实 Orca 工单。

## 为什么需要它

`orca bot item list --everyone` 只覆盖**单个 bot 自己的各个 chat**，不是跨 bot。本插件先用 `orca bot list --json` 枚举全部 bot，再对每个 bot 调用：

```sh
orca bot item list --bot '<bot 名>' --all --limit 100 --json
```

按返回的 `nextCursor` 翻页，最后合并成一份快照。整个链路只读，不写 item、不改状态、不发网络请求。

## 特性

- **按状态分列**：`Needs you` / `In progress` / `Waiting` / `Planned`。`Done` 与 `Canceled` 归入第五列 `Closed`，默认折叠，可在面板顶部用「显示已关闭列」开关打开，不会一打开就淹没在已完成工单里。
- **卡片信息**：item 编号（`#147`）、标题、所属 bot、最近更新时间（相对时间）。`Waiting` 卡片显示 `wait` 文本，`Needs you` 卡片显示 `question` 文本。
- **顶部工具**：
  - 按 bot 筛选（下拉单选，带每个 bot 的工单数）；
  - 全文搜索（编号、标题、bot 名、描述、完成标准、等待内容、提问、关闭说明等字段，空格分词为 AND）；
  - 手动刷新按钮；
  - 总数、各状态列计数、最后刷新时间。
- **自动刷新**：每 45 秒刷新一次；只在面板可见时触发；同一时刻只允许一个刷新任务（worker 侧合并并发请求），不会把 CLI 刷爆。
- **只读**：不提供修改 title / status / comment 的入口。
- **主题跟随 Orca**：面板全部使用 Orca 原生组件（`Box`、`Row`、`Stack`、`Card` 风格容器、`Badge`、`Callout`、`RelativeTime` 等），颜色继承 Orca 主题（`--orca-*` 变量），亮/暗主题自动适配。
- **明确的失败反馈**：找不到 `orca` 命令、CLI 超时、单个 bot 读取失败都会在面板中显示错误或警告，不会空白；部分 bot 失败时仍展示其余 bot 的工单。

## 要求

- Orca 桌面端 `>= 1.4.248`（使用了 `Box`、`RelativeTime` 等组件；开发与实测版本为 1.4.312，macOS）。
- 本机可调用 `orca` CLI，且当前 Orca 里已有通过 `orca bot list` 能列出的 bot。
- 平台：在 macOS 上实测；Linux / Windows 未实测。

## 安装

### 从 GitHub 安装（推荐）

```sh
orca plugin install Jeromelll/orca-items-board --json
```

首次安装会返回 `approval_required`（退出码 3），并在 `error.data.approveFlag` 中给出指纹。确认来源 `Jeromelll/orca-items-board` 后执行：

```sh
orca plugin install Jeromelll/orca-items-board --approve <fingerprint> --json
```

安装后的 plugin key 为 `jeromelll.orca-items-board`。也可以指定版本标签，例如 `Jeromelll/orca-items-board@v1.0.0`。

插件声明为 `trusted-worker`（Node worker + TSX 组件面板），不申请额外 host capability（`capabilities: []`），批准时只会授予「在 Orca 主机上以当前用户运行独立 Node 进程」和「添加工单看板面板」。

### 从本地目录安装或开发

```sh
git clone https://github.com/Jeromelll/orca-items-board.git
orca plugin install ./orca-items-board --json    # 本地目录安装，key 为 local.orca-items-board
```

对已 clone 的目录直接开发调试：

```sh
cd orca-items-board
npm install                 # 仅安装 typescript 与 @types/node，用于 npx tsc -p .
orca plugin validate .
orca plugin test .
orca plugin check .
npx tsc -p .
orca plugin dev watch . --check --shot ./shots --json   # 需要时按返回的 --approve <fingerprint> 批准
```

## 使用

安装并启用后，在 Orca 右侧边栏的活动栏（插件面板入口）点击「工单看板」即可打开。也可以用命令：

```sh
orca plugin open jeromelll.orca-items-board --panel items-board
```

本地目录安装或开发目录的 key 是 `local.orca-items-board`：

```sh
orca plugin open local.orca-items-board --panel items-board
```

面板 id 为 `items-board`。

### 操作说明

1. 顶部状态徽章显示当前筛选结果下各状态数量（`Needs you`、`In progress`、`Waiting`、`Planned`、`Closed`），下方显示总数、最后刷新时间和「左右滑动看各列」提示。
2. 搜索框输入关键词即时过滤（空格分词、AND 匹配）；清空即恢复。
3. bot 下拉框选择某个 bot 只看它的工单；选回「全部 bot」恢复。
4. 开关「显示已关闭列」决定是否显示第五列 `Closed`（偏好会持久化，记在本机插件存储里）。
5. 右上角「刷新」手动强制刷新（绕过 worker 的 15 秒短期缓存）。
6. 看板列较宽（256px），窄侧边栏中可左右滑动查看全部列；把右侧边栏拖宽可同时看到更多列。每列最多显示 60 张卡片，超出会提示用搜索或 bot 筛选缩小范围。

## 数据来源与口径

- **bot 列表**：`orca bot list --json` 的 `result.bots[]`（名称、id、agent、paused）。
- **工单列表**：对每个 bot 调用 `orca bot item list --bot <name> --all --limit 100 --json`；若结果带 `nextCursor`，继续带 `--cursor <c>` 取下一页。
- **状态映射**：`needs_you` / `in_progress` / `waiting` / `planned` 对应前四列；`done` 和 `canceled` 归入 `Closed`；其他未知状态暂归入 `Planned`。`Closed` 卡片带 `Done` / `Canceled` 徽章。
- **Waiting 内容**：取 `item.wait` 的文本。实际 CLI JSON 形如 `{ "text": "...", "at": 1797567184041 }`；同时兼容 `note` / `message` / `reason` 字段及纯字符串。
- **Needs you 内容**：取 `item.question` 的 `text` 或 `gist`。
- **时间**：卡片相对时间使用 `item.updatedAt`；顶层「更新于 HH:mm」使用本次快照的 `fetchedAt`。

### 并发与限额

- bot 并发上限：8（`src/board.ts` 的 `BOTS_CONCURRENCY`），避免一次性对全部 bot 拉起进程。
- 每个 bot 最多翻 20 页（每页最多 100 条）。
- 单次快照总条目上限 1000，按 `updatedAt` 保留最新的 1000 条，并在面板显示「数据不完整」提示。
- 单次 CLI 调用超时 20 秒；一次汇总总预算 75 秒；面板请求超时 90 秒。
- 连续收到多个 `items.snapshot` 请求时，in-flight 请求会被复用；成功后缓存 15 秒（手动刷新 `force: true` 会绕过缓存）。

### `orca` 可执行文件解析顺序

worker 通过 `child_process.execFile` 调用 CLI（不经过 shell，参数按 argv 传递，bot 名含空格也安全）。查找顺序：

1. 环境变量 `ORCA_CLI_PATH`、`ORCA_CLI`、`ORCA_BIN`；
2. `PATH` 中的 `orca`（Windows 依次尝试 `orca.exe`、`orca.cmd`、`orca`）；
3. 平台常见安装位置：
   - macOS：`/Applications/Orca.app/Contents/Resources/bin/orca`、`~/Applications/Orca.app/Contents/Resources/bin/orca`；
   - Linux：`/usr/local/bin/orca`、`/usr/bin/orca`、`~/.local/bin/orca`；
   - Windows：`%LOCALAPPDATA%/Programs/Orca/resources/bin/orca.exe`。

都找不到时，面板会显示明确错误并提示用 `ORCA_CLI_PATH` 指定路径。

## 已知限制

- 只读看板：不能打开 item 详情页、改状态、加评论或附件；需要操作请回到对应 bot 的 chat。
- 依赖 `orca bot list --json` 与 `orca bot item list ... --json` 的输出结构（按 Orca 1.4.312 的字段实现）；若未来 CLI 字段改名或改为流式输出，需要相应更新。
- bot 筛选是单选下拉，不是多选。
- 自动刷新间隔固定 45 秒，不可在界面里配置；面板不可见时不刷新。
- 每列最多渲染 60 张卡片；条目很多时靠搜索、bot 筛选或打开/关闭 Closed 列来缩小范围。
- 组件面板不能写自定义 CSS，视觉由 Orca 原生组件与主题变量决定；未在 Orca 浏览器客户端或 `orca serve`（无窗口）上测试。
- 未提交 Orca 官方/社区 catalog；安装来源仅为 GitHub 仓库或本地目录。

## 开发

```
src/
  protocol.ts       面板 <-> worker 请求/响应类型（PluginRequests 声明合并）
  orca-cli.ts       orca CLI 定位、execFile 封装、JSON envelope 与错误归类
  board.ts          跨 bot 枚举、分页、并发池、限流与字段归一化
  board-view.ts     状态映射、筛选、分列排序（纯函数）
  worker.ts         trusted-worker 入口：items.snapshot handler、缓存、合并 in-flight
  panel.tsx         组件面板（侧边栏看板）
  mock.ts           假数据（测试 / check / 截图用）
  *.test.ts(x)      单元测试与面板测试（orca/testing）
  panel.check.ts    plugin check 场景：populated / empty / closedShown / dark / partial / error
docs/screenshots/   假数据渲染截图
```

常用命令：

```sh
npx tsc -p .                 # 类型检查（tsconfig 继承 .orca/types/tsconfig.json）
orca plugin test . --json    # 运行全部 *.test.ts(x)
orca plugin check . --json   # 渲染全部 check 场景并检查问题
orca plugin validate . --json
```

## 许可

[MIT](LICENSE) © 2026 Jerome Wang (Jeromelll)
