# Orca Items Board（跨 Bot 工单看板）

一个 Orca 桌面端侧边栏插件：把本机所有 Orca Bot 的 Items（工单）聚合成一块看板，并按工单所属 bot 的会话身份直接操作——评论、改状态、编辑字段、转派、新建工单，不用再逐个 bot 点进去。面板使用 Orca HTML 面板（`ui: "html"`）与 Orca 主题变量重写：干净的表面、1px 细边框、统一的 4/8px 对齐、原生尺寸控件与 Lucide 线性图标，详情页提供中文标签、就地编辑、可点击的「需要你」选项、按时间混排的评论与动态。

![工单看板截图（假数据演示）](docs/screenshots/board.png)

> 截图为仓库内的假数据演示场景，不含任何真实 Orca 工单。

## 为什么需要它

`orca bot item list --everyone` 只覆盖**单个 bot 自己的各个 chat**，不是跨 bot。本插件直接读取本机 `~/.orca/bots/<dir>/bot.json` 枚举全部 bot（目录读不到或没有有效 bot 时才退回 `orca bot list --json`），再对每个 bot 调用：

```sh
orca bot item list --bot '<bot 名>' --all --limit 100 --json
```

按返回的 `nextCursor` 翻页，最后合并成一份快照。点开任意事项后，插件再用 `orca bot item show <编号> --json` 读取完整详情与最近动态。

## 特性

- **原生分组列表**：单列纵向滚动，按状态分组为 `需要你` / `进行中` / `等待中` / `已计划`；`已完成` 与 `已取消` 归入 `已关闭`，默认隐藏，可用「显示已关闭列」开关打开。每组标题显示状态名与数量，点击可折叠 / 展开。
- **紧凑事项行**：每行显示编号与标题（自动换行且不溢出）、`bot · 相对时间` 元信息，以及一行省略的 `等待：…` / `需要你：…` 摘要；整行可点击进入详情，悬停/选中使用 `--orca-accent`。列表不加卡片边框或彩色块，状态颜色只以小圆点和药丸底色出现。
- **顶部工具**：`工单看板` 标题与总数、`刚刚更新 · 每 2 秒自动更新` 状态、`新建工单`、`刷新`；工具栏含带搜索图标的输入框、按 bot 筛选（下拉单选，带每个 bot 的工单数）与「显示已关闭列」开关，窄栏自动换行并保持对齐；全文搜索覆盖编号、标题、bot 名、描述、完成标准、等待内容、提问、关闭说明等字段，空格分词为 AND。
- **详情面板（原生风格阅读视图）**：顶栏含 `返回看板`、上一个 / 下一个图标按钮与刷新；`事项 #N · 聊天标题` + 标题（16px/600）、状态药丸、bot、版本、负责人、更新时间与 `第 x 项，共 y 项`；「上一个事项 / 下一个事项」按当前筛选（bot / 搜索 / 已关闭列显示）导航；静音小节标签、细分隔线、统一字号与间距；所有区块按侧边栏宽度（约 340–560 px）自适应，长 URL、长选项标签、标题、描述、链接和评论在容器内换行，不产生横向溢出。
  - **标题 / 描述 / 完成标准**：描述与完成标准用内置安全 Markdown 渲染器（先转义 HTML，再渲染段落、列表、标题、引用、粗斜体、行内代码与链接；链接经宿主 `shell.openExternal` 打开）；小节标签为静音小字，每项旁有编辑图标，点击后就地切换输入框，保存时只提交改动过的字段。空字段显示「暂无描述 / 暂无完成标准」。
  - **操作行**：`完成` 一键完成；`取消事项` 展开原因输入后确认；`更多` 状态菜单提供「需要你 / 进行中 / 等待中 / 已计划」：进行中 / 已计划直接生效，等待中弹出「`标题` 在等待什么？」输入（`在等待…`，取消 / 设为等待中），需要你展开「向主人提问」表单（背景说明必填、可选问题以 `?` 结尾且 <140 字、选项每行一个并支持 `选项 | 说明`）。
  - **负责人 / 转派**：显示 `负责人：名称`；点「转派」展开选择（主人 / 各 bot）、可选备注与提醒「转派给另一个 bot 会唤醒它」。
  - **需要你卡片**：暖色浅底卡片，用 Markdown 显示上下文，逐题列出问题与全宽选项卡（选项标签换行、推荐项标「推荐」、显示选项说明，选中行高亮并显示勾选指示）；单选可直接点击发送，多选先勾选再点「发送回答」；另有「其他…」（`你的回答…`）文本框。多题答案合成一条评论，通过 `--status in-progress --comment <回答>` 写入并移到进行中。
  - **动态与评论**：事件按时间从旧到新混排，评论显示为带作者与相对时间的 Markdown 卡片，其余事件是带小圆点的中文句子（添加了此事项、将此事项移至…、更改了“…”等）；默认显示最近 20 条，可点「显示更早的」展开。提问评论已在「需要你」卡片展示时不重复显示。底部评论框（`添加评论…` / 需要你时 `回复或选择一个选项`）与全宽「评论」按钮；写入失败保留草稿。
  - **等待与关闭**：等待中显示等待说明与时间；已关闭显示 `已完成：…` / `已取消：…`，隐藏字段编辑与状态操作，只保留「重新打开」（改为进行中）与评论。
  - **链接**：`链接` 区显示 PR / 议题 / 自动化 / URL / 文件等，http(s) 链接点击时通过宿主 `shell.openExternal` 打开，其余为纯文本。
  - 所有写入携带 `--expected-version`；并发冲突显示错误并刷新快照与详情；操作中显示提交中并禁用按钮，错误与成功提示就地显示；缺少 `chatId` 时禁用写入并提示刷新看板。
