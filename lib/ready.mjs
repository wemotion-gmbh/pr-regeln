// When a PR may leave the draft state: only with a report of pr-pruefen without critical findings at its current
// head, without a stop line and with a clean rule check. Then the full test suite runs once, on the head to merge.
import { checkPr, normalizeBody, stopLines } from './pr-rules.mjs';
import { bitbucketUpdatePr, exec, fetchComments, fetchPr } from './forges.mjs';
import { formatFindings } from './format.mjs';

const REPORT = /^pr-pruefen · Runde (\d+) · Head ([0-9a-f]{7,40}) · Kritisch offen: (\d+)$/i;
const finding = (code, message, fix) => ({ code, message, fix });
const NEW_ROUND = 'Neue Runde mit dem Skill pr-pruefen am aktuellen Head.';

/** The report of pr-pruefen: the last comment whose last line starts with "pr-pruefen ·". Comments in posting order. */
export function lastReport(comments) {
  for (let i = comments.length - 1; i >= 0; i--) {
    const last = String(comments[i]?.body ?? '').replace(/\r\n?/g, '\n').trimEnd().split('\n').pop().trim();
    if (!last.startsWith('pr-pruefen ·')) continue;
    const m = REPORT.exec(last.replace(/\s+/g, ' '));
    return m ? { round: Number(m[1]), head: m[2].toLowerCase(), critical: Number(m[3]) } : { malformed: last };
  }
  return null;
}

/** Why a PR may not leave the draft state; empty when it may. */
export function readyBlockers(pr, comments, result = checkPr({ ...pr, draft: false })) {
  const out = [];
  const report = lastReport(comments);
  const head = String(pr.headSha ?? '').toLowerCase();
  if (!report) {
    out.push(finding('R1', 'Es gibt noch keinen Bericht von pr-pruefen.', 'Erst mit dem Skill pr-pruefen prüfen. Fertig setzt pr-pruefen bei „Kritisch offen: 0“.'));
  } else if (report.malformed) {
    out.push(finding('R1', `Die letzte Zeile des letzten Berichts hat nicht die Form „pr-pruefen · Runde N · Head <sha7> · Kritisch offen: K“: „${report.malformed}“.`, NEW_ROUND));
  } else {
    // Both sides may be shortened: the report names 7 characters, Bitbucket gives 12.
    if (head.length < 7 || !(head.startsWith(report.head) || report.head.startsWith(head))) {
      out.push(finding('R2', `Der letzte Bericht (Runde ${report.round}) gilt für Head ${report.head.slice(0, 7)}, der PR steht auf ${head.slice(0, 7) || 'unbekannt'}.`, NEW_ROUND));
    }
    if (report.critical > 0) {
      out.push(finding('R3', `Der letzte Bericht (Runde ${report.round}) hat „Kritisch offen: ${report.critical}“.`, 'Die Kritisch-Funde beheben, dann neue Runde mit pr-pruefen.'));
    }
  }
  for (const s of stopLines(normalizeBody(pr.body, pr.forge))) {
    out.push(finding('R4', `Im PR-Text steht „Merge-Stopp: ${s}“.`, 'Fertig erst, wenn der Grund erledigt und die Zeile entfernt ist.'));
  }
  return [...out, ...result.errors];
}

/** Takes a PR out of the draft state if readyBlockers allows it. Returns { code, text }: 0 done, 1 blocked. */
export async function setReady(ref, { dryRun = false } = {}) {
  const pr = await fetchPr(ref);
  if (!pr.draft) return { code: 0, text: `Der PR ist schon fertig (kein Entwurf).\n\n${pr.url}` };
  const blockers = readyBlockers(pr, await fetchComments(ref));
  if (blockers.length) return { code: 1, text: `Nicht auf fertig gestellt, der PR bleibt Entwurf:\n${formatFindings(blockers)}\n\n${pr.url}` };
  if (dryRun) return { code: 0, text: `Alle Bedingungen erfüllt. Nichts geändert (--dry-run).\n\n${pr.url}` };
  if (ref.forge === 'github') await exec('gh', ['pr', 'ready', String(ref.number), '--repo', `${ref.owner}/${ref.repo}`]);
  else await bitbucketUpdatePr(ref, { draft: false });
  return { code: 0, text: `Auf fertig gestellt. Jetzt läuft die volle Testsuite am Head ${String(pr.headSha ?? '').slice(0, 7)}.\n\n${pr.url}` };
}
