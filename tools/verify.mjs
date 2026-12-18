#!/usr/bin/env node
/**
 * MyCookieCenter 仓库自动化校验
 *
 * 用法：node tools/verify.mjs
 * 全部通过退出码 0，存在失败项退出码 1（警告不计入失败）。
 * 零第三方依赖，仅使用 Node.js 内置模块。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------
// 常量配置（按需增删）
// ---------------------------------------------------------------------------

/** 允许不收录进公开文档的插件（.gitignore 排除、故意隐藏） */
const README_SKIP_PLUGINS = ['ChinaMobileRenew.plugin'];

/**
 * 允许「已声明但规则未引用」的 switch 开关（未来预留用途）。
 * 格式：{ 'PluginName.plugin': ['switchName'] }，空对象表示当前不允许任何死开关。
 */
const DANGLING_SWITCH_WHITELIST = {};

/**
 * 跳过「#!date 新鲜度」检查的插件。
 * ChinaMobileRenew 不在公开仓库，且引用的脚本全为远程 Worker 地址，无本仓库历史可查。
 */
const DATE_FRESHNESS_SKIP_PLUGINS = ['ChinaMobileRenew.plugin'];

/**
 * 「#!date 新鲜度」允许的时间落后容差（分钟）。
 *
 * 存在原因是流程本身而非疏漏：#!date 由人工写在提交之前，而 git 给同一次提交
 * 里的所有文件打的是同一个提交时间戳。于是「改脚本 → 写插件 date → 提交」这个
 * 正常顺序里，只要插件 date 和脚本落在同一个提交，插件 date 必然比脚本时间戳早
 * 几十秒到几分钟。设成 5 分钟可以容忍这种正常误差，同时仍能拦住「改了脚本但完全
 * 忘了动插件 date」这种真的过期。
 */
const DATE_FRESHNESS_TOLERANCE_MINUTES = 5;
const DATE_FRESHNESS_TOLERANCE_MS = DATE_FRESHNESS_TOLERANCE_MINUTES * 60 * 1000;

/** 「#!date 在未来」只容忍 1 分钟时钟偏差，不能复用落后容差 */
const FUTURE_DATE_TOLERANCE_MS = 60 * 1000;

/**
 * 视为「实际规则行」的行首关键字。
 * 只有这些行里出现的 ${开关名} 才算接线，注释行与 [Argument] 段本身都不算。
 */
const RULE_LINE_PREFIXES = ['request', 'response', 'cron', 'http-request', 'http-response'];

/**
 * 每个 loon/*.plugin 必须声明的头部字段。
 * author / homepage / icon / source / type 缺失时先以提示报告，不阻断校验。
 */
const REQUIRED_PLUGIN_FIELDS = ['name', 'desc', 'version', 'date'];

/** 本仓库 raw 地址前缀 */
const REPO_RAW_PREFIX = 'raw.githubusercontent.com/TomCatXue/MyCookieCenter/';

/** 本仓库 GitHub 仓库标识（第三方 URL 检查时排除） */
const REPO_GITHUB_SLUG = 'tomcatxue/mycookiecenter';

/** [Rule] 段允许的策略；REJECT 系列与 DIRECT / PROXY */
const ALLOWED_RULE_POLICIES = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-TINYGIF',
  'REJECT-DROP',
  'REJECT-NO-DROP',
  'PROXY',
]);

/** [Rule] 行尾允许的修饰符；判断策略时先剥掉这些 token */
const RULE_POLICY_MODIFIERS = new Set(['no-resolve', 'force-remote-dns', 'dns-failed']);

/** Loon 插件允许的段名；大小写必须与官方一致 */
const ALLOWED_PLUGIN_SECTIONS = new Set([
  'General',
  'Rule',
  'Rewrite',
  'Script',
  'Host',
  'MitM',
  'Argument',
  'IP Rewrite',
]);

/** 第三方 URL 探测超时（毫秒） */
const NETWORK_CHECK_TIMEOUT_MS = 10_000;

/** 第三方 URL 失败后的重试间隔（毫秒） */
const NETWORK_CHECK_RETRY_DELAY_MS = 1_000;

/** SKIP_NETWORK_CHECK=1 时跳过第三方 URL 可达性检查（离线开发用） */
const SKIP_NETWORK_CHECK = process.env.SKIP_NETWORK_CHECK === '1';

/** 表格显示宽度阈值（超出仅警告，不算失败） */
const TABLE_WIDTH_LIMITS = { name: 16, desc: 68 };

/** 遍历时跳过的目录 */
const IGNORED_DIRS = new Set(['node_modules', '.git', '__pycache__', '.alma', '.alma-snapshots']);

/** --verbose 时输出可选字段缺失等次级提示 */
const VERBOSE = process.argv.includes('--verbose');

// ---------------------------------------------------------------------------
// 输出工具
// ---------------------------------------------------------------------------

const IS_TTY = process.stdout.isTTY === true;
const paint = (code, text) => (IS_TTY ? `\x1b[${code}m${text}\x1b[0m` : text);
const green = (text) => paint('32', text);
const red = (text) => paint('31', text);
const yellow = (text) => paint('33', text);
const dim = (text) => paint('2', text);
const cyan = (text) => paint('36', text);
const bold = (text) => paint('1', text);

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

const abs = (...parts) => path.join(ROOT, ...parts);

function readText(relativePath) {
  try {
    return fs.readFileSync(abs(relativePath), 'utf8');
  } catch {
    return null;
  }
}