- **操作**：
  - **评论**：任意状态（含已关闭）都可发表评论。
  - **状态操作**：`完成`（直接完成）、`取消事项`（必填原因）、`更多` 中的需要你 / 进行中 / 等待中 / 已计划；已关闭工单提供 `重新打开`。需要你表单支持背景说明、问题与逐行选项（转为多个 `--option`）。
  - **编辑字段**：标题（≤200 字）、描述、完成标准，就地编辑且只提交变更字段；已关闭工单隐藏编辑。
  - **转派**：转派给主人（不唤醒 bot）或另一个 bot（会唤醒它），可选备注。
  - **新建工单**：按钮展开表单，选择目标 bot，填写标题（必填）、描述、完成标准与状态（已计划 / 进行中），以该 bot 的会话身份创建。
  - 所有状态/字段/转派写入都携带 `--expected-version`，并发修改会失败并提示 CLI 错误后刷新最新数据；不会自动添加 `--force`，Orca 因关联中的开放工作拒绝关闭时会原样显示 CLI 错误。操作进行中禁用按钮；成功后强制刷新快照与详情并清空草稿；失败显示错误码与消息，不做乐观假更新；缺少 `chatId` 时禁用写入并提示。
- **秒开与后台刷新**：最近一次成功快照会先 gzip 压缩并以带版本前缀的 base64 字符串写入插件存储（`snapshot.v1`），避免超过 Orca 单值 256 KiB 上限；旧版未压缩缓存仍可透明读取。面板另在 `localStorage` 保留最近一次快照与最近打开的事项详情用于同步首屏，worker 被 Orca 回收后再次打开面板先立即显示缓存，随后在后台完成实时汇总并替换为最新数据；搜索、筛选、折叠、已关闭列偏好、滚动位置和打开的详情不会被重置。
- **近实时自动刷新**：面板可见时每 2 秒轮询一次（同一时刻只允许一个刷新任务，操作进行中或隐藏时跳过），重新可见时立即刷新；worker 通过 `bot-items.sqlite` 与 `-wal` 的 mtime/size 变更戳判断是否真的需要重跑 CLI，未变化时直接返回内存快照、零 CLI 调用。详情打开时，新快照到达会自动静默重载详情（状态、评论、动态随之更新），不会清空正在输入的评论、编辑或回答草稿。后台刷新失败时保留上次数据并显示行内警告。
- **明确的失败反馈**：找不到 `orca` 命令、CLI 超时、单个 bot 读取失败都会在面板中显示错误或警告，不会空白；部分 bot 失败时仍展示其余 bot 的工单。
- **主题跟随 Orca**：面板是 `ui: "html"` 的 HTML 面板，样式全部基于 Orca 主题 CSS 变量（`--orca-background` / `--orca-foreground` / `--orca-card` / `--orca-primary` / `--orca-border` / `--orca-input` / `--orca-ring` / `--orca-radius` / `--orca-font-sans` 等），`html.light` / `html.dark` 切换时实时适配；图标为内联 Lucide 路径 SVG。

## 要求

