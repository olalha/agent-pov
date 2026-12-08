// A made-up session, as normalised events, for evaluating the narrator where no recording has the shape we
// need: about 30 minutes; a feature with a failing test and a fix; a colleague; a boss who nitpicks more and
// more (six tiny changes, closer and closer together); then thanks, a calm stretch of long runs, a last small
// ask and the end. Deterministic. Writes the events as JSON, for tools/demo.ts <file.json>.
//   node tools/synthetic-session.ts > synthetic.json
import type { Event } from '../src/types/events.ts';

const events: Event[] = [];
let t = 0, k = 0, id = 0;
const add = (e: Record<string, unknown>) => { events.push({ key: `s${k++}`, t: +t.toFixed(1), ...e } as unknown as Event); };
const boss = (text: string) => add({ kind: 'user_msg', text });
const read = (files: string[]) => { for (const f of files) { const i = `r${id++}`; add({ kind: 'tool_call', id: i, tool: 'Read', toolKind: 'read', title: f, locations: [f] }); t += 0.6; add({ kind: 'tool_result', id: i, tool: 'Read', toolKind: 'read', ok: true, excerpt: `// ${f}` }); t += 0.4; } };
const edit = (path: string, from: string, to: string) => { const i = `e${id++}`; add({ kind: 'tool_call', id: i, tool: 'Edit', toolKind: 'edit', title: path, diff: { path, old: from, new: to } }); t += 1; add({ kind: 'tool_result', id: i, tool: 'Edit', toolKind: 'edit', ok: true, excerpt: 'ok' }); t += 2; };
const test = (secs: number, failed: number, passed: number) => {
  const i = `t${id++}`; add({ kind: 'tool_call', id: i, tool: 'Bash', toolKind: 'execute', title: 'npm test', command: 'npm test' }); t += secs;
  add({ kind: 'tool_result', id: i, tool: 'Bash', toolKind: 'execute', ok: failed === 0, excerpt: failed ? `FAIL src/report.test.ts\n  ✕ totals round half up (12 ms)\nTests: ${failed} failed, ${passed} passed` : `Tests: ${passed} passed` }); t += 2;
};
const reply = (text: string) => { add({ kind: 'agent_final', text }); t += 0.5; add({ kind: 'turn_end' }); };
const think = (text: string, secs = 4) => { add({ kind: 'agent_text', text }); t += secs; };
const colleague = (task: string, secs: number, report: string) => { const i = `c${id++}`; add({ kind: 'subagent_start', id: i, title: task, excerpt: task }); t += secs; add({ kind: 'subagent_end', id: i, status: 'completed', excerpt: report }); t += 2; };

// the ask
boss('the monthly report totals are off by a cent sometimes. can you fix it today?'); t += 4;
think('Reading the report code and its tests.'); read(['src/report.ts', 'src/money.ts', 'src/report.test.ts']);
test(18, 1, 23); think('One test fails: totals round half down. The cents are summed after rounding each line.', 6);
edit('src/money.ts', 'Math.round(x * 100) / 100', 'roundHalfUp(sum(lines))'); test(20, 0, 24);
colleague('check the report against last month\'s real invoices', 95, 'All 214 invoices match to the cent.');
reply('Fixed: totals now round once, at the end. All tests pass and last month\'s invoices match.'); t += 70;
// the nitpicks: six tiny changes, closer and closer together
const nits = ['looks good. can the total be bold?', 'hmm, bold is a bit much. semi-bold?', 'can the currency sign go after the number?', 'actually before was better. put it back', 'the font size of the total, one pixel bigger?', 'one pixel smaller. sorry. the previous one'];
nits.forEach((n, i) => {
  boss(n); t += 3; read(['src/report.css']); edit('src/report.css', 'font-weight: 400', `font-weight: ${500 + i * 100}`);
  test(24 - i * 2, i === 3 ? 1 : 0, 24); if (i === 3) { edit('src/report.ts', 'sign after', 'sign before'); test(20, 0, 24); }
  reply('Done.'); t += Math.max(15, 60 - i * 9);
});
// the boss turns nice
boss('honestly, thank you. that cent bug was costing us real money. take it easy for the rest of the day 🙏'); t += 6;
reply('Glad it helped. I\'ll tidy the report code while it\'s quiet.'); t += 40;
// a calm stretch: long runs, no hurry
for (let i = 0; i < 8; i++) {
  think('Tidying: one small refactor at a time, tests after each.', 8); read([`src/report-${i}.ts`]);
  edit(`src/report-${i}.ts`, 'var ', 'const '); test(70 + i * 10, 0, 24); t += 25;
}
boss('one tiny thing when you have a sec: the footer says 2023'); t += 4;
edit('src/footer.ts', '2023', 'new Date().getFullYear()'); test(30, 0, 24);
reply('Footer shows the current year now.'); t += 20;
boss('perfect, thanks! have a good weekend'); t += 5;
reply('You too.');
console.log(JSON.stringify({ events, startedAt: null }));
console.error(`synthetic session: ${events.length} events, ${(t / 60).toFixed(1)} min`);