function walkFiles(relativeDir, predicate) {
  const result = [];
  const start = abs(relativeDir);
  if (!fs.existsSync(start)) return result;

  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        visit(path.join(current, entry.name));
      } else if (predicate(entry.name)) {
        result.push(path.join(current, entry.name));
      }
    }
  };

  visit(start);
  return result;
}

function toRepoPath(absolutePath) {
  return path.relative(ROOT, absolutePath).split(path.sep).join('/');
}

/** 判断某个仓库相对路径是否指向真实文件 / 目录 */
function repoPathExists(relativePath) {
  const target = abs(...relativePath.split('/'));
  return fs.existsSync(target);
}

function parsePluginHeaders(content) {
  const headers = new Map();
  for (const line of content.split(/\r?\n/)) {
    const match = /^#!([A-Za-z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (match) headers.set(match[1], match[2].trim());
  }
  return headers;
}

function listPlugins() {
  const dir = abs('loon');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.plugin'))
    .sort()
    .map((name) => ({
      name,
      relativePath: `loon/${name}`,
      content: fs.readFileSync(path.join(dir, name), 'utf8'),
    }))
    .map((plugin) => ({ ...plugin, headers: parsePluginHeaders(plugin.content) }));
}

/**
 * 把指向本仓库的 raw 地址转换为仓库相对路径。
 * 支持三种前缀：refs/heads/main/、main/、<40位或7位 SHA>/
 * 返回 null 表示不是本仓库地址，返回 { error } 表示无法识别的形式。
 */
export function rawUrlToRepoPath(url) {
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

/** 提取插件里所有脚本 URL：script-path=... 与 script("...") */
export function extractScriptUrls(content) {
  const urls = [];
  const patterns = [
    /script-path\s*=\s*([^,\s]+)/g,
    // 兼容 script("url")、script("url", {...}) 与 then script("url") with ...
    /script\(\s*"([^"]+)"/g,
  ];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) urls.push(match[1]);
  }
  return [...new Set(urls)];
}

/**
 * 脚本内容哈希：SHA-256 前 8 位十六进制。
 * 先把 CRLF 归一为 LF —— raw 分发的是 git blob 字节，而 Windows 工作区
 * 可能因 core.autocrlf 出现 CRLF，不归一会导致不同机器 / CI 算出不同哈希。
 * 与 tools/sync-cache-bust.mjs 中的实现必须保持一致。
 */
export function scriptHash(relativePath) {
  try {
    const buffer = fs.readFileSync(abs(...relativePath.split('/')));
    const normalized = buffer.toString('latin1').replace(/\r\n/g, '\n');
    return crypto
      .createHash('sha256')
      .update(Buffer.from(normalized, 'latin1'))
      .digest('hex')
      .slice(0, 8);
  } catch {
    return null;
  }
}

/** 对任意文本计算 SHA-256 小写 hex；用于 #!source 的 README URL 校验 */
function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** #!source 对应的两种 README raw URL：refs/heads/main 与 main */
function pluginSourceUrls(name) {
  return [
    `https://${REPO_RAW_PREFIX}refs/heads/main/loon/${name}`,
    `https://${REPO_RAW_PREFIX}main/loon/${name}`,
  ];
}

/** 提取插件里所有 img_url 引用（兼容带引号与不带引号两种写法） */
function extractImageUrls(content) {
  const urls = [];
  for (const match of content.matchAll(/img_url\s*=\s*(?:"([^"]+)"|([^\s,]+))/g)) {
    urls.push(match[1] || match[2]);
  }
  return [...new Set(urls)];
}

