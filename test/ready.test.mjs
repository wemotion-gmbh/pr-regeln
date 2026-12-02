import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lastReport, readyBlockers } from '../lib/ready.mjs';

const HEAD = 'abc1234def5678abc1234def5678abc1234def56';
const BODY = '## Abhängigkeiten und Reihenfolge\nKeine.\n';
const pr = (over = {}) => ({
  forge: 'github', repo: 'r', head: 'feat/x', base: 'beta', headSha: HEAD, title: 't', body: BODY, draft: true, labels: [],
  author: { login: 'someone', type: 'User' }, createdAt: '2026-12-02T10:00:00Z', files: [], ...over,
});
const report = (head, critical, round = 2) => ({ body: `🤖 *Geschrieben von der KI.*\n\n## Bericht\n…\n\npr-pruefen · Runde ${round} · Head ${head} · Kritisch offen: ${critical}\n` });
const codes = (list) => list.map((f) => f.code);

test('the last comment whose last line starts with "pr-pruefen ·" is the report', () => {
  const comments = [report('1111111', 2, 1), { body: 'Danke!' }, report('abc1234', 0, 2), { body: 'Merge folgt.' }];
  assert.deepEqual(lastReport(comments), { round: 2, head: 'abc1234', critical: 0 });
  assert.equal(lastReport([{ body: 'nichts' }]), null);
  assert.equal(lastReport([]), null);
});

test('a report line in another form is no valid report', () => {
  assert.deepEqual(lastReport([{ body: 'x\npr-pruefen · Runde 2 · Kritisch offen: 0' }]), { malformed: 'pr-pruefen · Runde 2 · Kritisch offen: 0' });
});

test('ready with a report without critical findings at the current head, no stop and a clean check', () => {
  assert.deepEqual(readyBlockers(pr(), [report('abc1234', 0)]), []);
  assert.deepEqual(readyBlockers(pr(), [report(HEAD, 0)]), []);
});

test('no report, a report for an older head or with critical findings blocks', () => {
  assert.deepEqual(codes(readyBlockers(pr(), [])), ['R1']);
  assert.deepEqual(codes(readyBlockers(pr(), [{ body: 'x\npr-pruefen · Runde 2 · Kritisch offen: 0' }])), ['R1']);
  assert.deepEqual(codes(readyBlockers(pr(), [report('9999999', 0)])), ['R2']);
  assert.deepEqual(codes(readyBlockers(pr(), [report('abc1234', 1)])), ['R3']);
  assert.deepEqual(codes(readyBlockers(pr(), [report('abc1234', 0), report('abc1234', 2, 3)])), ['R3']);
});

test('a stop line blocks, also a malformed one or one pr-pruefen wrote', () => {
  for (const body of [`Merge-Stopp: erst nach fusion-api-v3#1 live\n\n${BODY}`, `Merge-Stopp: pr-pruefen Runde 2: Kritisch offen 1 (Head abc1234)\n\n${BODY}`, `${BODY}\n**Merge-Stopp:** warten`]) {
    assert.ok(codes(readyBlockers(pr({ body }), [report('abc1234', 0)])).includes('R4'), body);
  }
});

test('errors of the rule check block, the migration rule too', () => {
  assert.ok(codes(readyBlockers(pr({ head: 'feature/x' }), [report('abc1234', 0)])).includes('K7'));
  const files = [{ path: 'database/migrations/x.php', patch: "@@ -1 +1,2 @@\n+        $table->dropColumn('a');" }];
  assert.deepEqual(codes(readyBlockers(pr({ files }), [report('abc1234', 0)])), ['M1']);
});

// the command line

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

test('pr-regeln ready needs a PR address', () => {
  for (const args of [['ready'], ['ready', 'not-a-url'], ['ready', 'https://github.com/o/r/pull/1', 'https://github.com/o/r/pull/2'], ['ready', 'https://github.com/o/r/pull/1', '--json']]) {
    const r = cli(...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /pr-regeln ready <PR-URL>/, args.join(' '));
  }
  assert.match(cli('help').stdout, /pr-regeln ready <PR-URL>/);
});

test('a short head of the forge (Bitbucket gives 12 characters) matches a longer report head', () => {
  assert.deepEqual(readyBlockers(pr({ headSha: HEAD.slice(0, 12) }), [report(HEAD, 0)]), []);
  assert.deepEqual(codes(readyBlockers(pr({ headSha: HEAD.slice(0, 12) }), [report('abc1234ee', 0)])), ['R2']);
});
