/**
 * 四级双练 · 独立后端服务
 * ============================================================
 * 只负责单词学习相关的接口：
 *
 *   账号（仅当 AUTH_MODE=password 时启用；AUTH_MODE=off 时接口直通）：
 *     POST /api/admin/login          密码登录（密码读环境变量 ADMIN_PASSWORD）
 *     POST /api/admin/logout         退出
 *     GET  /api/admin/me             查询登录状态
 *
 *   词表包：
 *     GET  /api/study/packs          已导入的词表包清单（含内置四级包）
 *     GET  /api/study/packs/:id      某个词表包的全部词条
 *
 *   学习数据：
 *     GET  /api/study/progress       读取进度快照（+ 最慢词 Top10）
 *     POST /api/study/answers        逐条提交答题记录（服务端聚合 SRS 状态）
 *     POST /api/study/log            整轮摘要 + 保存进度（可选同步 Notion）
 *     POST /api/study/sentence-check 造句 AI 批改（需配置 DEEPSEEK_API_KEY）
 *     POST /api/study/hook-request   「想要一个画面联想」请求登记
 *     GET  /api/study/hook-requests  读取请求名单
 *     POST /api/study/word-note      给某个词留一条笔记
 *     POST /api/study/word-mark      标记/取消「老记不住」
 *     GET  /api/study/word-notes     读取全部标记与笔记
 *     POST /api/study/assoc          写回/删除某个词的联想画面
 *
 *   静态页面：public/ 目录（背词应用在 /words/，登录页在 /admin.html）
 *
 * 配置全部走环境变量（见 .env.example）。启动：node server.js
 */

const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ============================================================
// ① 读取配置（环境变量；若同目录有 .env 则先加载，零依赖实现）
// ============================================================
try {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      const i = line.indexOf('=');
      if (i > 0) {
        const k = line.slice(0, i).trim();
        if (k && !(k in process.env)) process.env[k] = line.slice(i + 1).trim();
      }
    }
  }
} catch (e) { /* .env 读不到就只用真实环境变量 */ }

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
// 登录关卡（显式开关，不做自动判断）：
//   AUTH_MODE=off      接口直通（默认，仅适合本机/可信内网）
//   AUTH_MODE=password 必须先在 /admin.html 用 ADMIN_PASSWORD 登录
// 兼容旧变量：未设 AUTH_MODE 时，REQUIRE_LOGIN=true 等价于 password。
const AUTH_MODE = (() => {
  const v = String(process.env.AUTH_MODE || '').toLowerCase();
  if (v === 'off' || v === 'password') return v;
  return /^(1|true|yes)$/i.test(process.env.REQUIRE_LOGIN || '') ? 'password' : 'off';
})();
const REQUIRE_LOGIN = AUTH_MODE === 'password';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
// 监听地址：默认只绑回环（127.0.0.1）。容器内需绑 0.0.0.0 时显式设置。
const HOST = process.env.HOST || '127.0.0.1';
// 明确知晓风险时才允许「关登录 + 非回环绑定」（如 Docker 本地模板：
// 容器内绑 0.0.0.0、但宿主机只把端口发布到 127.0.0.1）。
const ALLOW_OPEN_BIND = /^(1|true|yes)$/i.test(process.env.ALLOW_OPEN_BIND || '');
// 本地用户 ID：本应用是单用户自托管，两种登录模式共用同一个本地用户
// 身份与同一份数据，切换模式不会「丢数据」。
const LOCAL_USER_ID = 'local';
const IP_HASH_SALT = process.env.IP_HASH_SALT || 'words-app-salt';
// 造句批改（可选）：DeepSeek 官方 API，任何 OpenAI 兼容端点也可（改 BASE_URL）。
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || '';
const DEEPSEEK_BASE_URL = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
// 整轮日志同步 Notion（可选）：两个都配了才启用。
const NOTION_TOKEN = process.env.NOTION_TOKEN || '';
const NOTION_DATABASE_ID = process.env.NOTION_DATABASE_ID || '';

const PROGRESS_DIR = DATA_DIR;
const PROGRESS_FILE = path.join(PROGRESS_DIR, 'words-progress.json');
const RECORDS_FILE = path.join(PROGRESS_DIR, 'words-records.jsonl');
const TIMING_FILE = path.join(PROGRESS_DIR, 'words-timing.json');
const HOOK_REQUESTS_FILE = path.join(PROGRESS_DIR, 'hook-requests.json');
const WORD_NOTES_FILE = path.join(PROGRESS_DIR, 'word-notes.json');
const TOTAL_WORDS = 3852;
// 词表包目录：DATA_DIR/packs/<id>.json，由 scripts/import-pack.js 写入。
const PACKS_DIR = path.join(DATA_DIR, 'packs');
const PACK_LEVELS = ['小学', '初中', '高中', '四级', '六级', '考研', '专业'];

// ============================================================
// ② 工具函数
// ============================================================

// 把 IP 加盐哈希 —— 用于限流，不存明文 IP（保护访客隐私）
function hashIp(ip) {
  return crypto.createHash('sha256').update(IP_HASH_SALT + ip).digest('hex').slice(0, 32);
}

// ============================================================
// ③ 登录关卡（AUTH_MODE=password 时才生效）
//    会话存在内存里（重启服务会掉线，个人使用够用）
// ============================================================
const sessions = new Map();   // token -> 过期时间戳
const SESSION_HOURS = 12;