/** 显示宽度：CJK / 全角按 2，其余按 1；忽略 HTML 标签、Markdown 强调标记，&nbsp; 记 1 */
function displayWidth(input) {
  const text = input
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\*\*|__|`/g, '');

  let width = 0;
  for (const char of text) {
    width += isWideCodePoint(char.codePointAt(0)) ? 2 : 1;
  }
  return width;
}

function isWideCodePoint(codePoint) {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0x303e) ||
    (codePoint >= 0x3041 && codePoint <= 0x33ff) ||
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0xa000 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe19) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1f64f) ||
    (codePoint >= 0x1f900 && codePoint <= 0x1f9ff) ||
    (codePoint >= 0x20000 && codePoint <= 0x2fffd) ||
    (codePoint >= 0x30000 && codePoint <= 0x3fffd)
  );
}

// ---------------------------------------------------------------------------
// 各项检查
// ---------------------------------------------------------------------------

function checkJsSyntax() {
  const files = ['scripts', 'ql_script', 'tools']
    .flatMap((dir) => walkFiles(dir, (name) => name.endsWith('.js')))
    .sort();
  const failures = [];

  for (const file of files) {
    // 仓库 package.json 声明了 "type": "module"，但大部分业务脚本是为 Loon /
    // 青龙等运行时编写的 CommonJS 风格脚本（存在顶层 return），而 pixiv worker
    // 等少数文件是真正的 ES Module。逐个按两种模式尝试，任一通过即视为语法正确。
    const source = fs.readFileSync(file, 'utf8');
    let lastError = '';

    const passed = ['commonjs', 'module'].some((inputType) => {
      const result = spawnSync(
        process.execPath,
        [`--input-type=${inputType}`, '--check', '-'],
        { encoding: 'utf8', input: source },
      );
      if (result.status === 0) return true;
      lastError = (result.stderr || result.stdout || '')
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(0, 2)
        .join(' ');
      return false;
    });

    if (!passed) failures.push(`${toRepoPath(file)}  ${lastError}`);
  }

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `${files.length} 个文件`,
    details: failures.map((line) => red(line)),
  };
}

/**
 * Loon 插件加载的脚本运行在经典非模块环境，不允许顶层 import / export（ESM 语法）。
 * 若脚本同时需要被 Node 测试引用，应使用 `if (typeof module !== 'undefined' && module.exports)`。
 */
export function checkLoonScriptCompatibility(plugins, checkSource) {
  const referenced = new Set();
  for (const plugin of plugins) {
    for (const url of extractScriptUrls(plugin.content)) {
      const resolved = rawUrlToRepoPath(url);
      if (!resolved || resolved.error || !resolved.relativePath) continue;
      if (checkSource || repoPathExists(resolved.relativePath)) {
        referenced.add(resolved.relativePath);
      }
    }
  }

  const failures = [];
  for (const relativePath of [...referenced].sort()) {
    const source = checkSource ? checkSource(relativePath) : readText(relativePath);
    if (source === null) continue;
    const result = spawnSync(
      process.execPath,
      ['--input-type=commonjs', '--check', '-'],
      { encoding: 'utf8', input: source },
    );
    if (result.status !== 0) {
      const msg = (result.stderr || result.stdout || '')
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(0, 2)
        .join(' ');
      failures.push(`${relativePath}  含 Loon 不支持的模块语法（请勿使用顶层 import/export）：${msg}`);
    }
  }

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `${referenced.size} 个 Loon 脚本`,
    details: failures.map((line) => red(line)),
  };
}

function checkBoxJsJson() {
  const files = walkFiles('boxjs', (name) => name.endsWith('.json')).sort();
  const failures = [];
  for (const file of files) {
    try {
      JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      failures.push(`${toRepoPath(file)}  ${error.message}`);
    }
  }
  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `${files.length} 个订阅文件`,
    details: failures.map((line) => red(line)),
  };
}

/** 记录当前 __pycache__ 目录与其内 .pyc 文件，用于精确清理本次产生的缓存 */
function snapshotBytecode() {
  const dirs = new Set();
  const files = new Set();
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(current, entry.name);
      if (entry.name === '__pycache__') {
        dirs.add(full);
        for (const cached of fs.readdirSync(full)) files.add(path.join(full, cached));
        continue;
      }
      visit(full);
    }
  };
  visit(ROOT);
  return { dirs, files };
}

function cleanupNewBytecode(before) {
  const removed = [];
  const now = snapshotBytecode();

  // 本次新建的 __pycache__ 目录整体删除
  for (const dir of now.dirs) {
    if (before.dirs.has(dir)) continue;
    fs.rmSync(dir, { recursive: true, force: true });
    removed.push(toRepoPath(dir));
  }

  // 已存在的 __pycache__ 目录里，只删除本次新增的 .pyc
  for (const file of now.files) {
    if (before.files.has(file) || !fs.existsSync(file)) continue;
    fs.rmSync(file, { force: true });
    removed.push(toRepoPath(file));
  }

  return removed;
}

function checkPythonSyntax() {
  const files = ['scripts', 'ql_script']
    .flatMap((dir) => walkFiles(dir, (name) => name.endsWith('.py')))
    .sort();
  const failures = [];

  const before = snapshotBytecode();
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

  for (const file of files) {
    const result = spawnSync(python, ['-m', 'py_compile', file], {
      encoding: 'utf8',
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
    });
    if (result.error) {
      failures.push(`无法执行 ${python}: ${result.error.message}`);
      break;
    }
    if (result.status !== 0) {
      const message = (result.stderr || result.stdout || '')
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(0, 2)
        .join(' ');
      failures.push(`${toRepoPath(file)}  ${message}`);
    }
  }

  const cleaned = cleanupNewBytecode(before);

  const details = failures.map((line) => red(line));
  if (cleaned.length) details.push(dim(`已清理本次产生的缓存：${cleaned.join(', ')}`));

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `${files.length} 个文件`,
    details,
  };
}

function checkPluginReferences(plugins) {
  const failures = [];

  for (const plugin of plugins) {
    const references = [
      ...extractScriptUrls(plugin.content).map((url) => ({ url, kind: 'script' })),
      ...extractImageUrls(plugin.content).map((url) => ({ url, kind: 'image' })),
    ];

    for (const { url, kind } of references) {
      const resolved = rawUrlToRepoPath(url);
      if (!resolved) continue;

      if (resolved.error) {
        failures.push(
          `${plugin.name}  ${kind} 地址无法识别前缀：${red(resolved.error)}`,
        );
        continue;
      }

      if (!resolved.relativePath) {
        failures.push(`${plugin.name}  ${kind} 地址缺少文件路径：${red(url)}`);
        continue;
      }

      if (!repoPathExists(resolved.relativePath)) {
        failures.push(
          `${plugin.name}  ${kind} 引用不存在：${resolved.relativePath}  ${dim(url)}`,
        );
      }
    }
  }

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `${plugins.length} 个插件`,
    details: failures.map((line) => red(line)),
  };
}

/**
 * 解析 GitHub raw 地址，返回第三方仓库信息；本仓库地址或非 raw 地址返回 null。
 * 只用于「第三方 URL 可达性」检查，不参与本仓库文件校验。
 */
function parseThirdPartyRawUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.hostname.toLowerCase() !== 'raw.githubusercontent.com') return null;

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 3) return null;

  const [owner, repo, ...rest] = segments;
  if (`${owner}/${repo}`.toLowerCase() === REPO_GITHUB_SLUG) return null;

  return {
    label: `${owner}/${repo}`,
    file: rest[rest.length - 1] || parsed.pathname,
  };
}

/** 汇总所有插件里的第三方脚本地址（按 URL 去重） */
function collectThirdPartyUrls(plugins) {
  const unique = new Map();

  for (const plugin of plugins) {
    for (const url of extractScriptUrls(plugin.content)) {
      const info = parseThirdPartyRawUrl(url);
      if (!info || unique.has(url)) continue;
      unique.set(url, { url, ...info });
    }
  }

  return [...unique.values()].sort(
    (left, right) => left.label.localeCompare(right.label) || left.file.localeCompare(right.file),
  );
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * HEAD 探测单个 URL。
 * 失败后间隔 1 秒重试 1 次，两次都失败才判定失败，避免网络抖动造成假失败。
 * network=true 表示请求根本没拿到 HTTP 响应（断网 / DNS 失败 / 超时）。
 */
async function probeUrl(url) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: 'HEAD',
        redirect: 'follow',
        signal: AbortSignal.timeout(NETWORK_CHECK_TIMEOUT_MS),
        headers: { 'user-agent': 'MyCookieCenter-verify' },
      });
      if (response.status === 200) return { ok: true, status: 200, network: false };
      if (attempt === 1) return { ok: false, status: response.status, network: false };
    } catch (error) {
      if (attempt === 1) {
        const cause = error && error.cause ? error.cause.code || error.cause.message : '';
        return {
          ok: false,
          status: null,
          network: true,
          error: cause || error.name || String(error),
        };
      }
    }
    await sleep(NETWORK_CHECK_RETRY_DELAY_MS);
  }

  return { ok: false, status: null, network: true, error: 'unknown' };
}

async function checkThirdPartyUrls(plugins) {
  if (SKIP_NETWORK_CHECK) {
    return { status: 'warn', summary: '跳过（SKIP_NETWORK_CHECK=1）', details: [] };
  }

  const targets = collectThirdPartyUrls(plugins);
  if (!targets.length) return { status: 'pass', summary: '0 个第三方地址', details: [] };

  const results = await Promise.all(
    targets.map(async (target) => ({ ...target, ...(await probeUrl(target.url)) })),
  );

  const failures = results.filter((result) => !result.ok);

  // 所有地址都没拿到 HTTP 响应 → 视为整个环境无网络，降级为跳过而不是失败
  if (failures.length === results.length && results.every((result) => result.network)) {
    return {
      status: 'warn',
      summary: '跳过（无网络）',
      details: results.map((result) => dim(`${result.label}  ${result.file}`)),
    };
  }

  const details = results.map((result) => {
    const line = `${result.label}  ${result.file}`;
    if (result.ok) return dim(line);
    const reason = result.status ? `HTTP ${result.status}` : result.error || '网络错误';
    return red(`✗ ${line}  ${reason}`);
  });

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: failures.length
      ? `${results.length} 个地址，${failures.length} 个失败`
      : `${results.length} 个地址`,
    details,
  };
}

function checkCacheBusting(plugins) {
  const failures = [];
  let checked = 0;

  for (const plugin of plugins) {
    for (const url of extractScriptUrls(plugin.content)) {
      const resolved = rawUrlToRepoPath(url);
      if (!resolved || resolved.error) continue;
      checked += 1;

      // 文件不存在的情况交给「插件脚本引用完整性」报告
      const expected = scriptHash(resolved.relativePath);
      if (expected === null) continue;

      const match = /[?&]v=([^&#]*)/.exec(url);
      if (!match) {
        failures.push(`${plugin.name}  ${resolved.relativePath}  缺少 ?v=（应为 ${expected}）`);
      } else if (match[1] !== expected) {
        failures.push(
          `${plugin.name}  ${resolved.relativePath}  ?v= 过期（当前 ${match[1] || '(空)'}，应为 ${expected}）`,
        );
      }
    }
  }

  const details = failures.map((line) => red(line));
  if (failures.length) details.push(dim('运行 npm run sync-cache-bust:write 自动修复'));

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `检查了 ${checked} 个本仓库脚本地址`,
    details,
  };
}

/**
 * 解析插件 [Argument] 段。
 * 段边界：从 [Argument] 行开始，到下一个以 [ 开头的行（如 [MITM]）或文件结束。
 * 返回 { switches: 声明的 switch 名, ruleLines: 段之后的所有行 }；没有 [Argument] 段返回 null。
 */
function parseArgumentSection(content) {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*\[Argument\]\s*$/.test(line));
  if (start === -1) return null;

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s*\[/.test(lines[index])) {
      end = index;
      break;
    }
  }

  const switches = [];
  for (const line of lines.slice(start + 1, end)) {
    // 只检查 switch 类型；select / input 可能由用户手工填到别处（如 Authorization），不强制接线
    const match = /^([A-Za-z0-9_.-]+)\s*=\s*switch\b/.exec(line.trim());
    if (match) switches.push(match[1]);
  }

  return { switches, ruleLines: lines.slice(end) };
}

function checkArgumentSwitches(plugins) {
  const failures = [];

  for (const plugin of plugins) {
    const section = parseArgumentSection(plugin.content);
    if (!section || !section.switches.length) continue;

    const whitelist = new Set(DANGLING_SWITCH_WHITELIST[plugin.name] || []);
    const ruleText = section.ruleLines
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .filter((line) => RULE_LINE_PREFIXES.some((prefix) => line.startsWith(prefix)))
      .join('\n');

    for (const name of section.switches) {
      if (whitelist.has(name)) continue;
      // Loon 语法：${开关名} 中间不能有空格
      if (!ruleText.includes(`\${${name}}`)) {
        failures.push(`${plugin.name}  声明但规则未引用：${name}`);
      }
    }
  }

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `${plugins.length} 个插件`,
    details: failures.map((line) => red(line)),
  };
}

/**
 * 取某个仓库相对路径的最后一次提交时间（作者日期，保留提交时区）。
 * 返回 { time }；文件尚无提交时 time 为 null；git 不可用时返回 { error }。
 */
const BJT_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 把 UTC 毫秒数格式化为北京时间（UTC+8）的 `YYYY-MM-DD HH:mm` */
function formatBjtMinuteStamp(ms) {
  const bjt = new Date(ms + BJT_OFFSET_MS);
  const pad = (value) => String(value).padStart(2, '0');
  return `${bjt.getUTCFullYear()}-${pad(bjt.getUTCMonth() + 1)}-${pad(bjt.getUTCDate())} ${pad(bjt.getUTCHours())}:${pad(bjt.getUTCMinutes())}`;
}

function gitLastCommitTime(relativePath) {
  const result = spawnSync(
    'git',
    ['log', '-1', '--format=%at', '--', relativePath],
    { cwd: ROOT, encoding: 'utf8' },
  );

  if (result.error) return { error: result.error.message };
  if (result.status !== 0) {
    const message = (result.stderr || '').trim().split(/\r?\n/).filter(Boolean)[0];
    return { error: message || `git log 退出码 ${result.status}` };
  }

  const seconds = Number((result.stdout || '').trim());
  if (!Number.isFinite(seconds) || seconds <= 0) return { time: null };
  return { time: formatBjtMinuteStamp(seconds * 1000) };
}

/** 该路径是否有未提交改动（含暂存与未暂存） */
function hasUncommittedChanges(relativePath) {
  const result = spawnSync('git', ['status', '--porcelain', '--', relativePath], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (result.error || result.status !== 0) return false;
  return Boolean((result.stdout || '').trim());
}

/** 当前北京时间（UTC+8），与 git 的 %at 转 BJT 同格式，便于字符串比较 */
function formatLocalNow() {
  return formatBjtMinuteStamp(Date.now());
}

/** 把北京时间的 `YYYY-MM-DD HH:mm` 解析成 UTC 毫秒数，格式非法返回 null */
function parseMinuteStamp(value) {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const time = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour) - 8,
    Number(minute),
    0,
    0,
  );
  return Number.isFinite(time) ? time : null;
}

export function checkPluginDateFreshness(plugins) {
  const failures = [];

  for (const plugin of plugins) {
    if (DATE_FRESHNESS_SKIP_PLUGINS.includes(plugin.name)) continue;

    const pluginDate = plugin.headers.get('date');
    if (!pluginDate) continue; // 缺失交给「插件元数据」检查报告

    const pluginTime = parseMinuteStamp(pluginDate);
    if (pluginTime !== null && pluginTime - Date.now() > FUTURE_DATE_TOLERANCE_MS) {
      failures.push(`${plugin.name}  插件 date=${pluginDate} 在未来`);
    }

    // 只比较本仓库脚本；第三方 URL 由「第三方 URL 可达性」检查覆盖
    const scriptPaths = [
      ...new Set(
        extractScriptUrls(plugin.content)
          .map((url) => rawUrlToRepoPath(url))
          .filter((resolved) => resolved && !resolved.error && resolved.relativePath)
          .map((resolved) => resolved.relativePath)
          .filter((relativePath) => repoPathExists(relativePath)),
      ),
    ];
    if (!scriptPaths.length) continue; // 未引用本仓库脚本（PSBC / PixivAdBlock 等）

    const times = [];
    for (const relativePath of scriptPaths) {
      const result = gitLastCommitTime(relativePath);
      // 无 git 环境（或非仓库目录）时优雅降级，不判失败
      if (result.error) {
        return {
          status: 'warn',
          summary: '跳过（无 git 历史）',
          details: [yellow(`${plugin.name}  ${result.error}`)],
        };
      }
      if (result.time) times.push(result.time);
      // 工作区有未提交改动时按当前时间计，避免本地校验误报为通过
      if (hasUncommittedChanges(relativePath)) {
        times.push(formatLocalNow());
      }
    }
    if (!times.length) continue; // 脚本尚未提交，无从比较

    const latest = times.sort().pop();
    const latestTime = parseMinuteStamp(latest);

    // 无法解析时间格式时退回字符串比较，避免静默放过
    if (pluginTime === null || latestTime === null) {
      if (latest > pluginDate) {
        failures.push(`${plugin.name}  插件 date=${pluginDate}，脚本最新改动=${latest}`);
      }
      continue;
    }

    // 容忍 N 分钟内的落后。
    // #!date 是人工写在提交之前的，而 git 给同一次提交里所有文件打的是同一个
    // 提交时间戳 —— 只要在同一次提交里同时改了插件和脚本，插件 date 必然比脚本
    // 的时间戳早几分钟。这不是真的「插件没更新」，所以按容差放行。
    if (latestTime - pluginTime > DATE_FRESHNESS_TOLERANCE_MS) {
      failures.push(
        `${plugin.name}  插件 date=${pluginDate}，脚本最新改动=${latest}（超出 ${DATE_FRESHNESS_TOLERANCE_MINUTES} 分钟容差）`,
      );
    }
  }

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `${plugins.length} 个插件`,
    details: failures.map((line) => red(line)),
  };
}

function checkPluginMetadata(plugins) {
  const failures = [];
  const warnings = [];

  for (const plugin of plugins) {
    const missing = REQUIRED_PLUGIN_FIELDS.filter((field) => !plugin.headers.get(field));
    if (missing.length) {
      failures.push(`${plugin.name}  缺少：${missing.map((field) => `#!${field}`).join(', ')}`);
    }

    const type = plugin.headers.get('type');
    if (!type) {
      warnings.push(`${plugin.name}  缺 #!type`);
    } else if (type !== 'normal') {
      failures.push(`${plugin.name}  #!type=${type}（应为 normal）`);
    }

    const icon = plugin.headers.get('icon');
    if (!icon) {
      warnings.push(`${plugin.name}  缺 #!icon`);
    } else if (!/^https?:\/\//i.test(icon)) {
      failures.push(`${plugin.name}  #!icon 不是 http(s) URL`);
    }

    for (const field of ['author', 'homepage']) {
      if (!plugin.headers.get(field)) warnings.push(`${plugin.name}  缺 #!${field}`);
    }

    if (VERBOSE) {
      for (const field of ['system', 'loon_version']) {
        if (!plugin.headers.get(field)) warnings.push(`${plugin.name}  缺 #!${field}`);
      }
    }

    const source = plugin.headers.get('source');
    if (!source) {
      warnings.push(`${plugin.name}  缺 #!source`);
    } else {
      const values = source.split(',').map((value) => value.trim()).filter(Boolean);
      const invalid = values.filter((value) => !/^[0-9a-f]{64}$/.test(value));
      if (invalid.length) {
        failures.push(`${plugin.name}  #!source 非 64 位小写 hex：${invalid.join(', ')}`);
      } else {
        const expected = pluginSourceUrls(plugin.name).map((url) => ({ url, hash: sha256Hex(url) }));
        const matched = expected.filter((entry) => values.includes(entry.hash));
        if (!matched.length) {
          failures.push(
            `${plugin.name}  #!source 与 README URL 不匹配（期望 ${expected.map((entry) => entry.hash).join(' / ')}）`,
          );
        } else if (values.length < expected.length) {
          const missingHashes = expected
            .filter((entry) => !values.includes(entry.hash))
            .map((entry) => entry.hash);
          warnings.push(`${plugin.name}  #!source 缺少 URL 形式：${missingHashes.join(' / ')}`);
        }
        if (values.length > expected.length) {
          warnings.push(`${plugin.name}  #!source 有 ${values.length} 个值（预期 ${expected.length} 个）`);
        }
      }
    }
  }

  const details = [
    ...failures.map((line) => red(line)),
    ...warnings.map((line) => yellow(line)),
  ];

  return {
    status: failures.length ? 'fail' : warnings.length ? 'warn' : 'pass',
    summary: `${plugins.length} 个插件（${failures.length} 错误，${warnings.length} 提示）`,
    details,
  };
}

