const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { createRequire } = require('node:module');
const ts = require('typescript');

const modules = new Map();
function load(file) {
  if (modules.has(file)) return modules.get(file).exports;
  const local = { exports: {} };
  modules.set(file, local);
  const raw = readFileSync(file, 'utf8');
  const { outputText } = ts.transpileModule(raw, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  const nodeRequire = createRequire(file);
  const req = id => id.startsWith('.') ? load(resolve(dirname(file), id + '.ts')) : nodeRequire(id);
  new Function('module','exports','require',outputText)(local, local.exports, req);
  return local.exports;
}
const {sameLeaveDates,samePlannedLeaveSnapshot,revisePlannedLeaveLetter,reviewedLetterMatchesDates} = load(resolve('src/webnext/features/leave/lib/leavePlanEdit.ts'));
const old=['2027-01-12','2027-01-13'], next=['2027-01-19','2027-01-20','2027-01-21'];
const original='Date: 1 January 2027\n\nI am writing to formally request a leave of absence for 2 days in 2027. I have made arrangements.\n\nThe specific date(s) requested are:\n- 12 January 2027\n- 13 January 2027\n\nHandover: preserve the handwritten instruction.\n\nI would be grateful';
test('same dates in a different order do not require an edit; invalid or duplicated dates cannot compare equal',()=>{
 assert.equal(sameLeaveDates(old,[...old].reverse()),true);assert.equal(sameLeaveDates(old,[old[0],old[0]]),false);assert.equal(sameLeaveDates(['2027-02-30'],['2027-02-30']),false);assert.equal(revisePlannedLeaveLetter(original,old,[...old].reverse()),original);
});
test('exact template fragments update count and dates and retain custom text',()=>{
 const revised=revisePlannedLeaveLetter(original,old,next);
 assert.match(revised,/3 days in 2027/);assert.match(revised,/- 19 January 2027\n- 20 January 2027\n- 21 January 2027/);assert.match(revised,/Handover: preserve the handwritten instruction\./);assert.doesNotMatch(revised,/- 12 January 2027|- 13 January 2027/);assert.equal(reviewedLetterMatchesDates(revised,old,next),true);
});
test('unknown custom wording remains untouched and cannot be saved with an old list',()=>{
 const custom='My custom request\n- 12 January 2027\n- 13 January 2027\nHandover retained';assert.equal(revisePlannedLeaveLetter(custom,old,next),custom);
 assert.equal(reviewedLetterMatchesDates(custom,old,next),false);assert.equal(reviewedLetterMatchesDates(custom+'\n'+next.join('\n'),old,next),false);assert.equal(reviewedLetterMatchesDates('Handover retained\n'+next.join('\n'),old,next),true);
 assert.equal(reviewedLetterMatchesDates('21 January 2027',old,['2027-01-01']),false);
});
test('fresh snapshot must match exact request, owner, planned status, original dates and letter',()=>{
 const snapshot={id:'a',agentKey:'staff',status:'planned',dates:old,letterText:original};assert.equal(samePlannedLeaveSnapshot(snapshot,{...snapshot,dates:[...old].reverse()}),true);
 for(const patch of [{id:'b'},{agentKey:'other'},{status:'pending'},{dates:next},{letterText:'other'}]) assert.equal(samePlannedLeaveSnapshot(snapshot,{...snapshot,...patch}),false);
 assert.equal(samePlannedLeaveSnapshot(snapshot,null),false);
});