function sessionValid(req) {
  const token = (req.headers.cookie || '')
    .split(';').map((s) => s.trim())
    .find((s) => s.startsWith('admin_token='));
  const value = token ? token.slice('admin_token='.length) : null;
  const exp = value ? sessions.get(value) : null;
  if (exp && exp < Date.now()) { sessions.delete(value); return false; }
  return !!exp;
}

// 只判断不拦截（供接口内部区分权限用）
function isAdmin(req) {
  if (!REQUIRE_LOGIN) return true;
  return sessionValid(req);
}

function requireAdmin(req, res, next) {
  if (!REQUIRE_LOGIN) return next();
  if (!sessionValid(req)) {
    return res.status(401).json({ error: '未登录或已过期' });
  }
  next();
}

// 登录失败限流（防爆破）：同一来源连续失败 5 次 → 锁 10 分钟
const loginFails = new Map();   // ipHash -> { count, until }
const MAX_FAILS = 5;
const LOCK_MS = 10 * 60 * 1000;

// ============================================================
// ④ Web 服务
// ============================================================
const app = express();
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', true);
app.use(express.json({ limit: '14mb' }));

// ---- 静态页面（背词应用 + 登录页）----
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => res.redirect('/words/'));

// ---- 登录 / 退出 / 登录状态 ----
app.post('/api/admin/login', (req, res) => {
  if (!REQUIRE_LOGIN) return res.json({ ok: true, loginRequired: false, user: LOCAL_USER_ID });
  if (!ADMIN_PASSWORD) {
    return res.status(500).json({ error: '服务器未设置 ADMIN_PASSWORD' });
  }
  const ip = hashIp(req.ip || 'unknown');
  const now = Date.now();
  for (const [k, v] of loginFails) if (v.until && v.until < now) loginFails.delete(k);
  const rec = loginFails.get(ip);
  if (rec && rec.until > now) {
    const sec = Math.ceil((rec.until - now) / 1000);
    return res.status(429).json({
      error: `尝试次数过多，请 ${Math.ceil(sec / 60)} 分钟后再试`,
      lockedFor: sec,
    });
  }
  const pw = String(req.body.password || '');
  // 用 timingSafeEqual 防时序攻击
  const a = Buffer.from(pw);
  const b = Buffer.from(ADMIN_PASSWORD);
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) {
    const cur = loginFails.get(ip) || { count: 0, until: 0 };
    cur.count += 1;
    if (cur.count >= MAX_FAILS) {
      cur.until = now + LOCK_MS;
      cur.count = 0;
    }
    loginFails.set(ip, cur);
    const left = MAX_FAILS - (cur.count || MAX_FAILS);
    return res.status(401).json({
      error: cur.until > now
        ? `失败次数过多，已锁定 ${LOCK_MS / 60000} 分钟`
        : `密码错误（还可试 ${left} 次）`,
    });
  }
  loginFails.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + SESSION_HOURS * 3600 * 1000);
  res.setHeader('Set-Cookie',
    `admin_token=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}`);
  res.json({ ok: true, user: LOCAL_USER_ID });
});