/** 按 [Section] 切分插件内容，保留行号；段名保持原始大小写 */
function splitPluginSections(content) {
  const sections = new Map();
  let current = '';

  content.split(/\r?\n/).forEach((text, index) => {
    const match = /^\s*\[([^\]]+)\]\s*$/.exec(text);
    if (match) {
      current = match[1];
      if (!sections.has(current)) sections.set(current, []);
      return;
    }

    if (!sections.has(current)) sections.set(current, []);
    sections.get(current).push({ text, line: index + 1 });
  });

  return sections;
}

export function checkPluginSyntax(plugins) {
  const failures = [];

  for (const plugin of plugins) {
    const sections = splitPluginSections(plugin.content);

    for (const section of sections.keys()) {
      if (!section) continue;
      if (!ALLOWED_PLUGIN_SECTIONS.has(section)) {
        failures.push(`${plugin.name}  段名错误：[${section}]`);
      }
    }

    for (const { text, line } of sections.get('Script') || []) {
      const trimmed = text.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;

      if (/\bscript-path\s*=/.test(trimmed)) {
        failures.push(`${plugin.name}:${line}  旧语法 script-path=`);
      }
      if (/\brequires-body\b/.test(trimmed)) {
        failures.push(`${plugin.name}:${line}  旧字段 requires-body`);
      }
      if (/\bimg-url\b/.test(trimmed)) {
        failures.push(`${plugin.name}:${line}  旧字段 img-url`);
      }
      if (/(?:^|[,\s])enabled\s*=/.test(trimmed)) {
        failures.push(`${plugin.name}:${line}  旧字段 enabled=`);
      }
      if (/(?:^|[,\s])argument\s*=/.test(trimmed)) {
        failures.push(`${plugin.name}:${line}  旧字段 argument=`);
      }

      if (/^response\b/.test(trimmed)) {
        if (!/\$\{url\}/.test(trimmed) && !/\$\{request\.url\}/.test(trimmed)) {
          failures.push(`${plugin.name}:${line}  Response Script 缺 URL Guard`);
        }
        if (/^response\s+(then\s+)?script\(/.test(trimmed)) {
          failures.push(`${plugin.name}:${line}  Response Script 缺 if 条件`);
        }
      }
    }

    for (const { text, line } of sections.get('Rewrite') || []) {
      const trimmed = text.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
      if (trimmed.startsWith('^')) {
        failures.push(`${plugin.name}:${line}  旧版 Rewrite 语法（^url ...）`);
      }
    }
  }

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `${plugins.length} 个插件`,
    details: failures.map((line) => red(line)),
  };
}

