# 词间背词（Words Study App）

一个为 CET-4（大学英语四级）设计的背词 Web 应用：**3852 词全量词表 + 双轨学习（认脸 / 拼写）+ 间隔重复（SRS）**，离线可用（PWA），进度本地优先、服务端同步备份。

前端是纯静态页面（原生 JS，无构建步骤），后端是一个零数据库的 Node.js（Express）服务，学习数据全部落在几个 JSON 文件里，部署和迁移都很轻。

## 功能一览

- **四种练习模式**：闪卡、选择、拼写、听音，外加「造句」产出关（可选 AI 批改）
- **六关闯关（Ladder）**：每个词按顺序过关，终检关通过才算学会并推进复习日期
  1. 认读 英→汉
  2. 认读 中→英
  3. 听音识义
  4. 拼写 中→英（仅 P 级词）
  5. 终检 · 认读（仅 R 级词）
  6. 终检 · 造句（仅 P 级词）
- **双轨分级（R / P）**：见下方设计说明
- **间隔重复**：阶段 0–6，复习间隔 1 / 2 / 4 / 7 / 15 / 30 / 60 天，到期自动回炉
- **犹豫监控**：记录每题作答毫秒数，统计「最慢的词」Top 10，慢词优先治理
- **画面联想**：给难词编/配一句联想画面；编不出来可以登记「想要画面」请求，由外部工具写回
- **顽固词标记与单词笔记**：长按/按钮标记「老记不住」，可给单个词留言
- **发音**：本地 MP3（自备，见「音频文件」）→ 有道词典语音 → 百度 TTS → 系统 TTS 的多级降级链
- **PWA**：可安装到手机主屏；词库数据独立缓存，断网照常学习
- **可选集成**：
  - 每轮学习日志同步到 Notion 数据库（需配置）
  - 造句关 AI 批改（需配置 DeepSeek API key；不配则自动落回自评）

## 设计：为什么是「双轨」

四级考试对单词的要求其实分两种：**绝大多数词只需要「认脸」**（阅读/听力里见到能反应出意思），**少数核心词才需要会拼写、会造句**（翻译/写作里要产出）。把 3852 个词全部按「拼写默写」标准去背，是效率最低的打法。

因此本应用把词表分成两轨：

| 轨道 | 定位 | 过关标准 |
| --- | --- | --- |
| **R 级（认读轨）** | 绝大多数词 | 认读终检（第 5 关）：英→汉认读达标 |
| **P 级（产出轨）** | 少数核心词 | 拼写（第 4 关）+ 造句终检（第 6 关）双过 |

配合两条原则：

- **先猜后看**：认读先凭印象选/答，错了再看释义，不把时间花在「背了但没考」的深度上
- **硬性截断**：每日学习有量、到期词优先，新词流入受控，避免「学过的全忘了」

每答一题，前端都会把一条记录发给后端；后端按记录在服务端重新聚合出每词的 SRS 状态（阶段、到期时间、对错计数），进度快照只是缓存，**记录流才是真相来源**——这意味着换设备、清缓存后，进度都能从记录重建。

## 目录结构

```
.
├── server.js                 # 独立后端（Express）：学习数据接口 + 静态托管
├── package.json
├── .env.example              # 配置示例（复制为 .env 使用）
├── public/
│   ├── admin.html            # 管理员登录页（仅 REQUIRE_LOGIN=true 时需要）
│   └── words/                # 背词应用前端（挂载在 /words/）
│       ├── index.html
│       ├── app.js            # 应用逻辑（原生 JS，无构建）
│       ├── styles.css
│       ├── sw.js             # Service Worker（PWA 离线缓存）
│       ├── manifest.webmanifest
│       ├── words-data.js     # 3852 词表（单词/释义/音标/例句/联想画面 + 句型库）
│       └── icons/            # PWA 图标
└── data/
    └── examples/             # 数据文件结构示例（空数据，非真实进度）
```

运行时数据（写在 `DATA_DIR`，默认 `./data/`，已被 .gitignore 排除）：

| 文件 | 内容 |
| --- | --- |
| `words-progress.json` | 进度快照：每词 SRS 状态 + 统计（由记录聚合生成） |
| `words-records.jsonl` | 逐条答题记录（只增不改，去重后聚合） |
| `words-timing.json` | 每词答题耗时聚合（犹豫监控） |
| `word-notes.json` | 「老记不住」标记 + 单词笔记 |
| `hook-requests.json` | 「想要画面联想」请求名单 |

## 部署 / 导入步骤

环境要求：Node.js ≥ 18。