app.post('/api/admin/logout', (req, res) => {
  const token = (req.headers.cookie || '').split(';').map((s) => s.trim())
    .find((s) => s.startsWith('admin_token='));
  if (token) sessions.delete(token.slice('admin_token='.length));
  res.setHeader('Set-Cookie', 'admin_token=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/admin/me', (req, res) => {
  if (!REQUIRE_LOGIN) return res.json({ ok: true, loggedIn: true, loginRequired: false, user: LOCAL_USER_ID });
  if (!sessionValid(req)) return res.status(401).json({ error: '未登录或已过期' });
  res.json({ ok: true, loggedIn: true, loginRequired: true, user: LOCAL_USER_ID });
});

// ============================================================
// ⑤ 进度快照：清洗 + 保存 + 读取
//    前端每轮结束 + 手动「同步进度」时 POST { progressOnly?, progress }
//    到 /api/study/log，只存单词进度（id/en + SRS 状态），不存任何密钥。
// ============================================================
// 批次关卡进度快照（可选字段）：只保留有界、干净的名单后随进度文档存下；
// 旧客户端不带这个字段时保存结果与旧版完全一致。
function sanitizeBatchProg(b) {
  if (!b || typeof b !== 'object' || !Array.isArray(b.ens)) return null;
  const ens = b.ens.filter((x) => typeof x === 'string' && x.trim()).map((x) => String(x).trim()).slice(0, 100);
  if (!ens.length) return null;
  const inBatch = new Set(ens);
  const cleared = {};
  const rc = b.cleared && typeof b.cleared === 'object' ? b.cleared : {};
  for (let k = 1; k <= 7; k++) {
    const arr = Array.isArray(rc[k]) ? rc[k].filter((x) => typeof x === 'string' && inBatch.has(x)) : [];
    cleared[k] = Array.from(new Set(arr)).slice(0, 100);
  }
  // 保留 streaks（连对进度）与 score（本组答对/答错累计）
  const streaks = {};
  const rs = b.streaks && typeof b.streaks === 'object' ? b.streaks : {};
  for (let k = 1; k <= 7; k++) {
    const per = rs[k] && typeof rs[k] === 'object' ? rs[k] : {};
    const cleanPer = {};
    Object.keys(per).forEach((en) => {
      const n = Math.floor(+per[en] || 0);
      if (inBatch.has(en) && n >= 1) cleanPer[en] = Math.min(9, n);
    });
    if (Object.keys(cleanPer).length) streaks[k] = cleanPer;
  }
  const rsc = b.score && typeof b.score === 'object' ? b.score : {};
  const score = { right: Math.max(0, Math.min(10000, Math.floor(+rsc.right || 0))),
    fuzzy: Math.max(0, Math.min(10000, Math.floor(+rsc.fuzzy || 0))),
    wrong: Math.max(0, Math.min(10000, Math.floor(+rsc.wrong || 0))) };
  return { ens, cleared, streaks, score, updatedAt: +b.updatedAt || 0 };
}

function saveWordsProgress(progress) {
  if (!progress || typeof progress !== 'object') return { saved: false, reason: 'bad payload' };
  if (!Array.isArray(progress.words)) return { saved: false, reason: 'bad payload' };
  if (progress.words.length > 5000) return { saved: false, reason: 'payload too large' };
  if (progress.words.length === 0) { try { const cur = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8')); if (cur && Array.isArray(cur.words) && cur.words.length > 0) return { saved: false, reason: 'empty-guard' }; } catch (e) {} }
  const doc = {
    updated: progress.updated || new Date().toISOString(),
    total: +progress.total || 0,
    counts: progress.counts && typeof progress.counts === 'object' ? progress.counts : {},
    stats: progress.stats && typeof progress.stats === 'object' ? progress.stats : {},
    words: progress.words
      .filter((w) => w && typeof w.en === 'string' && w.en.trim())
      .slice(0, 5000)
      .map((w) => ({
        en: String(w.en).trim(),
        stage: Math.max(0, Math.min(6, +w.stage || 0)),
        due: +w.due || 0,
        wrong: Math.max(0, +w.wrong || 0),
        seen: Math.max(0, +w.seen || 0),
        right: Math.max(0, +w.right || 0),
        streak: Math.max(0, +w.streak || 0),
        last: +w.last || 0
      }))
  };
  const batchBp = sanitizeBatchProg(progress.batch);
  if (batchBp) doc.batch = batchBp;
  // 重置队列 + R-only 降级名单：服务端按「有字段就替换、无字段保留旧值」处理，
  // 旧客户端不带这两个字段时，文件里的旧值不被清掉。
  let cur = null;
  try { cur = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8')); } catch (e) {}
  if (Array.isArray(progress.resetQueue)) {
    // 锚点三字段 + 回测排期（anchor_created/tested/passed/test_due/fails）。
    // 旧客户端不带这些字段时逐字段继承文件里的旧值，绝不把已排好的回测任务洗掉。
    const curRqByEn = new Map();
    if (cur && Array.isArray(cur.resetQueue)) cur.resetQueue.forEach((x) => { if (x && typeof x.en === 'string') curRqByEn.set(x.en.trim(), x); });
    const inheritNum = (v, prev) => (v != null && isFinite(+v) && +v >= 0) ? +v : (prev != null && isFinite(+prev) && +prev >= 0 ? +prev : 0);
    doc.resetQueue = progress.resetQueue
      .filter((x) => x && typeof x.en === 'string' && x.en.trim())
      .slice(0, 100)
      .map((x) => {
        const prev = curRqByEn.get(String(x.en).trim()) || {};
        const lastAnchorAt = +x.lastAnchorAt || +x.addedAt || 0;
        return {
          en: String(x.en).trim(),
          anchor: typeof x.anchor === 'string' ? String(x.anchor).slice(0, 200) : '',
          addedAt: +x.addedAt || 0,
          reason: typeof x.reason === 'string' ? String(x.reason).slice(0, 40) : '',
          tries: Math.max(0, Math.min(9, Math.floor(+x.tries || 0))),
          lastAnchorAt,
          anchor_created: inheritNum(x.anchor_created, prev.anchor_created) || (+prev.lastAnchorAt || +prev.addedAt || 0) || lastAnchorAt,
          anchor_tested: inheritNum(x.anchor_tested, prev.anchor_tested),
          anchor_passed: inheritNum(x.anchor_passed, prev.anchor_passed),
          // 不变量：已通过 ⇒ 排期清零（关闭），残留旧排期一律抹掉。
          anchor_test_due: inheritNum(x.anchor_passed, prev.anchor_passed) > 0 ? 0 : inheritNum(x.anchor_test_due, prev.anchor_test_due),
          anchor_fails: Math.max(0, Math.min(9, Math.floor(inheritNum(x.anchor_fails, prev.anchor_fails))))
        };
      });
  } else if (cur && Array.isArray(cur.resetQueue)) doc.resetQueue = cur.resetQueue;
  if (Array.isArray(progress.rOnly)) {
    doc.rOnly = Array.from(new Set(progress.rOnly.filter((x) => typeof x === 'string').map((x) => x.trim()).filter(Boolean))).slice(0, 100);
  } else if (cur && Array.isArray(cur.rOnly)) doc.rOnly = cur.rOnly;
  try {
    fs.mkdirSync(PROGRESS_DIR, { recursive: true });
    const tmp = PROGRESS_FILE + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(doc), 'utf8');
    fs.renameSync(tmp, PROGRESS_FILE);
    return { saved: true, words: doc.words.length };
  } catch (e) {
    return { saved: false, reason: e.message };
  }
}

function loadProgressDoc() {
  try {
    const d = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8'));
    if (d && Array.isArray(d.words)) return d;
  } catch (e) {}
  return { updated: '', total: TOTAL_WORDS, counts: {}, stats: { total: 0, correct: 0, minutes: 0, days: {} }, words: [] };
}

app.get('/api/study/progress', requireAdmin, (req, res) => {
  try {
    const raw = fs.readFileSync(PROGRESS_FILE, 'utf8');
    // 最慢词 Top10（犹豫聚合），与进度文档同接口返回。
    return res.json({ ok: true, progress: JSON.parse(raw), slowestTop10: slowestTop10() });
  } catch (e) {
    return res.json({ ok: true, progress: null, slowestTop10: [] });
  }
});

// ============================================================
// ⑥ 逐条答题记录
//   每答一题一条记录，追加存 data/words-records.jsonl（只增不改）；
//   按 en|ts|stage|mode|ok 去重，重复提交不会重复计数。
//   每词聚合（seen/right/wrong/stage/due）由记录推导，写回 words-progress.json：
//     · adv（闯关过关）→ stage+1、due 按间隔推后
//     · reset（闯关答错）→ stage 归 0、due 立刻到期
//     · legacy（旧版整轮摘要拆条）且 ts 不晚于该词 last+3 分钟 → 视为已由
//       快照同步过，只存档不重复计聚合。
// ============================================================
const SRS_INTERVALS = [1, 2, 4, 7, 15, 30, 60];
const DAY_MS = 86400000;
const recordKeys = new Set();
function recordKey(r) { return [r.en, r.ts, r.stage, r.mode, r.ok ? 1 : 0, r.snapshot ? 1 : 0].join('|'); }
try {
  if (fs.existsSync(RECORDS_FILE)) {
    for (const line of fs.readFileSync(RECORDS_FILE, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const r = JSON.parse(line); if (r && r.en) recordKeys.add(recordKey(r)); } catch (e) {}
    }
    console.log('答题记录已加载去重键', recordKeys.size, '条');
  }
} catch (e) { console.warn('records load failed:', e.message); }

function applyRecords(recs) {
  const doc = loadProgressDoc();
  if (!doc.stats || typeof doc.stats !== 'object') doc.stats = { total: 0, correct: 0, minutes: 0, days: {} };
  if (!doc.stats.days || typeof doc.stats.days !== 'object') doc.stats.days = {};
  const byEn = new Map(doc.words.map((w) => [w.en, w]));
  let applied = 0;
  for (const r of recs) {
    let w = byEn.get(r.en);
    if (!w) {
      w = { en: r.en, stage: 0, due: 0, wrong: 0, seen: 0, right: 0, streak: 0, last: 0 };
      byEn.set(r.en, w);
      doc.words.push(w);
    }
    if (r.legacy && r.ts <= (w.last || 0) + 180000) continue;   // 已由快照同步过，不重复计数
    w.seen++;
    // 模糊（fuzzy）：不算对也不算错，不推进 stage，复习间隔减半（至少明天）。
    if (r.fuzzy) {
      const curDays = SRS_INTERVALS[Math.min(w.stage || 0, SRS_INTERVALS.length - 1)] || 1;
      w.due = r.ts + Math.max(1, curDays / 2) * DAY_MS;
    } else if (r.ok) { w.right++; w.streak = (w.streak || 0) + 1; } else { w.wrong++; w.streak = 0; }
    if (r.ts > (w.last || 0)) w.last = r.ts;
    if (r.reset) { w.stage = 0; w.due = r.ts; w.streak = 0; }
    if (r.adv) { w.stage = Math.min(6, (w.stage || 0) + 1); w.due = r.ts + SRS_INTERVALS[w.stage] * DAY_MS; }
    const dk = new Date(r.ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
    const d = doc.stats.days[dk] || (doc.stats.days[dk] = { total: 0, correct: 0, count: 0 });
    d.total++; d.count++;
    doc.stats.total = (doc.stats.total || 0) + 1;
    if (r.ok && !r.fuzzy) { d.correct++; doc.stats.correct = (doc.stats.correct || 0) + 1; }
    applied++;
  }
  const nowMs = Date.now();
  const totalWords = doc.total || TOTAL_WORDS;
  doc.counts = {
    total: totalWords,
    studied: doc.words.length,
    mastered: doc.words.filter((w) => w.stage >= 4).length,
    due: doc.words.filter((w) => w.seen > 0 && w.due <= nowMs).length,
    fresh: totalWords - doc.words.length
  };
  doc.updated = new Date().toISOString();
  saveWordsProgress(doc);
  return applied;
}

// ============================================================
// ⑦ 犹豫监控：每词答题毫秒聚合（独立文件，避免进度快照回写时冲掉）。
//   data/words-timing.json：{ en: { totalMs, n, slowCount } }
//   slow = 单次 >= 15000ms。GET /api/study/progress 返回 slowestTop10。
//   识别快照记录只贡献计时，不参与计分/阶段推进。
// ============================================================
const SLOW_MS = 15000;
function loadTiming() {
  try {
    const t = JSON.parse(fs.readFileSync(TIMING_FILE, 'utf8'));
    if (t && typeof t === 'object') return t;
  } catch (e) {}
  return {};
}
function saveTiming(t) {
  try {
    fs.mkdirSync(PROGRESS_DIR, { recursive: true });
    const tmp = TIMING_FILE + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(t), 'utf8');
    fs.renameSync(tmp, TIMING_FILE);
  } catch (e) { console.warn('timing save failed:', e.message); }
}
function slowestTop10() {
  const t = loadTiming();
  const doc = loadProgressDoc();
  const byEn = new Map(doc.words.map((w) => [w.en, w]));
  const out = [];
  for (const en of Object.keys(t)) {
    const a = t[en];
    if (!a || !a.n) continue;
    const avgMs = Math.round(a.totalMs / a.n);
    if (!(a.slowCount > 0 || avgMs >= SLOW_MS)) continue;
    const w = byEn.get(en);
    out.push({ en, avgMs, n: a.n, slowCount: a.slowCount || 0, wrong: w ? (w.wrong || 0) : 0, stage: w ? (w.stage || 0) : 0 });
  }
  out.sort((x, y) => y.avgMs - x.avgMs);
  return out.slice(0, 10);
}

const answersHits = new Map();   // ipHash -> [时间戳]，简单限流防滥用
app.post('/api/study/answers', requireAdmin, (req, res) => {
  try {
    const ip = hashIp(req.ip || 'unknown');
    const nowMs = Date.now();
    const hits = (answersHits.get(ip) || []).filter((t) => nowMs - t < 60000);
    if (hits.length >= 120) return res.status(429).json({ error: '太频繁了，稍后再试' });
    hits.push(nowMs);
    answersHits.set(ip, hits);

    const list = Array.isArray(req.body && req.body.records) ? req.body.records.slice(0, 500) : [];
    const fresh = [];
    let skipped = 0;
    for (const raw of list) {
      if (!raw || typeof raw.en !== 'string' || !raw.en.trim() || !(+raw.ts > 0)) { skipped++; continue; }
      const r = {
        en: String(raw.en).trim().slice(0, 80),
        stage: Math.max(0, Math.min(7, +raw.stage || 0)),
        mode: String(raw.mode || '').slice(0, 16),
        dir: String(raw.dir || '').slice(0, 8),
        ok: !!raw.ok,
        ts: +raw.ts,
        adv: raw.adv ? 1 : 0,
        reset: raw.reset ? 1 : 0,
        legacy: raw.legacy ? 1 : 0,
        // 犹豫毫秒（旧客户端无此字段时缺失，不报错）；snapshot 为识别
        // 快照（只贡献计时，不计分、不推进阶段）。
        ms: (raw.ms != null && +raw.ms >= 0) ? Math.min(600000, Math.round(+raw.ms)) : undefined,
        snapshot: raw.snapshot ? 1 : 0
      };
      const k = recordKey(r);
      if (recordKeys.has(k)) { skipped++; continue; }
      recordKeys.add(k);
      fresh.push(r);
    }
    let applied = 0;
    if (fresh.length) {
      fs.mkdirSync(PROGRESS_DIR, { recursive: true });
      fs.appendFileSync(RECORDS_FILE, fresh.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
      // 快照只存档 + 计时，不参与计分/阶段推进；其余记录正常聚合。
      const scored = fresh.filter((r) => !r.snapshot);
      applied = applyRecords(scored);
      // 犹豫毫秒聚合（全部记录含快照；无 ms 的旧记录跳过）。
      const withMs = fresh.filter((r) => r.ms != null && r.ms >= 0);
      if (withMs.length) {
        const t = loadTiming();
        let tChanged = false;
        for (const r of withMs) {
          const a = t[r.en] || (t[r.en] = { totalMs: 0, n: 0, slowCount: 0 });
          a.totalMs += r.ms;
          a.n += 1;
          if (r.ms >= SLOW_MS) a.slowCount += 1;
          tChanged = true;
        }
        if (tChanged) saveTiming(t);
      }
    }
    res.json({ ok: true, added: fresh.length, applied, skipped });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ============================================================
// ⑧ 整轮日志：保存进度快照 +（可选）同步一条到 Notion 数据库
//    Notion 同步需同时配置 NOTION_TOKEN 与 NOTION_DATABASE_ID；
//    未配置时只存本地进度，接口照常返回成功。
// ============================================================
app.post('/api/study/log', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    // 先存单词进度（不依赖 Notion；失败也不阻塞）
    let progressSaved = null;
    if (b.progress) progressSaved = saveWordsProgress(b.progress);
    if (b.progressOnly) return res.json({ ok: true, progressSaved });
    if (!NOTION_TOKEN || !NOTION_DATABASE_ID) {
      return res.json({ ok: true, notion: false, progressSaved, notionSkipped: 'not-configured' });
    }
    const modeName = ({ card: '闪卡', choice: '选择', spell: '拼写', listen: '听音' })[b.mode] || String(b.mode || '');
    const dirName = b.dir === 'zh2en' ? '中→英' : '英→中';
    const total = +b.total || 0;
    const right = +b.right || 0;
    const acc = total ? Math.round((right / total) * 100) : 0;
    const when = b.date || new Date().toISOString();
    const title = String(when).slice(0, 10) + ' · ' + modeName + ' · ' + total + ' 词 · ' + acc + '%';
    const words = Array.isArray(b.words) ? b.words.slice(0, 80) : [];
    const lines = words.map((w) => (w.ok ? '✅' : '❌') + ' ' + w.en + '  ' + ((+w.ms || 0) / 1000).toFixed(1) + 's').join('\n');
    const page = {
      parent: { database_id: NOTION_DATABASE_ID },
      properties: {
        '名称': { title: [{ text: { content: title.slice(0, 90) } }] },
        '日期': { date: { start: when } },
        '模式': { select: { name: modeName } },
        '方向': { select: { name: dirName } },
        '词数': { number: total },
        '正确率': { number: acc },
        '用时分钟': { number: +b.minutes || 0 },
        '平均秒': { number: +b.avgSec || 0 }
      },
      children: [
        { object: 'block', type: 'heading_3', heading_3: { rich_text: [{ type: 'text', text: { content: '逐词明细' } }] } },
        { object: 'block', type: 'code', code: { rich_text: [{ type: 'text', text: { content: (lines || '（无）').slice(0, 1900) } }], language: 'plain text' } }
      ]
    };
    const r = await fetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + NOTION_TOKEN, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' },
      body: JSON.stringify(page),
      signal: AbortSignal.timeout(15000)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ error: j.message || ('notion ' + r.status) });
    res.json({ ok: true, page: j.id, url: j.url, progressSaved });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ============================================================
// ⑨ 造句关 AI 批改
// POST /api/study/sentence-check
// 只批改、不写进度、不动 SRS。AI 通道：DeepSeek 官方 API
// （DEEPSEEK_API_KEY；也可换任何 OpenAI 兼容端点）。密钥只在
// 服务端使用，绝不下发前端。未配置密钥时返回 503，前端会
// 自动落回「自评」流程，不影响使用。
// ============================================================
const sentenceCheckRate = new Map(); // ipHash -> { count, resetAt }
app.post('/api/study/sentence-check', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const word = String(b.word || '').trim();
    const zh = String(b.zh || '').trim();
    const patternEn = String(b.patternEn || '').trim();
    const patternZh = String(b.patternZh || '').trim();
    const sentence = String(b.sentence || '').trim();
    if (!word || word.length > 40) return res.status(400).json({ ok: false, error: 'word 不合法' });
    if (zh.length > 200 || patternEn.length > 200 || patternZh.length > 200) {
      return res.status(400).json({ ok: false, error: '字段过长' });
    }
    if (!sentence) return res.status(400).json({ ok: false, error: '句子为空，先写一句' });
    if (sentence.length > 500) return res.status(400).json({ ok: false, error: '句子太长（上限 500 字符）' });
    if (!/[A-Za-z]/.test(sentence)) return res.status(400).json({ ok: false, error: '句子里没有英文' });

    // 简易限流：同一 IP 每分钟最多 20 次
    const ipKey = hashIp(req.ip || '');
    const now = Date.now();
    let rl = sentenceCheckRate.get(ipKey);
    if (!rl || rl.resetAt < now) { rl = { count: 0, resetAt: now + 60000 }; sentenceCheckRate.set(ipKey, rl); }
    rl.count += 1;
    if (sentenceCheckRate.size > 2000) sentenceCheckRate.clear();
    if (rl.count > 20) return res.status(429).json({ ok: false, error: '批改太频繁，稍等一分钟再试' });

    if (!DEEPSEEK_API_KEY) return res.status(503).json({ ok: false, error: 'AI 通道未配置（未设置 DEEPSEEK_API_KEY）' });

    const sys = '你是 CET-4 英语老师，批改学生用目标词套句型造的英文句子。只输出 JSON，不要任何其他文字。' +
      'JSON 字段：verdict（"correct"|"mostly"|"wrong"）、wordUsedCorrectly（布尔）、grammarOk（布尔）、' +
      'corrected（改好的完整英文句子）、explanation（一句中文说明哪里对或错，40 字内）。' +
      '批改标准：目标词拼写和用法对不对（词形变化如复数/时态算对）、是否放进给定句型、语法对不对、意思通不通。' +
      '宽容小瑕疵（冠词、标点、大小写）给 mostly；目标词没用/用错意思、句型没套上、语法错误导致意思不清给 wrong；全对给 correct。' +
      'corrected 保留学生原意和句型，只改错误处；全对时 corrected 就写原句。';
    const user = '目标词：' + word + (zh ? '（' + zh + '）' : '') + '\n' +
      '句型：' + patternEn + (patternZh ? '（' + patternZh + '）' : '') + '\n' +
      '学生句子：' + sentence;

    let r;
    try {
      r = await fetch(DEEPSEEK_BASE_URL + '/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + DEEPSEEK_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: DEEPSEEK_MODEL,
          messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
          temperature: 0.2,
          max_tokens: 500,
          response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.timeout(25000),
      });
    } catch (e) {
      const msg = (e && e.name === 'TimeoutError') ? 'AI 批改超时（25 秒）' : ('AI 通道连接失败：' + (e && e.message ? e.message : '未知错误'));
      return res.status(502).json({ ok: false, error: msg });
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      return res.status(502).json({ ok: false, error: 'AI 通道返回错误 HTTP ' + r.status + (j && j.error && j.error.message ? '：' + String(j.error.message).slice(0, 120) : '') });
    }
    const content = j && j.choices && j.choices[0] && j.choices[0].message ? String(j.choices[0].message.content || '') : '';
    let out = null;
    try { out = JSON.parse(content); } catch (e) { out = null; }
    if (!out || typeof out !== 'object') {
      return res.status(502).json({ ok: false, error: 'AI 返回格式无法解析，请重试或先自评' });
    }
    const verdict = ['correct', 'mostly', 'wrong'].includes(out.verdict) ? out.verdict : 'mostly';
    return res.json({
      ok: true,
      verdict,
      wordUsedCorrectly: !!out.wordUsedCorrectly,
      grammarOk: !!out.grammarOk,
      corrected: String(out.corrected || '').slice(0, 500),
      explanation: String(out.explanation || '').slice(0, 200),
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: '批改服务内部错误：' + (e && e.message ? e.message : '未知') });
  }
});

// ============================================================
// ⑩ 「想要一个画面联想」请求名单
//   编不出画面时，页面把词 POST 到这里，追加存
//   data/hook-requests.json（[{en, ts}]，同词去重），供外部
//   工具/协作者读取后为词配画面。GET 同名单回读。
// ============================================================
function loadHookRequests() {
  try {
    const d = JSON.parse(fs.readFileSync(HOOK_REQUESTS_FILE, 'utf8'));
    if (Array.isArray(d)) return d.filter((x) => x && typeof x.en === 'string');
  } catch (e) {}
  return [];
}
function saveHookRequests(list) {
  try {
    fs.mkdirSync(PROGRESS_DIR, { recursive: true });
    const tmp = HOOK_REQUESTS_FILE + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmp, HOOK_REQUESTS_FILE);
    return true;
  } catch (e) { return false; }
}
app.post('/api/study/hook-request', requireAdmin, (req, res) => {
  const en = req.body && typeof req.body.en === 'string' ? req.body.en.trim() : '';
  if (!en || en.length > 100) return res.status(400).json({ ok: false, error: 'en 无效' });
  const list = loadHookRequests();
  if (!list.some((x) => x.en === en)) {
    list.push({ en, ts: Date.now() });
    if (!saveHookRequests(list)) return res.status(500).json({ ok: false, error: '保存失败' });
  }
  return res.json({ ok: true, count: list.length });
});
app.get('/api/study/hook-requests', requireAdmin, (req, res) => {
  return res.json({ ok: true, requests: loadHookRequests() });
});

// ============================================================
// ⑪ 单词标记/留言 + 画面写回
//   data/word-notes.json：
//     { marks: { en: { stubborn: true, ts } }, notes: [{ en, note, ts }] }
//   POST /api/study/word-note {en, note}    追加一条留言（同词可多条）
//   POST /api/study/word-mark {en, stubborn} 设置/取消「老记不住」标记
//   GET  /api/study/word-notes              回读全量（页面启动拉一次缓存）
//   POST /api/study/assoc {en, assoc}       写回画面联想：写进
//        words-progress.json 的 stats.associations[en]；assoc 为
//        空串 = 删除该词画面。客户端拉取进度时并集合并（本地已有
//        的画面优先），合并后随下一次同步又落回服务端。
// ============================================================
function loadWordNotes() {
  try {
    const d = JSON.parse(fs.readFileSync(WORD_NOTES_FILE, 'utf8'));
    if (d && typeof d === 'object') {
      return {
        marks: d.marks && typeof d.marks === 'object' ? d.marks : {},
        notes: Array.isArray(d.notes) ? d.notes.filter((x) => x && typeof x.en === 'string' && typeof x.note === 'string') : []
      };
    }
  } catch (e) {}
  return { marks: {}, notes: [] };
}
function saveWordNotes(store) {
  try {
    fs.mkdirSync(PROGRESS_DIR, { recursive: true });
    const tmp = WORD_NOTES_FILE + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, WORD_NOTES_FILE);
    return true;
  } catch (e) { return false; }
}
app.post('/api/study/word-note', requireAdmin, (req, res) => {
  const en = req.body && typeof req.body.en === 'string' ? req.body.en.trim() : '';
  const note = req.body && typeof req.body.note === 'string' ? req.body.note.trim() : '';
  if (!en || en.length > 100) return res.status(400).json({ ok: false, error: 'en 无效' });
  if (!note || note.length > 500) return res.status(400).json({ ok: false, error: 'note 无效' });
  const store = loadWordNotes();
  const item = { en, note, ts: Date.now() };
  store.notes.push(item);
  if (!saveWordNotes(store)) return res.status(500).json({ ok: false, error: '保存失败' });
  return res.json({ ok: true, note: item, count: store.notes.length });
});
app.post('/api/study/word-mark', requireAdmin, (req, res) => {
  const en = req.body && typeof req.body.en === 'string' ? req.body.en.trim() : '';
  if (!en || en.length > 100) return res.status(400).json({ ok: false, error: 'en 无效' });
  const stubborn = !!(req.body && req.body.stubborn);
  const store = loadWordNotes();
  if (stubborn) store.marks[en] = { stubborn: true, ts: Date.now() };
  else delete store.marks[en];
  if (!saveWordNotes(store)) return res.status(500).json({ ok: false, error: '保存失败' });
  return res.json({ ok: true, en, stubborn });
});
app.get('/api/study/word-notes', requireAdmin, (req, res) => {
  return res.json({ ok: true, store: loadWordNotes() });
});
app.post('/api/study/assoc', requireAdmin, (req, res) => {
  const en = req.body && typeof req.body.en === 'string' ? req.body.en.trim() : '';
  const assoc = req.body && typeof req.body.assoc === 'string' ? req.body.assoc.trim().slice(0, 200) : '';
  if (!en || en.length > 100) return res.status(400).json({ ok: false, error: 'en 无效' });
  let doc = null;
  try { doc = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8')); } catch (e) {}
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.words)) return res.status(500).json({ ok: false, error: '进度文件不可读' });
  doc.stats = doc.stats && typeof doc.stats === 'object' ? doc.stats : {};
  doc.stats.associations = doc.stats.associations && typeof doc.stats.associations === 'object' ? doc.stats.associations : {};
  if (assoc) doc.stats.associations[en] = assoc; else delete doc.stats.associations[en];
  try {
    const tmp = PROGRESS_FILE + '.tmp.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(doc), 'utf8');
    fs.renameSync(tmp, PROGRESS_FILE);
  } catch (e) { return res.status(500).json({ ok: false, error: '保存失败' }); }
  return res.json({ ok: true, en, assoc });
});

// ============================================================
// ⑫ 词表包：可插拔分级词表（格式见 packs/README.md）
//   包文件由 scripts/import-pack.js 校验后写入 DATA_DIR/packs/。
//   这里只负责列出与下发；词条内容与学习进度是两套数据，
//   重新导入词表包永远不会覆盖进度。
// ============================================================
function loadPackFile(id) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return null;
  try {
    const p = JSON.parse(fs.readFileSync(path.join(PACKS_DIR, id + '.json'), 'utf8'));
    if (p && PACK_LEVELS.includes(p.level) && Array.isArray(p.words)) return p;
  } catch (e) {}
  return null;
}
function listPacks() {
  const out = [{
    id: 'builtin-cet4', level: '四级', name: 'CET-4 内置词表', version: 1,
    count: TOTAL_WORDS, builtin: true,
    source: '选词/释义/音标底本为 ECDICT（MIT），见 DATA_LICENSES.md'
  }];
  let names = [];
  try { names = fs.readdirSync(PACKS_DIR).filter((n) => n.endsWith('.json')); } catch (e) {}
  for (const n of names) {
    const p = loadPackFile(n.slice(0, -5));
    if (p) out.push({
      id: p.id, level: p.level, name: p.name || p.id,
      version: p.version || 1, count: p.words.length, builtin: false,
      source: p.source || '', license: p.license || ''
    });
  }
  return out;
}
app.get('/api/study/packs', requireAdmin, (req, res) => {
  res.json({ ok: true, packs: listPacks() });
});
app.get('/api/study/packs/:id', requireAdmin, (req, res) => {
  const p = loadPackFile(String(req.params.id || ''));
  if (!p) return res.status(404).json({ ok: false, error: '词表包不存在' });
  res.json({
    ok: true, id: p.id, level: p.level, name: p.name || p.id, version: p.version || 1,
    words: p.words.filter((w) => w && typeof w.en === 'string' && typeof w.zh === 'string')
      .map((w) => ({
        en: w.en, zh: w.zh,
        phonetic: typeof w.phonetic === 'string' ? w.phonetic : '',
        sentences: Array.isArray(w.sentences) ? w.sentences : [],
        hook: typeof w.hook === 'string' ? w.hook : ''
      }))
  });
});