- Orca 桌面端 `>= 1.4.248`（使用 HTML 面板、`window.orca.plugin.request` 与宿主 `shell.openExternal`；开发与实测版本为 1.4.320，macOS）。
- 本机可调用 `orca` CLI，且 `~/.orca/bots/<dir>/bot.json` 可读（或 `orca bot list` 能列出当前 bot）。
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

安装后的 plugin key 为 `jeromelll.bot-items-board`。也可以指定版本标签，例如 `Jeromelll/orca-items-board@v1.4.0`。

更新已安装版本：

```sh
orca plugin update jeromelll.bot-items-board --json
```

### 从本地目录安装或开发

```sh
git clone https://github.com/Jeromelll/orca-items-board.git
orca plugin install ./orca-items-board --json    # 本地目录安装，key 为 local.bot-items-board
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
orca plugin shot local.bot-items-board --width 400 --out ./shots/board.png --json
```

## 使用

安装并启用后，在 Orca 右侧边栏的活动栏（插件面板入口）点击「工单看板」即可打开。面板图标是内联 SVG 的三栏看板（实心填充，与「未读分拣」的 `flag` 线框图标区分）。也可以用命令：

```sh
orca plugin open jeromelll.bot-items-board --panel items-board
```

本地目录安装或开发目录的 key 是 `local.bot-items-board`：

```sh
orca plugin open local.bot-items-board --panel items-board
```

面板 id 为 `items-board`。

### 操作说明

1. 顶部显示 `工单看板`、当前筛选结果总数和 `刚刚更新 · 自动更新`（超过一分钟改为 `更新于 HH:mm · 自动更新`，刷新中追加 `正在刷新…`）。
2. 搜索框输入关键词即时过滤（空格分词、AND 匹配）；清空即恢复。
3. bot 下拉框选择某个 bot 只看它的工单；选回「全部 bot」恢复。
4. 开关「显示已关闭列」决定是否显示 `已关闭` 分组（偏好会持久化）。
5. 右上角「新建工单」展开表单，选择目标 bot 并填写标题等字段后创建。
6. 点击分组标题折叠 / 展开该状态；点击任意事项行打开详情阅读视图：查看标题、描述、完成标准、需要你选项、链接、动态与评论；操作行可完成、取消、改状态（更多）、转派、就地编辑字段；需要你卡片可直接点选项或填写「其他…」作答；已关闭工单可重新打开或评论。
7. 「刷新」手动强制刷新快照（绕过内存缓存与持久缓存，等待实时汇总完成）；详情右上角刷新图标重新读取当前工单。
8. 单列布局适配 340–560px 侧边栏宽度，无横向滚动；每组最多渲染 60 行，超出会提示用搜索或 bot 筛选缩小范围。

## 写操作怎么工作

插件的 worker 是 Orca `trusted-worker`，但没有访问 bot item 的 host API，因此所有读写都走本机 `orca` CLI（`execFile` + argv 数组，不经过 shell）：

- 读快照：先只读扫描 `~/.orca/bots/<dir>/bot.json` 枚举 bot（读不到时退回 `orca bot list --json`），再调用 `orca bot item list --bot <name> --all --limit 100 --json`；详情用 `orca bot item show <number> --json`。
- 写操作：`orca bot item comment / set / reassign / add`。Orca 要求 item 写入必须来自所属 bot 自己的 chat，因此每次写调用会给子进程注入 `ORCA_AGENT_SESSION_ID=<该工单所属 chat.id>`，并删除 `ORCA_AGENT_SESSION_SPAWN_TOKEN`、`ORCA_AGENT_SESSION_TOOL_TOKEN`、`ORCA_ENVIRONMENT`、`ORCA_PAIRING_CODE`、`ORCA_REMOTE_PAIRING`，以该 bot 会话身份通过 Orca 的写入校验。
- 已有工单的 `chatId` 来自快照或 `bot item show` 的 `item.chat.id`；缺失时直接报错，不尝试写入。
- 新建工单先通过 `orca bot chats --bot <name> --json` 取一个可用会话（优先 Home chat，否则最近活跃的未关闭 chat，短暂缓存），再用该会话身份执行 `orca bot item add`；没有可用会话时给出可读错误。
- 任何一次成功写入都会清空 worker 的内存快照缓存与 DB 变更戳，面板随后强制刷新快照与详情，并把新的成功快照写回插件存储。
- 写操作全部通过 CLI 参数传递，不拼接 shell 命令；不直接读写 Orca 的 sqlite 数据库，只只读读取 `~/.orca/bots/<dir>/bot.json` 作为 bot 列表的快速来源。