```bash
# 1. 取得代码
git clone <本仓库地址> words-site && cd words-site

# 2. 安装依赖（只有一个 express）
npm install

# 3. 配置（可选：不配也能跑，默认无登录关卡、本地存数据）
cp .env.example .env
# 按需编辑 .env，例如设置 ADMIN_PASSWORD、DEEPSEEK_API_KEY

# 4. 启动
npm start
# 打开 http://localhost:3000/words/
```

数据目录首次运行时自动创建；`data/examples/` 里是各数据文件的**空结构示例**，仅供了解格式，程序不需要它们也能启动（无进度时返回空进度）。

反向代理（可选）：用 nginx 把本站反代出去时，在 `.env` 里设 `TRUST_PROXY=true`，限流会按真实访客 IP 计算。Service Worker 要求 HTTPS（localhost 除外）才能注册，正式部署请上 HTTPS。

### 导入自己的词表

词表在 `public/words/words-data.js`，格式为 `window.WORDS_SEED = [[英文, 释义, 音标, [[例句英, 例句中], ...], 联想画面], ...]`，文件后半部分还有句型库与分级名单。替换成你自己的词表数组即可（保持字段顺序）；词表总数变化时，后端 `server.js` 顶部的 `TOTAL_WORDS` 常量改成实际数量（仅影响统计口径）。

### 音频文件（未包含在本仓库）

单词发音 MP3（约 3852 个、50+ MB）与背景音乐**没有随仓库分发**。没有它们也能用：发音会自动降级到在线词典语音与系统 TTS，背景音乐静默跳过。若想自备本地发音，把 MP3 按 `<单词>.mp3` 命名放进 `public/words/audio/` 即可（链首第一级就是同源本地文件）；背景音乐放在 `public/words/bgm/`（文件名见 `index.html` 中的 TRACKS 列表，注意所选曲目的授权）。

## 配置项清单

全部配置走环境变量（或同目录 `.env` 文件），详见 `.env.example`：

| 配置项 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务端口 |
| `DATA_DIR` | `./data` | 学习数据目录 |
| `REQUIRE_LOGIN` | `false` | **登录关卡开关**，见下节 |
| `ADMIN_PASSWORD` | 空 | 管理员密码（仅关卡开启时用） |
| `IP_HASH_SALT` | `words-app-salt` | 限流用的 IP 哈希盐（不存明文 IP） |
| `TRUST_PROXY` | `false` | 在反向代理后部署时设 `true` |
| `DEEPSEEK_API_KEY` | 空 | 造句 AI 批改的 API key（可选） |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com/v1` | 可换任何 OpenAI 兼容端点 |
| `DEEPSEEK_MODEL` | `deepseek-chat` | 批改用模型名 |
| `NOTION_TOKEN` | 空 | Notion 集成密钥（可选，与下一项同时配才启用） |
| `NOTION_DATABASE_ID` | 空 | 日志目标数据库 ID；库需含列：名称/日期/模式/方向/词数/正确率/用时分钟/平均秒 |

## 登录关卡（可选开关）

学习接口默认**不设登录**：任何能打开页面的人都能同步进度——这适合个人自用/内网部署，也是本仓库的默认形态。

若要公网部署并保护学习数据，在 `.env` 里打开关卡：

```ini
REQUIRE_LOGIN=true
ADMIN_PASSWORD=你的强密码
```

开启后：

- 所有 `/api/study/*` 接口要求先登录，未登录返回 401，前端会弹出登录提示横幅
- 登录页在 `/admin.html`（本仓库已附带一个极简版），密码即 `ADMIN_PASSWORD`
- 登录带失败限流（同来源 5 次失败锁定 10 分钟），会话有效期 12 小时（内存会话，服务重启需重新登录）

**部署者可自行选择开或关**：关卡只影响「谁能读写服务端进度」，不影响前端本地学习功能（离线进度一直在浏览器本地，服务端只是同步副本）。

## 接口一览

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/admin/me` | 登录状态（关卡关闭时恒为已登录） |
| `POST /api/admin/login` / `logout` | 登录 / 退出 |
| `GET /api/study/progress` | 进度快照 + 最慢词 Top10 |
| `POST /api/study/answers` | 逐条提交答题记录（批量、去重、聚合 SRS） |
| `POST /api/study/log` | 整轮摘要存档（+ 可选 Notion 同步） |
| `POST /api/study/sentence-check` | 造句 AI 批改（未配置 key 返回 503） |
| `POST /api/study/hook-request`、`GET /api/study/hook-requests` | 画面联想请求登记/读取 |
| `POST /api/study/word-note`、`POST /api/study/word-mark`、`GET /api/study/word-notes` | 单词笔记与顽固标记 |
| `POST /api/study/assoc` | 写回/删除某词的联想画面 |

## 许可证

代码部分 MIT（见 [LICENSE](LICENSE)）。词表数据（单词、释义、音标、例句）来源于公开词表与词典资料的整理，权利归各自来源所有。
