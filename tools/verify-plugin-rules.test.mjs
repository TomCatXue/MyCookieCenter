import assert from 'node:assert/strict';
import {
  checkLoonScriptCompatibility,
  checkPluginDateFreshness,
  checkPluginRuleBoundaries,
  checkPluginSyntax,
} from './verify.mjs';

const plugin = (content) => ({ name: 'fixture.plugin', content, headers: new Map() });
const rule = (content) => checkPluginRuleBoundaries([plugin(content)]);
const syntax = (content) => checkPluginSyntax([plugin(content)]);
const loonCompat = (code) =>
  checkLoonScriptCompatibility(
    [plugin('[Script]\nrequest if ${url} ~= /x/ then script("https://raw.githubusercontent.com/TomCatXue/MyCookieCenter/main/scripts/a.js")\n')],
    () => code,
  );
const freshness = (date) =>
  checkPluginDateFreshness([
    { name: 'fixture.plugin', content: '', headers: new Map([['date', date]]) },
  ]);

const cases = [
  ['rule without policy defaults to DIRECT', rule('[Rule]\nDOMAIN,example.com\n'), 'pass'],
  ['no-resolve without policy defaults to DIRECT', rule('[Rule]\nDOMAIN,example.com,no-resolve\n'), 'pass'],
  ['no-resolve with PROXY', rule('[Rule]\nIP-CIDR,1.2.3.4/32,PROXY,no-resolve\n'), 'pass'],
  ['no-resolve with custom policy', rule('[Rule]\nDOMAIN,example.com,CUSTOM,no-resolve\n'), 'fail'],
  ['FINAL with PROXY', rule('[Rule]\nFINAL,PROXY\n'), 'pass'],
  ['FINAL with custom policy', rule('[Rule]\nFINAL,CUSTOM\n'), 'fail'],
  ['inline # comment is stripped', rule('[Rule]\nDOMAIN,example.com,PROXY # note\n'), 'pass'],
  ['inline // comment is stripped', rule('[Rule]\nDOMAIN,example.com,CUSTOM // note\n'), 'fail'],
  ['bare * in MitM', rule('[MitM]\nhostname = *\n'), 'fail'],
  ['correct MitM case', syntax('[MitM]\nhostname = example.com\n'), 'pass'],
  ['wrong Mitm case', syntax('[Mitm]\nhostname = example.com\n'), 'fail'],
  ['wrong MITM case', syntax('[MITM]\nhostname = example.com\n'), 'fail'],
  ['wrong URL Rewrite section', syntax('[URL Rewrite]\nrequest if ${url} ~= /x/ then reject(200)\n'), 'fail'],
  ['legacy script-path', syntax('[Script]\nrequest if ${url} ~= /x/ then script-path=/tmp/a.js\n'), 'fail'],
  ['response without guard', syntax('[Script]\nresponse then script("https://example.com/a.js")\n'), 'fail'],
  ['valid response guard', syntax('[Script]\nresponse if ${url} ~= /x/ then script("https://example.com/a.js")\n'), 'pass'],
  ['future date fails', freshness('2099-01-01 00:00'), 'fail'],
  ['past date without scripts passes', freshness('2026-12-14 00:00'), 'pass'],
  [
    'translation_enabled is not legacy enabled=',
    syntax(
      '[Script]\nresponse if ${url} ~= /x/ then script("https://example.com/a.js") with tag="x", timeout=1\n' +
        '[Argument]\ntranslation_enabled = switch, false, true, tag=启用字幕机翻\n',
    ),
    'pass',
  ],
  ['loon script rejects top-level export', loonCompat('export { foo };\n'), 'fail'],
  ['loon script allows CJS conditional export', loonCompat('if (typeof module !== "undefined") module.exports = {};\n'), 'pass'],
  ...(() => {
    const fmt = (ms) => {
      const d = new Date(ms + 8 * 60 * 60 * 1000);
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };
    const now = Date.now();
    return [
      ['plugin date uses BJT (UTC+8) even under TZ=UTC (now passes)', freshness(fmt(now)), 'pass'],
      ['plugin date >5min ahead of BJT fails under any TZ', freshness(fmt(now + 10 * 60 * 1000)), 'fail'],
    ];
  })(),
];

let failed = 0;
for (const [name, result, expected] of cases) {
  if (result.status !== expected) {
    failed += 1;
    console.error(`✗ ${name}: expected ${expected}, got ${result.status}`);
    for (const detail of result.details || []) console.error(`    ${detail}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

assert.equal(failed, 0, `${failed} fixture(s) failed`);
console.log(`\n${cases.length} plugin rule/syntax fixtures passed`);