// ============================================================
// ⑬ 兜底 + 启动（含启动自检）
// ============================================================
app.use('/api', (req, res) => {
  res.status(404).json({ error: '接口不存在', path: req.originalUrl });
});

// ---- 启动自检：不满足安全前提就明确报错、拒绝启动，不猜、不将就 ----
// 规则 1：AUTH_MODE=off 且绑定非回环地址 = 学习数据对网络裸奔，拒绝启动。
//   唯一例外：显式设置 ALLOW_OPEN_BIND=1（如 Docker 本地模板——容器内
//   绑 0.0.0.0，但宿主机只把端口发布到 127.0.0.1）。
// 规则 2：AUTH_MODE=password 但没配 ADMIN_PASSWORD = 关卡形同虚设，拒绝启动。
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1', '[::1]'];
if (AUTH_MODE === 'off' && !LOOPBACK_HOSTS.includes(HOST) && !ALLOW_OPEN_BIND) {
  console.error('【启动自检失败】AUTH_MODE=off（无登录关卡）时不允许绑定非回环地址 ' + HOST + '，否则学习数据将无保护地暴露在网络上。');
  console.error('请选择其一：① 把 HOST 改回 127.0.0.1（本机使用）；② 设 AUTH_MODE=password 并配置 ADMIN_PASSWORD（远程部署）；③ 确认端口只发布到本机（如 Docker 本地模板）时显式设置 ALLOW_OPEN_BIND=1。');
  process.exit(1);
}
if (AUTH_MODE === 'password' && !ADMIN_PASSWORD) {
  console.error('【启动自检失败】AUTH_MODE=password 但未配置 ADMIN_PASSWORD，登录关卡无法工作。');
  console.error('请在环境变量或 .env 中设置 ADMIN_PASSWORD，或改用 AUTH_MODE=off（仅本机）。');
  process.exit(1);
}

app.listen(PORT, HOST, () => {
  console.log(`四级双练后端已启动：http://${HOST}:${PORT}/words/`);
  console.log(`登录关卡 AUTH_MODE=${AUTH_MODE}${AUTH_MODE === 'password' ? '（密码登录，ADMIN_PASSWORD 已配置）' : '（关：接口直通' + (ALLOW_OPEN_BIND && !LOOPBACK_HOSTS.includes(HOST) ? '，已显式 ALLOW_OPEN_BIND' : '') + '）'}`);
  console.log(`造句 AI 批改：${DEEPSEEK_API_KEY ? '已配置' : '未配置 DEEPSEEK_API_KEY（该功能停用，前端自动自评）'}`);
  console.log(`Notion 日志同步：${NOTION_TOKEN && NOTION_DATABASE_ID ? '已配置' : '未配置（跳过）'}`);
  console.log(`数据目录：${PROGRESS_DIR}`);
});