/** 去掉 Rule / MitM 行尾的 # 或 // 注释，避免把注释当成策略 */
function stripRuleComment(line) {
  return line.split('#')[0].split('//')[0].trim();
}

export function checkPluginRuleBoundaries(plugins) {
  const failures = [];
  const warnings = [];

  for (const plugin of plugins) {
    const sections = splitPluginSections(plugin.content);

    for (const { text, line } of sections.get('Rule') || []) {
      const trimmed = stripRuleComment(text);
      if (!trimmed) continue;

      const tokens = trimmed.split(',').map((token) => token.trim()).filter(Boolean);
      if (!tokens.length) continue;

      const isFinal = ['FINAL', 'MATCH'].includes(tokens[0].toUpperCase());
      if (tokens.length <= 2 && !isFinal) continue; // 未写策略，默认 DIRECT

      let policyIndex = tokens.length - 1;
      if (RULE_POLICY_MODIFIERS.has(tokens[policyIndex])) {
        // type,value,no-resolve → 未写显式策略，默认 DIRECT
        if (tokens.length <= 3) continue;
        policyIndex -= 1;
      }
      const policy = tokens[policyIndex];

      if (!ALLOWED_RULE_POLICIES.has(policy)) {
        failures.push(`${plugin.name}:${line}  Rule 策略 "${policy}" 不在允许列表`);
      }
    }

    const mitmLines = [...(sections.get('MitM') || []), ...(sections.get('MITM') || [])];
    for (const { text, line } of mitmLines) {
      const trimmed = stripRuleComment(text);
      if (!trimmed) continue;

      const match = /^hostname\s*=\s*(.*)$/.exec(trimmed);
      if (!match) continue;

      const hosts = match[1].split(',').map((host) => host.trim()).filter(Boolean);
      if (hosts.includes('*')) {
        failures.push(`${plugin.name}:${line}  MitM 使用裸 *`);
      }
      for (const host of hosts) {
        if (/^\*\.(com|cn|net|org|io|co|me|tv)$/i.test(host)) {
          warnings.push(`${plugin.name}:${line}  MitM 通配过宽：${host}`);
        }
      }
    }
  }

  return {
    status: failures.length ? 'fail' : warnings.length ? 'warn' : 'pass',
    summary: `${plugins.length} 个插件`,
    details: [
      ...failures.map((line) => red(line)),
      ...warnings.map((line) => yellow(line)),
    ],
  };
}

