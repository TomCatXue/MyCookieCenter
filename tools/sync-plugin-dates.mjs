#!/usr/bin/env node
/**
 * 自动同步 loon/*.plugin 的 #!date 时间戳。
 *
 * 规则：插件的 #!date 必须不早于它引用的本仓库脚本的最后提交时间。
 * 脚本改了却忘了同步 date 时，本脚本把 date 顶到脚本最新提交时间。
 *
 * 时间口径与 tools/verify.mjs 的「插件日期新鲜度」检查完全一致：
 *   - git 用 --date=format:%Y-%m-%d %H:%M（提交者时区）
 *   - 未提交改动按机器本地时间（formatLocalNow）
 * 这样本地（UTC+8）与 CI（UTC）都各自自洽，不会引入跨时区误报。
 *
 * 用法：
 *   node tools/sync-plugin-dates.mjs          # dry-run，只打印将要修改的内容
 *   node tools/sync-plugin-dates.mjs --write  # 真正写回 .plugin 文件
 *
 * 只处理有 #!date 行的插件；没有 date 行（属元数据缺失）不碰，交给 verify 报告。
 * 只比较指向本仓库的脚本，外部 URL 一律不参与。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOON_DIR = path.join(ROOT, 'loon');

/** 不参与同步的插件：本地留存，.gitignore 排除，不进公开仓库 */
const SKIP_PLUGINS = ['ChinaMobileRenew.plugin'];

/** 本仓库 raw 地址前缀 */
const REPO_RAW_PREFIX = 'raw.githubusercontent.com/TomCatXue/MyCookieCenter/';

const IS_TTY = process.stdout.isTTY === true;
const paint = (code, text) => (IS_TTY ? `\x1b[${code}m${text}\x1b[0m` : text);
const green = (text) => paint('32', text);
const yellow = (text) => paint('33', text);
const dim = (text) => paint('2', text);
const bold = (text) => paint('1', text);

const writeMode = process.argv.includes('--write');

// ---------------------------------------------------------------------------
// URL 解析与脚本提取（与 tools/verify.mjs 中的实现保持一致）
// ---------------------------------------------------------------------------

/**
 * 把指向本仓库的 raw 地址转换为仓库相对路径。
 * 支持三种前缀：refs/heads/main/、main/、<40位或7位 SHA>/
 * 返回 null 表示不是本仓库地址，返回 { error } 表示无法识别的形式。
 */
function rawUrlToRepoPath(url) {
  const marker = `https://${REPO_RAW_PREFIX}`;
  const index = url.indexOf(marker);
  if (index === -1) return null;

  let rest = url.slice(index + marker.length).split('?')[0].split('#')[0];
  const segments = rest.split('/').filter(Boolean);

  if (segments[0] === 'refs' && segments[1] === 'heads') {
    rest = segments.slice(3).join('/');
  } else if (segments[0] === 'main') {
    rest = segments.slice(1).join('/');
  } else if (/^(?:[0-9a-f]{40}|[0-9a-f]{7})$/i.test(segments[0] || '')) {
    rest = segments.slice(1).join('/');
  } else {
    return { error: url };
  }

  return { relativePath: rest };
}

/** 提取插件里所有脚本 URL：script-path=... 与 script(\"...\") */
function extractScriptUrls(content) {
  const urls = [];
  const patterns = [
    /script-path\s*=\s*([^,\s]+)/g,
    /script\(\s*"([^"]+)"/g,
  ];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) urls.push(match[1]);
  }
  return [...new Set(urls)];
}

// ---------------------------------------------------------------------------
// git 时间与格式化（与 tools/verify.mjs 的 gitLastCommitTime / formatLocalNow 同口径）
// ---------------------------------------------------------------------------

/**
 * 取某个仓库相对路径的最后一次提交时间（作者日期，保留提交时区）。
 * 返回 "YYYY-MM-DD HH:mm" 字符串；文件尚无提交时返回 null。
 */
const BJT_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 把 UTC 毫秒数格式化为北京时间（UTC+8）的 `YYYY-MM-DD HH:mm` */
function formatBjtMinuteStamp(ms) {
  const bjt = new Date(ms + BJT_OFFSET_MS);
  const pad = (value) => String(value).padStart(2, '0');
  return `${bjt.getUTCFullYear()}-${pad(bjt.getUTCMonth() + 1)}-${pad(bjt.getUTCDate())} ${pad(bjt.getUTCHours())}:${pad(bjt.getUTCMinutes())}`;
}

