#!/usr/bin/env node
/**
 * 词表包导入脚本
 * ============================================================
 * 用法：
 *   node scripts/import-pack.js <pack.json> [更多 pack.json ...]
 *   DATA_DIR=/path/to/data node scripts/import-pack.js <pack.json>
 *
 * 行为：
 *   · 校验词表包格式（见 packs/README.md），不合格直接报错退出；
 *   · 写入 DATA_DIR/packs/<id>.json（默认 DATA_DIR=./data）；
 *   · 幂等：重复导入同一 id 覆盖包内容文件。学习进度按单词存储在
 *     进度文件里，与词表包是两套数据，导入永远不会覆盖进度。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const LEVELS = ['小学', '初中', '高中', '四级', '六级', '考研', '专业'];
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const PACKS_DIR = path.join(DATA_DIR, 'packs');

function fail(msg) {
  console.error('导入失败：' + msg);
  process.exit(1);
}

function cleanSentences(v) {
  if (!Array.isArray(v)) return [];
  return v.filter((p) => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string' && p[0].trim() && p[1].trim())
    .slice(0, 2).map((p) => [p[0].trim(), p[1].trim()]);
}

function validatePack(raw, fileName) {
  if (!raw || typeof raw !== 'object') fail(`${fileName}：不是 JSON 对象`);
  const id = String(raw.id || '').trim();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) fail(`${fileName}：id 只能是小写字母/数字/连字符`);
  if (!LEVELS.includes(raw.level)) fail(`${fileName}：level 必须是 ${LEVELS.join('/')} 之一，实际为「${raw.level}」`);
  if (!Array.isArray(raw.words) || !raw.words.length) fail(`${fileName}：words 为空`);
  const seen = new Set();
  const words = [];
  let dropped = 0;
  for (const w of raw.words) {
    if (!w || typeof w.en !== 'string' || !w.en.trim() || typeof w.zh !== 'string' || !w.zh.trim()) { dropped++; continue; }
    const en = w.en.trim();
    const key = en.toLowerCase();
    if (seen.has(key)) { dropped++; continue; }
    seen.add(key);
    const item = { en, zh: w.zh.trim(), phonetic: typeof w.phonetic === 'string' ? w.phonetic.trim() : '' };
    const cs = cleanSentences(w.sentences);
    if (cs.length) item.sentences = cs;
    if (typeof w.hook === 'string' && w.hook.trim()) item.hook = w.hook.trim();
    words.push(item);
  }
  if (!words.length) fail(`${fileName}：没有合法词条`);
  return {
    id,
    level: raw.level,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
    version: Number.isFinite(+raw.version) ? +raw.version : 1,
    source: typeof raw.source === 'string' ? raw.source : '',
    license: typeof raw.license === 'string' ? raw.license : '',
    words
  };
}

function importOne(file) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { fail(`${file}：读取/解析失败（${e.message}）`); }
  const pack = validatePack(raw, file);
  fs.mkdirSync(PACKS_DIR, { recursive: true });
  const target = path.join(PACKS_DIR, pack.id + '.json');
  const existed = fs.existsSync(target);
  const tmp = target + '.tmp.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(pack), 'utf8');
  fs.renameSync(tmp, target);
  console.log(`${existed ? '已更新' : '已导入'}：${pack.name}（id=${pack.id}，分级=${pack.level}，${pack.words.length} 词）→ ${target}`);
  return pack;
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error('用法：node scripts/import-pack.js <pack.json> [更多...]');
  process.exit(1);
}
let total = 0;
for (const f of files) total += importOne(f).words.length;
console.log(`完成：共 ${files.length} 个包、${total} 个词条。刷新页面后在「词表分级」里勾选启用。`);