## 安全与授权说明

- 插件声明 `execution: "trusted-worker"`、`capabilities: [{ "kind": "storage:own" }]`：除「在 Orca 主机上以当前用户运行独立 Node 进程」和「添加一个面板」外，只申请插件自己的存储权限，用于保存最近一次成功快照（`snapshot.v1`）。此外只读扫描 `~/.orca/bots/<dir>/bot.json` 并调用本机 `orca` CLI，不修改这些文件。
- 所有写操作都是操作者在本机 Orca 面板里点击触发的，没有后台自动写、定时写或对外网络请求。
- 写操作只作用于当前 Orca 里该 bot 可见的工单；转派给其他 bot 会在 Orca 中唤醒该 bot，界面会显示提醒。
- 不自动加 `--force`；遇到版本冲突、关联开放工作、权限不足或 CLI 拒绝时，原样把错误码与消息显示给操作者。
- 不创建、不安装、不修改其他插件或 Orca 应用本身。

## 数据来源与口径

- **bot 列表**：读取 `~/.orca/bots/<dir>/bot.json` 的 `id` / `name` / `agent`（若有 `paused` 则采用，缺省 `false`）；跳过损坏或没有名称的文件，按名称去重。目录不可读或没有有效 bot 时退回 `orca bot list --json` 的 `result.bots[]`。
- **工单列表**：对每个 bot 调用 `orca bot item list --bot <name> --all --limit 100 --json`；若结果带 `nextCursor`，继续带 `--cursor <c>` 取下一页。
- **工单详情**：`orca bot item show <number> --json` 的 `result.item` 与 `result.events`。快照与详情都保留 `version` 与 `chat.id` 用于写入。
- **状态映射**：内部状态仍为 `needs_you` / `in_progress` / `waiting` / `planned` / `done` / `canceled`；前三列与 `已计划` 对应前四列，`done` 和 `canceled` 归入 `已关闭`；界面标签沿用 Orca 原生中文名（需要你 / 进行中 / 等待中 / 已计划 / 已完成 / 已取消）。其他未知状态暂归入 `已计划`。CLI 写入状态参数分别为 `--status planned|in-progress|waiting|needs-you|done|canceled`。
- **Waiting 内容**：取 `item.wait` 的文本；兼容 `note` / `message` / `reason` 字段及纯字符串。
- **Needs you 内容**：取 `item.question` 的文本；详情优先从对应事件或最近带 `ask` 的事件里还原上下文、问题和选项，CLI 新版 `item.question.decisions`（`question` / `replies`）也作为回退来源。回答时合成一条评论，用 `bot item set <n> --expected-version <v> --status in-progress --comment <回答>` 写入，由 CLI 自动移到「进行中」。
- **时间**：行内相对时间使用 `item.updatedAt`；顶部更新状态使用本次快照的 `fetchedAt`。

### 并发与限额

- bot 并发上限：16（`src/board.ts` 的 `BOTS_CONCURRENCY`，38 个 bot 实测约 0.8–1.2 秒完成整份快照）。
- 每个 bot 最多翻 20 页（每页最多 100 条）。
- 单次快照总条目上限 1000，按 `updatedAt` 保留最新的 1000 条，并在面板显示「数据不完整」提示。
- 快照 item list 单次 CLI 调用超时 10 秒（`ITEM_CALL_TIMEOUT_MS`，并受总预算剩余时间封顶）；退回 `orca bot list` 时单次超时 20 秒；一次汇总总预算 75 秒；面板请求超时 30 秒。
- 连续收到多个 `items.snapshot` 请求时，in-flight 请求会被复用；成功后缓存内存快照与当时的 SQLite 变更戳，后续请求在变更戳未变时直接返回内存快照（即使超过 15 秒 TTL），变更戳变化时重跑 CLI 汇总；数据库文件不可读时退回 15 秒 TTL + stale-while-revalidate；手动刷新 `force: true` 绕过缓存；写操作成功后内存缓存与变更戳失效。
- 持久缓存：最近一次成功快照经 `node:zlib` gzip 压缩后以 base64 字符串写到插件存储的 `snapshot.v1`（`orca-items-board:snapshot:v2:gz:` 前缀）；加载时兼容旧版纯对象快照并忽略损坏数据。首次打开（无缓存）等待实时汇总；有缓存时 worker 立即返回带 `stale: true` 的缓存，同时只启动一个后台刷新，面板随后以 `acceptStale: false` 加入该 in-flight 刷新并换入新数据。刷新失败保留缓存数据并显示行内警告。

