import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(import.meta.dirname, '..');
const TARGETS = ['ql_script'];
const STRICT = process.argv.includes('--strict');

const files = [];
for (const target of TARGETS) {
  const dir = path.join(ROOT, target);
  if (!fs.existsSync(dir)) continue;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/\.(py|js)$/i.test(entry.name)) continue;
    files.push(path.join(dir, entry.name));
  }
}

function add(result, file, level, message) {
  result.push({ file: path.relative(ROOT, file), level, message });
}

const results = [];
for (const file of files.sort()) {
  const text = fs.readFileSync(file, 'utf8');
  const isPython = file.toLowerCase().endsWith('.py');

  if (!/\bnew\s+Env\s*\(/.test(text)) {
    add(results, file, 'warn', '缺少 new Env(...) 任务名声明');
  }

  const cronMatch = text.match(/(?:@cron|cron\s*:)\s*([0-9*/,.\- ]{5,})/i);
  if (!cronMatch) {
    add(results, file, 'warn', '未找到 @cron/cron: 头部声明');
  } else {
    const fields = cronMatch[1].trim().split(/\s+/).filter(Boolean);
    if (fields.length !== 5) {
      add(results, file, 'warn', `cron 字段数为 ${fields.length}，应为 5 段`);
    }
  }

  if (!/(?:@tag|tag\s*:)/i.test(text)) {
    add(results, file, 'warn', '未找到 @tag/tag: 面板标签');
  }

  if (!/FORCE_RUN/.test(text)) {
    add(results, file, 'warn', '未发现 FORCE_RUN 调试逃生开关');
  }

  if (isPython) {
    if (/datetime\.now\s*\(/.test(text) && !/def\s+now_cn\s*\(/.test(text)) {
      add(results, file, 'warn', '使用 datetime.now() 但未见 now_cn() 统一时区封装');
    }
    if (/[\u4e00-\u9fff]/.test(text) && !/stdout\.reconfigure\s*\(/.test(text)) {
      add(results, file, 'warn', '含中文输出但未见 sys.stdout.reconfigure(encoding="utf-8")');
    }
  } else if (/process\.env\./.test(text) && !/FORCE_RUN/.test(text)) {
    add(results, file, 'warn', '读取 process.env 但未发现 FORCE_RUN');
  }
}

if (!files.length) {
  console.log('Qinglong 规范报告：未找到 ql_script/*.py|*.js');
  process.exit(0);
}

const byFile = new Map();
for (const row of results) {
  if (!byFile.has(row.file)) byFile.set(row.file, []);
  byFile.get(row.file).push(row);
}

console.log(`Qinglong 规范报告：${files.length} 个脚本，${results.length} 条提示`);
for (const [file, rows] of [...byFile.entries()].sort()) {
  console.log(`\n${file}`);
  for (const row of rows) console.log(`  - ${row.level}: ${row.message}`);
}

if (!results.length) console.log('全部通过。');
if (STRICT && results.length) process.exit(1);
