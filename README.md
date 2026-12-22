# 四级双练（cet4-dual-practice）

**自托管的 CET-4 词汇练习站：认词四选一、看释义默写，两项成绩分开记，按间隔复习。**

看到一个词能选对意思，不等于能拼出来——四级阅读靠「认」，翻译写作靠「拼」。
本应用把这两件事拆开诊断、拆开记账、分别排复习计划，而不是用一个笼统的
「认识/不认识」把问题盖住。数据全部存在你自己的机器上，无账号、无遥测。

## 双轨诊断：同一个词，认对 ≠ 拼对

以 `schedule` 为例：英→汉四选一你可能秒选对，但看着「日程表」三个字默写时
却卡在 `sch-` 后面。传统背词软件只会记你「学过这个词」；四级双练记的是
两条独立的账：

| 轨道 | 定位 | 过关标准 |
| --- | --- | --- |
| **R 级（认读轨）** | 绝大多数词（3552 词） | 认读终检：英→汉认读达标 |
| **P 级（产出轨）** | 300 个写作/翻译高频核心词 | 拼写默写 + 造句终检双过 |

每个词按顺序闯六关（认读英→汉、认读汉→英、听音识义、拼写、认读终检、
造句终检，按轨道适用），终检通过才推进间隔复习日期（1/2/4/7/15/30/60 天）。
配合三条原则：**先猜后看**（凭印象先答，错了再看释义）、**分项记账**
（认对拼错的词会被单独捞出来治理）、**硬性截断**（每日新词量受控，
到期词优先，不让新词把复习挤没）。

其他功能：四种练习模式（闪卡/选择/拼写/听音）、造句产出关（可选 AI 批改）、
每题作答毫秒统计（「最慢的词」Top 10）、难词联想画面与顽固词标记、
PWA 离线可用、词表可按学段插拔（见「词表分级」）。

## 快速启动

### 方式一：Docker Compose · 本机（推荐先试这个）

```bash
git clone <本仓库地址> cet4-dual-practice && cd cet4-dual-practice
docker compose -f docker-compose.local.yml up -d --build
# 打开 http://127.0.0.1:3000/words/
```

本机模板免登录，端口只发布到宿主机 `127.0.0.1`，外部网络访问不到。

### 方式二：Docker Compose · 远程（带密码登录）

```bash
export ADMIN_PASSWORD='你的强密码'   # 未设置时 Compose 会直接拒绝启动
docker compose -f docker-compose.remote.yml up -d --build
```

远程模板默认 `AUTH_MODE=password`，请配合 HTTPS 反向代理使用。

### 方式三：npm（开发者路径）

```bash
git clone <本仓库地址> cet4-dual-practice && cd cet4-dual-practice
npm install
cp .env.example .env   # 可选：什么都不配也能跑（默认本机免登录）
npm start
# 打开 http://127.0.0.1:3000/words/
```

环境要求：Node.js ≥ 18（或 Docker）。数据目录首次运行时自动创建。

## 数据与导入

- **进度与词表是两套数据**：进度（每词 SRS 状态、答题记录）只按单词
  本身存放在 `DATA_DIR`；词表是内容数据。**导入词表永远不会覆盖进度**：
  导入是幂等的——重复导入同一词表包只更新词条内容，已学进度、答题
  记录一条不动；换设备或清缓存后，进度可由服务端记录流重建。
- **备份**：停服后整体拷贝 `DATA_DIR` 即可（服务运行中不要裸拷贝
  正在写入的 JSON 文件）。
- **导入你自己的词表**：两种方式——
  1. 词表包（推荐）：按 [`packs/README.md`](packs/README.md) 的 JSON
     格式准备词表包，运行 `node scripts/import-pack.js 你的包.json`，
     刷新页面后在「词表分级」里勾选启用。
  2. 直接替换内置词表：编辑 `public/words/words-data.js` 的
     `window.WORDS_SEED` 数组（字段顺序：英文、释义、音标、例句、
     联想画面）；词表总数变化时同步改 `server.js` 的 `TOTAL_WORDS`。
- **音频**：发音 MP3 未随仓库分发。没有本地音频时发音自动降级到
  在线词典语音 → 系统 TTS；自备音频按 `<单词>.mp3` 放进
  `public/words/audio/` 即可（注意你所用音频的授权）。

## 词表分级

词表按学段分级管理：`小学 / 初中 / 高中 / 四级 / 六级 / 考研 / 专业`。
内置词表为四级（3852 词）；仓库另附四个由 ECDICT 标签生成的词表包：
初中（1603 词，`packs/junior.pack.json`）、高中（3677 词，
`packs/senior.pack.json`）、六级（5407 词，`packs/cet6.pack.json`）、
考研（4801 词，`packs/kaoyan.pack.json`），用导入脚本装入即可启用。
另按**教材版本**提供小学与初中词表包（选词范围为各版本教材词汇名单，
释义/音标仍出自 ECDICT）：译林版（小学 875 / 初中 1945）、人教版 PEP
（762 / 2436）、外研版（979 / 1948）、北师大版（782 / 2227）、沪教版·
牛津上海版（579 / 1635），共 10 个包（`packs/<版本>-<学段>.pack.json`）。
导入词表包后，前端「词表分级」处可勾选启用哪些分级——**新词只从
已启用的分级里出，已学词的到期复习不受开关影响**。各分级在开源
数据源中的可得性与授权状态见
[`DATA_LICENSES.md`](DATA_LICENSES.md) 第二节。

## 配置表

全部配置走环境变量（或同目录 `.env`），详见 `.env.example`：

