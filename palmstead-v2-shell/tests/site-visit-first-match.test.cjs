const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, imports = {}) {
  const exports = {};
  const body = ts.transpile(fs.readFileSync(file,'utf8'), { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 });
  vm.runInNewContext(body, { exports, require(name) { assert.ok(Object.hasOwn(imports, name)); return imports[name]; } });
  return exports;
}
const sameName = (id, agent) => ({ id, name: 'Kwame Mensah', contact: '0244000010', agent });
const { bookingSuggestions } = load('src/webnext/features/site-visits/lib/bookingRecognition.ts', {
  '../../pipeline/components/recognition/recognition': load('src/webnext/features/pipeline/components/recognition/recognition.ts'),
});
const early = [sameName('company-match','company'),sameName('staff-match','staff')];
const base = { typedName:'Mens', owner:'company', checked:false, failed:false, locked:false, checkedRows:[] };
const ids = (x) => Array.from(bookingSuggestions(x), ({id})=>id);

test('a cold suggestion can arrive before the booking verification lists', () => {
  assert.deepEqual(ids(base), []);
  assert.deepEqual(ids({...base, earlyRows:early}), ['company-match']);
});
test('once verification completes it replaces preliminary results, not merges with them', () => {
  const known = [sameName('new-current-record','company')];
  assert.deepEqual(ids({...base, checked:true, checkedRows:known, earlyRows:early}), ['new-current-record']);
});
test('unlinked, failed, or already-selected flows do not show preliminary results', () => {
  for (const flags of [{owner:''},{failed:true},{locked:true}])
    assert.deepEqual(ids({...base, earlyRows:early, ...flags}), []);
});
test('booking still uses only the exact identity found in the verified-source list', () => {
  const form = fs.readFileSync('src/webnext/features/site-visits/screens/AddSiteVisitScreen.tsx','utf8');
  assert.match(form, /useRecognitionSearch\(profile\?\.key/);
  assert.match(form, /!finalCandidatesReady && !failedLeadLookups\.length/);
  assert.match(form, /sourceMatches\.find\(\(lead\) => lead\.id === selectedLeadId\)/);
  assert.match(form, /const canCheckBooking = \(!recognizedId \|\| \(!!recognizedClient && finalCandidatesReady\)\).*leadsReady && visitsReady/);
  assert.match(form, /if \(!canCheckBooking\)/);
  assert.match(form, /leadId: selectedExistingLeadId/);
});