function gitLastCommitTime(relativePath) {
  try {
    const out = execFileSync(
      'git',
      ['log', '-1', '--format=%at', '--', relativePath],
      { cwd: ROOT, encoding: 'utf8' },
    );
    const seconds = Number(out.trim());
    return Number.isFinite(seconds) && seconds > 0 ? formatBjtMinuteStamp(seconds * 1000) : null;
  } catch {
    return null;
  }
}

/** 该路径是否有未提交改动（含暂存与未暂存） */
function hasUncommittedChanges(relativePath) {
  try {
    const out = execFileSync('git', ['status', '--porcelain', '--', relativePath], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    return Boolean(out.trim());
  } catch {
    return false;
  }
}

/** 当前北京时间（UTC+8），与 verify.mjs 的 formatLocalNow 同格式 */
function formatLocalNow() {
  return formatBjtMinuteStamp(Date.now());
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

const allPlugins = fs
  .readdirSync(LOON_DIR)
  .filter((name) => name.endsWith('.plugin'))
  .sort();

const plugins = allPlugins.filter((name) => !SKIP_PLUGINS.includes(name));

const updates = [];
const skipped = []; // 有脚本但无 date 行（元数据缺失，不处理）
let writtenPlugins = 0;

for (const name of plugins) {
  const filePath = path.join(LOON_DIR, name);
  const content = fs.readFileSync(filePath, 'utf8');

  const scriptPaths = [
    ...new Set(
      extractScriptUrls(content)
        .map((url) => rawUrlToRepoPath(url))
        .filter((resolved) => resolved && !resolved.error && resolved.relativePath)
        .map((resolved) => resolved.relativePath)
        .filter((relativePath) => fs.existsSync(path.join(ROOT, ...relativePath.split('/')))),
    ),
  ];
  if (!scriptPaths.length) continue; // 未引用本仓库脚本，无需比较

  const times = [];
  for (const relativePath of scriptPaths) {
    const t = gitLastCommitTime(relativePath);
    if (t) times.push(t);
    // 工作区有未提交改动时按当前时间计，与 verify.mjs 口径一致
    if (hasUncommittedChanges(relativePath)) times.push(formatLocalNow());
  }
  if (!times.length) continue; // 脚本尚未提交，无从比较

  // "YYYY-MM-DD HH:mm" 字典序即时间序
  const target = times.sort().pop();
  const dateMatch = /^#!date\s*=\s*(.*)$/m.exec(content);
  const current = dateMatch ? dateMatch[1].trim() : null;

  if (current === null) {
    skipped.push(name);
    continue;
  }

  if (current >= target) continue; // date 已不落后，不动

  const nextContent = content.replace(/^#!date\s*=.*$/m, `#!date = ${target}`);
  updates.push({ plugin: name, from: current, to: target });

  if (writeMode) {
    fs.writeFileSync(filePath, nextContent, 'utf8');
    writtenPlugins += 1;
  }
}

// ---------------------------------------------------------------------------
// 输出
// ---------------------------------------------------------------------------

const cell = (text, width) => text + ' '.repeat(Math.max(0, width - text.length));

console.log();
if (!writeMode) console.log(yellow('DRY RUN，加 --write 才会写入'));
console.log(bold(writeMode ? '同步插件日期（写入模式）' : '同步插件日期（dry-run）'));
console.log(
  dim(`扫描 ${allPlugins.length} 个插件，${plugins.length} 个参与（跳过 ${SKIP_PLUGINS.length} 个：${SKIP_PLUGINS.join(', ')}）`),
);
console.log();

if (updates.length) {
  const pluginWidth = Math.max(...updates.map((item) => item.plugin.length));
  console.log(`更新 ${updates.length} 个插件的 #!date：`);
  for (const update of updates) {
    console.log(
      `  ${cell(update.plugin, pluginWidth)}  ${dim(update.from)} -> ${green(update.to)}`,
    );
  }
} else {
  console.log(green('✓ 所有 #!date 均已不早于脚本最新改动'));
}

if (skipped.length) {
  console.log();
  for (const pluginName of skipped) {
    console.log(yellow(`跳过（无 #!date 行）：${pluginName}`));
  }
}

console.log();
if (!updates.length) {
  console.log(dim('无需写入。'));
} else if (writeMode) {
  console.log(green(`✓ 已写入 ${writtenPlugins} 个插件文件，共更新 ${updates.length} 处`));
} else {
  console.log(dim(`dry-run：共 ${updates.length} 处待更新，加 --write 才会写入文件。`));
}
console.log();