/** 解析 loon/README.md 中的插件版本声明 */
function parseDocVersions(content) {
  const entries = [];
  const lines = content.split(/\r?\n/);
  const pattern = /\[([^\]]+)\]\(\.\/([^)\s]+\.plugin)\)(?:\s*\(\s*v?([0-9][^)\s]*)\s*\))?/;

  lines.forEach((line, index) => {
    const match = pattern.exec(line);
    if (!match) return;
    entries.push({
      line: index + 1,
      plugin: match[2],
      docVersion: match[3] || null,
      raw: line,
    });
  });

  return entries;
}

function checkDocVersions(plugins) {
  const content = readText('loon/README.md');
  if (content === null) {
    return { status: 'fail', summary: '缺少 loon/README.md', details: [] };
  }

  const actual = new Map(plugins.map((plugin) => [plugin.name, plugin.headers.get('version') || null]));
  const mismatches = [];
  const unversioned = [];

  for (const entry of parseDocVersions(content)) {
    const realVersion = actual.get(entry.plugin);
    if (!realVersion) continue; // 交给元数据检查报告

    if (!entry.docVersion) {
      unversioned.push(`${entry.plugin}  实际 v${realVersion}（文档第 ${entry.line} 行）`);
    } else if (entry.docVersion !== realVersion) {
      mismatches.push(`${entry.plugin}  文档 ${entry.docVersion} / 实际 ${realVersion}`);
    }
  }

  const details = [
    ...mismatches.map((line) => red(`✗ ${line}`)),
    ...unversioned.map((line) => yellow(`未标版本：${line}`)),
  ];

  return {
    status: mismatches.length ? 'fail' : 'pass',
    summary: `${mismatches.length} 处不一致，${unversioned.length} 个未标版本`,
    details,
  };
}