### 性能说明

- 此前每次快照都先调用 `orca bot list --json`；该调用在本机可能耗时数秒到 15 秒以上，超过 CLI 的 20 秒超时后整个快照失败。现在正常路径只读 `~/.orca/bots/<dir>/bot.json`（实测约 1–12 毫秒），`orca bot list` 仅作兜底。
- 38 个 bot 的整份快照实测约 0.8–1.2 秒（16 并发），此前约 5 秒起（视 `orca bot list` 耗时可能更长甚至超时）。
- worker 被回收后重复打开：先返回持久缓存（实测约 6–10 毫秒），后台约 0.8 秒完成刷新并替换。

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

- 通过 `ORCA_AGENT_SESSION_ID` 以 bot 会话身份调用 CLI 的写路径依赖当前 Orca CLI（1.4.312 实测通过）；若未来 Orca 改动写入校验方式，需要相应更新。
- 依赖 `~/.orca/bots/<dir>/bot.json` 与 `orca bot item list/show --json` 的输出结构（按 Orca 1.4.312 的字段实现）；`bot.json` 没有 `paused` 字段时按 `false` 处理，只有退回 `orca bot list` 才能拿到真实 `paused`。若未来 CLI 或文件名改动，需要相应更新。
- 持久缓存压缩后仍是插件存储里的单个字符串值，受 Orca 单值大小上限（约 256 KiB）约束；实测约 900 条工单的快照压缩后仍远低于上限。若极端数据仍超限，写入失败只在 worker 日志记录，不阻断实时快照，下次打开需等待实时汇总。
- 不支持原生 UI 的「暂缓」（snooze）：本机 CLI 没有 snooze 参数，版本内不提供该入口。
- 「需要你」提问不提供「跳过」按钮；附件上传、链接增删、把回答标成主人评论不在本版本范围——回答以工单所属 bot 会话身份写成一条普通评论（带 `--status in-progress`，所以活动里归为 Bot 评论并由 owner 侧触发状态变化）。
- bot 筛选是单选下拉，不是多选；自动刷新间隔固定 2 秒，不可在界面里配置；数据库变更戳未变化时不会调用 CLI。
- 每组最多渲染 60 行；条目很多时靠搜索、bot 筛选或打开/关闭「已关闭」列来缩小范围。
- 面板依赖 Orca HTML 面板框架的 `window.orca`（`plugin.request`、宿主 `shell.openExternal` 与主题变量）；未在 Orca 浏览器客户端或 `orca serve`（无窗口）上测试。
- 未提交 Orca 官方/社区 catalog；安装来源仅为 GitHub 仓库或本地目录。

## 开发

```
src/
  protocol.ts       面板 <-> worker 请求/响应类型（PluginRequests 声明合并）
  orca-cli.ts       orca CLI 定位、execFile 封装、环境变量覆盖/会话身份、JSON envelope 与错误归类
  board.ts          跨 bot 枚举（bot.json + CLI 兜底）、分页、并发池、限流、字段归一化与详情归一化
  board-view.ts     状态映射、筛选、分组排序（纯函数）
  worker.ts         trusted-worker 入口：snapshot/detail 与写操作 handler、SQLite 变更戳缓存、压缩持久缓存与失效
  panel.html        HTML 面板入口（加载 panel.css / panel.js）
  panel.css         面板样式：全部基于 Orca 主题变量，亮/暗主题自动适配
  panel.js          HTML 面板交互：分组列表、详情、内联编辑/表单、状态菜单、2 秒轮询与后台静默刷新
  panel-format.ts   面板纯函数：相对时间、链接描述、Markdown 安全渲染、HTML 转义、快照签名
  mock.ts           假数据（测试 / 截图用），含 detailLong 的长 URL / 长选项 / 长标题场景
  *.test.ts         Node 单元测试（orca/testing）
docs/screenshots/   假数据渲染截图
```

常用命令：

```sh
npx tsc -p .                 # 类型检查（tsconfig 继承 .orca/types/tsconfig.json）
orca plugin test . --json    # 运行全部 *.test.ts
orca plugin check . --json   # 校验插件（HTML 面板无 check 场景）
orca plugin validate . --json
```

## 许可

[MIT](LICENSE) © 2026 Jerome Wang (Jeromelll)