| 配置项 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务端口 |
| `HOST` | `127.0.0.1` | 监听地址；远程/容器部署才改 `0.0.0.0` |
| `DATA_DIR` | `./data` | 学习数据与词表包目录 |
| `AUTH_MODE` | `off` | 登录关卡：`off`（直通）/ `password`（密码登录），见下节 |
| `ADMIN_PASSWORD` | 空 | 管理员密码（`AUTH_MODE=password` 时必填） |
| `ALLOW_OPEN_BIND` | 空 | 显式设 `1` 才允许「off + 非回环绑定」（见下节） |
| `IP_HASH_SALT` | `words-app-salt` | 限流用的 IP 哈希盐（不存明文 IP） |
| `TRUST_PROXY` | `false` | 在反向代理后部署时设 `true` |
| `DEEPSEEK_API_KEY` | 空 | 造句 AI 批改的 API key（可选） |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com/v1` | 可换任何 OpenAI 兼容端点 |
| `DEEPSEEK_MODEL` | `deepseek-chat` | 批改用模型名 |
| `NOTION_TOKEN` / `NOTION_DATABASE_ID` | 空 | 整轮日志同步 Notion（可选，两项都配才启用） |

旧变量 `REQUIRE_LOGIN=true` 仍兼容（等价于 `AUTH_MODE=password`），
新部署请用 `AUTH_MODE`。

## 登录关卡（显式开关 + 启动自检）

`AUTH_MODE` 只有两个显式取值，不做任何「自动判断」：

- **`off`（默认）**：接口直通，适合本机/可信内网。配套**启动自检**：
  若同时把 `HOST` 绑到非回环地址（如 `0.0.0.0`），服务会打印明确
  错误并**拒绝启动**——防止学习数据无保护地暴露在网络上。唯一例外
  是显式设置 `ALLOW_OPEN_BIND=1`（如 Docker 本机模板：容器内绑
  `0.0.0.0`、宿主机只发布 `127.0.0.1`）。
- **`password`**：所有学习接口要求先在 `/admin.html` 登录
  （密码 = `ADMIN_PASSWORD`，失败 5 次锁 10 分钟，会话 12 小时）；
  未配置 `ADMIN_PASSWORD` 时启动自检同样**拒绝启动**。

两种模式共用**同一个本地用户身份与同一份数据**：切换模式只是换了
一道门，进度不会丢、不会「变成另一个人」。

## 数据授权

代码以 MIT 发布；**数据逐项授权见 [`DATA_LICENSES.md`](DATA_LICENSES.md)**，
此处如实摘要当前内置词库（3852 词）的状态：

- **选词名单、中文释义、音标**：已核清——以开源词库 ECDICT（MIT）的
  `cet4` 标签集与释义/音标字段为底本（释义做了节选与标点调整，
  音标做了 IPA 规范化转写），可随仓库分发。
- **联想画面、P 级名单、易混词组、句型库**：本项目自制，随代码 MIT。
- **例句**：**v1 不内置**——原例句已证实部分出自商业版权词典
  （《Longman 当代英语词典》），未获授权，已全部撤下、不随 v1 分发。
  例句功能保留，支持自行导入自制/已授权例句；自制例句将在后续
  版本补入。详见 `DATA_LICENSES.md`。

学习数据（你的进度与记录）永远只属于你：`.gitignore` 已排除运行时
数据目录，仓库内的 `data/examples/` 只有空结构示例。

## 目录结构

```
.
├── server.js                  # 独立后端（Express）：学习数据接口 + 词表包 + 静态托管
├── Dockerfile / docker-compose.local.yml / docker-compose.remote.yml
├── packs/                     # 词表包格式说明 + 考纲包（ECDICT 生成）+ 五个教材版本的小学/初中包 + 初中示例包
├── scripts/import-pack.js     # 词表包导入脚本（校验 + 幂等导入）
├── public/
│   ├── admin.html             # 登录页（AUTH_MODE=password 时用）
│   └── words/                 # 前端（原生 JS，无构建步骤，PWA）
│       ├── index.html / app.js / styles.css / sw.js / manifest.webmanifest
│       ├── words-data.js      # 内置四级词表（3852 词）
│       └── icons/
├── data/examples/             # 数据文件空结构示例
├── DATA_LICENSES.md           # 数据逐项授权清单
└── SECURITY.md
```

## 接口一览

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/admin/me` | 登录状态（`off` 模式恒为已登录，含本地用户 ID） |
| `POST /api/admin/login` / `logout` | 登录 / 退出 |
| `GET /api/study/packs` / `GET /api/study/packs/:id` | 词表包清单 / 包内词条 |
| `GET /api/study/progress` | 进度快照 + 最慢词 Top10 |
| `POST /api/study/answers` | 逐条提交答题记录（批量、去重、聚合 SRS） |
| `POST /api/study/log` | 整轮摘要存档（+ 可选 Notion 同步） |
| `POST /api/study/sentence-check` | 造句 AI 批改（未配置 key 返回 503） |
| `POST /api/study/hook-request`、`GET /api/study/hook-requests` | 画面联想请求登记/读取 |
| `POST /api/study/word-note`、`POST /api/study/word-mark`、`GET /api/study/word-notes` | 单词笔记与顽固标记 |
| `POST /api/study/assoc` | 写回/删除某词的联想画面 |

## 免责声明

本项目为个人开源学习工具，**与大学英语四、六级考试（CET）主办方
没有任何隶属或授权关系**；「CET-4」仅用于描述词表的适用考试范围。

## 许可证

代码：MIT，见 [LICENSE](LICENSE)。数据：见 [DATA_LICENSES.md](DATA_LICENSES.md)。