function checkPluginsInReadme(plugins) {
  const docs = [readText('README.md') || '', readText('loon/README.md') || ''].join('\n');
  const failures = [];

  for (const plugin of plugins) {
    if (README_SKIP_PLUGINS.includes(plugin.name)) continue;
    if (!docs.includes(plugin.name)) failures.push(`${plugin.name}  未出现在 README.md 或 loon/README.md`);
  }

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `${plugins.length} 个插件（白名单跳过 ${README_SKIP_PLUGINS.length} 个）`,
    details: failures.map((line) => red(line)),
  };
}

function collectRelativeLinks(content) {
  const links = [];
  for (const match of content.matchAll(/\]\(\.\/([^)]+)\)/g)) links.push(match[1]);
  for (const match of content.matchAll(/href="\.\/([^"]+)"/g)) links.push(match[1]);
  return links;
}

function checkDeadLinks() {
  const docs = ['README.md', 'loon/README.md'];
  const failures = [];

  for (const doc of docs) {
    const content = readText(doc);
    if (content === null) {
      failures.push(`${doc}  文件不存在`);
      continue;
    }

    const baseDir = path.posix.dirname(doc);
    for (const rawLink of collectRelativeLinks(content)) {
      const cleaned = rawLink.split('#')[0].split('?')[0];
      if (!cleaned || /^https?:\/\//i.test(cleaned)) continue;

      const target = path.posix.normalize(path.posix.join(baseDir === '.' ? '' : baseDir, cleaned));
      if (!repoPathExists(target)) failures.push(`${doc}  →  ${cleaned}（解析为 ${target}）`);
    }
  }

  return {
    status: failures.length ? 'fail' : 'pass',
    summary: `扫描 ${docs.length} 个文档`,
    details: failures.map((line) => red(line)),
  };
}

function findPluginTable(lines) {
  const headerIndex = lines.findIndex((line) => {
    const cells = splitTableRow(line);
    return cells.includes('名称') && cells.includes('功能');
  });
  if (headerIndex === -1) return null;

  const rows = [];
  for (let index = headerIndex + 2; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim().startsWith('|')) break;
    rows.push({ line: index + 1, cells: splitTableRow(line) });
  }

  return { header: splitTableRow(lines[headerIndex]), rows };
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function checkTableWidth() {
  const content = readText('README.md');
  if (content === null) return { status: 'fail', summary: '缺少 README.md', details: [] };

  const lines = content.split(/\r?\n/);
  const table = findPluginTable(lines);
  if (!table) return { status: 'fail', summary: '未找到插件表格', details: [] };

  const nameIndex = table.header.indexOf('名称');
  const descIndex = table.header.indexOf('功能');
  const overflow = [];
  const maxima = { name: { width: 0, label: '' }, desc: { width: 0, label: '' } };

  for (const row of table.rows) {
    const name = row.cells[nameIndex] || '';
    const desc = row.cells[descIndex] || '';
    const nameWidth = displayWidth(name);
    const descWidth = displayWidth(desc);
    const label = name.replace(/\*\*|__|`/g, '').replace(/<[^>]*>/g, '').trim();

    if (nameWidth > maxima.name.width) maxima.name = { width: nameWidth, label };
    if (descWidth > maxima.desc.width) maxima.desc = { width: descWidth, label };

    if (nameWidth > TABLE_WIDTH_LIMITS.name) {
      overflow.push(`第 ${row.line} 行「${label}」名称列 ${nameWidth} > ${TABLE_WIDTH_LIMITS.name}`);
    }
    if (descWidth > TABLE_WIDTH_LIMITS.desc) {
      overflow.push(`第 ${row.line} 行「${label}」功能列 ${descWidth} > ${TABLE_WIDTH_LIMITS.desc}`);
    }
  }

  const summary =
    `名称列最大 ${maxima.name.width}（「${maxima.name.label}」，阈值 ${TABLE_WIDTH_LIMITS.name}），` +
    `功能列最大 ${maxima.desc.width}（「${maxima.desc.label}」，阈值 ${TABLE_WIDTH_LIMITS.desc}）`;

  return {
    status: overflow.length ? 'warn' : 'pass',
    summary,
    details: overflow.map((line) => yellow(line)),
  };
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

const checks = [
  { name: 'JS 语法', run: checkJsSyntax },
  { name: 'Loon 脚本非 ESM 兼容性', run: () => checkLoonScriptCompatibility(pluginList) },
  { name: 'BoxJS JSON 语法', run: checkBoxJsJson },
  { name: 'Python 语法', run: checkPythonSyntax },
  { name: '插件脚本引用完整性', run: () => checkPluginReferences(pluginList) },
  { name: '缓存参数 ?v=', run: () => checkCacheBusting(pluginList) },
  { name: '插件元数据', run: () => checkPluginMetadata(pluginList) },
  { name: '插件段名与脚本语法', run: () => checkPluginSyntax(pluginList) },
  { name: '插件 Rule / MitM 边界', run: () => checkPluginRuleBoundaries(pluginList) },
  { name: '文档版本号一致性', run: () => checkDocVersions(pluginList) },
  { name: '插件在 README 中被收录', run: () => checkPluginsInReadme(pluginList) },
  { name: '文档死链', run: checkDeadLinks },
  { name: '表格宽度', run: checkTableWidth },
  { name: '第三方 URL 可达性', run: () => checkThirdPartyUrls(pluginList) },
  { name: '[Argument] 开关接线', run: () => checkArgumentSwitches(pluginList) },
  { name: '插件日期新鲜度', run: () => checkPluginDateFreshness(pluginList) },
];

const pluginList = listPlugins();

/**
 * 仅当作为入口脚本直接运行时才执行校验。
 * 被 tools/sync-cache-bust.mjs 等模块 import 时应保持静默，只提供导出的工具函数。
 */
async function runChecks() {
  console.log();
  console.log(bold(cyan('MyCookieCenter 仓库校验')));
  console.log(dim(`仓库根目录：${ROOT}`));
  console.log();

  const results = [];
  for (const check of checks) {
    let result;
    try {
      // 同步检查直接返回对象，异步检查（第三方 URL 探测）返回 Promise
      result = await check.run();
    } catch (error) {
      result = { status: 'fail', summary: '检查执行异常', details: [red(error.stack || String(error))] };
    }
    results.push({ ...check, ...result });

    const icon =
      result.status === 'pass' ? green('✓') : result.status === 'warn' ? yellow('⚠') : red('✗');
    const title = result.status === 'fail' ? red(check.name) : check.name;
    console.log(`${icon} ${title}  ${dim('—')} ${result.summary}`);
    for (const line of new Set(result.details || [])) console.log(`    ${line}`);
  }

  const failed = results.filter((result) => result.status === 'fail').length;
  const warned = results.filter((result) => result.status === 'warn').length;

  console.log();
  const summaryParts = [`${results.length} checks`, `${failed} failed`];
  if (warned) summaryParts.push(`${warned} warned`);
  const summaryText = summaryParts.join(', ');
  console.log(failed ? red(bold(summaryText)) : green(bold(summaryText)));
  console.log();

  process.exitCode = failed ? 1 : 0;
}

// 入口保护：只有直接执行才跑，被 import 时不跑。
// 注意不能用 realpath 比较：Windows 下 argv[1] 可能是短路径或大小写不同。
// 用「本文件路径是否出现在 argv[1]」+ 文件名后缀判断更稳。
const __selfPath = fileURLToPath(import.meta.url).replace(/\\/g, '/').toLowerCase();
const __argvPath = (process.argv[1] || '').replace(/\\/g, '/').toLowerCase();
const invokedDirectly = __argvPath.endsWith('tools/verify.mjs') || __argvPath === __selfPath;
if (invokedDirectly) await runChecks();
