// Renders the actual Site Visits screen and CSS with fictional, offline role-scoped responses.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');
const { chromium, expect } = require('@playwright/test');

const screen = path.resolve(__dirname, '../src/webnext/features/site-visits/screens/SiteVisitsScreen.tsx');
const css = fs.readFileSync(screen.replace('.tsx', '.module.css'), 'utf8');
const el = React.createElement;
const day = '2027-01-01';
const record = (id, name, agentKey, visitDate, overrides = {}) => ({
  id, name, agentKey, agentName: 'Fixture recorder', visitDate, visitTime: '11:30',
  status: 'Booked', attended: null, deletedAt: null, site: 'Fixture estate', plot: '', contact: '',
  ...overrides,
});
const rows = [
  record('old', 'Earlier visit', 'agent-a', '2026-12-30'),
  record('other-morning', 'Other staff morning visit', 'agent-b', day, {visitTime:'09:00:00'}),
  record('another', 'Other staff afternoon visit', 'agent-b', day, {visitTime:'14:00:00'}),
  record('untimed', 'Untimed own visit', 'agent-a', day, {visitTime:null}),
  record('own-morning', 'Own morning visit', 'agent-a', day, {visitTime:'09:00'}),
  record('first', 'First own visit', 'agent-a', '2027-01-02'),
  record('later', 'Later own visit', 'agent-a', '2027-01-07'),
  record('long', 'An exceptionally long fictional name '.repeat(12), 'agent-a', '2027-01-07'),
  record('cancel', 'Cancelled visit', 'agent-a', day, { deletedAt: day, status: 'Cancelled' }),
];
const jsx = ts.transpileModule(fs.readFileSync(screen, 'utf8'), {compilerOptions:{
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop:true,
}}).outputText;
function render(role, windowed) {
  const data = rows.filter(v=>(role==='manager'||v.agentKey==='agent-a')&&!v.deletedAt);
  const identity = {profile:{key:'agent-a',role},demoMode:false};
  const ready = data => ({data,isSuccess:true,isError:false,isPaused:false});
  const box = ({children}) => el('div',null,children);
  const mocks = {
    'react-router': {useNavigate:()=>()=>{},useSearchParams:()=>[new URLSearchParams(windowed?'view=upcoming-week':'')]},
    '../hooks/useMobileVisitSlotClock': {useMobileVisitSlotClock:()=>Date.parse(day+'T12:00:00Z')},
    '../../../shared/hooks/useGhanaBusinessDay': {useGhanaBusinessDay:()=>day},
    '../../../shared/hooks/useScopedActivity': {usePipelineRegister:()=>ready([])},
    '../../../shared/lib/pipelineVisitsLink': {pipelineVisitRange:()=>null},
    '@tanstack/react-query':{useQuery:({queryKey})=>ready(queryKey[0]==='site-visit-booking-company-access'?{view:false}:[])},
    '@/lib/supabase.client':{requireSupabase:()=>{throw Error('fixture must stay offline')}},
    '../../../auth/useSessionStore':{useSessionStore:select=>select(identity)},
    '../../../shared/ui/Icon':{Icon:()=>null},
    '../../../shared/ui/PipePill':{PipePill:({label})=>el('span',null,label),PipePillStrip:box},
    '../../../shared/ui/PeriodFilterBar':{PeriodFilterBar:()=>null},
    '../../../shared/lib/periodFilter':{inPeriodRange:()=>true,usePeriodFilter:()=>({range:null})},
    '../../memos/hooks/useMemos':{useStaffDirectory:()=>ready([])},
    '../hooks/useSiteVisits':{useAllSiteVisits:({upcoming,cancelled})=>ready(cancelled?[]:upcoming?data.filter(v=>v.visitDate>=upcoming.start&&v.visitDate<=upcoming.until):data),useCancelSiteVisit:()=>({})},
    '../hooks/useSiteVisitFormPdf':{useDownloadSiteVisitFormPdf:()=>({})},
    '../components/SiteVisitRouteLink':{SiteVisitRouteLink:props=>el('a',props)},
    './SiteVisitsScreen.module.css':Object.fromEntries([...css.matchAll(/\.([a-zA-Z]\w*)/g)].map(([,name])=>[name,name])),
  };
  const mod={exports:{}};
  new Function('require','module','exports',jsx)(key=>mocks[key]??require(key.startsWith('../lib/')?path.resolve(path.dirname(screen),key+'.ts'):key),mod,mod.exports);
  return renderToStaticMarkup(el(mod.exports.SiteVisitsScreen));
}
(async()=>{
  const browser = await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try {
    for(const [width,role,windowed] of [[320,'agent',false],[390,'manager',true],[1440,'manager',false]]) {
      const page = await browser.newPage({viewport:{width,height:900},offline:true});
      const dark = width===390;
      await page.setContent(`<style>*{box-sizing:border-box}body{margin:0;font-family:system-ui;background:var(--c-paper);color:var(--c-text)}:root{--r-md:14px;--r-pill:999px;--shadow:none;--c-accent:#2563eb;--primary-foreground:#fff;--c-card:${dark?'#14213d':'#fff'};--c-text:${dark?'#f1f5f9':'#172554'};--c-line:${dark?'#334155':'#cbd5e1'};--c-paper:${dark?'#0f172a':'#f8fafc'};--c-muted:${dark?'#cbd5e1':'#475569'}}${css}</style>${render(role,windowed)}`);
      const link=page.getByRole('link',{name:'Log visit',exact:true});
      await expect(link).toHaveAttribute('href','/dashboard/site-visits/new');
      assert.ok((await link.boundingBox()).height>=44);
      const next=page.getByRole('region',{name:'Next visit'});
      const tools=page.locator('.mobileTools summary');
      if(width<640){
        await expect(next.getByRole('link',{name:'Open visit'})).toHaveAttribute('href','/dashboard/site-visits/'+(role==='agent'?'first':'another'));
        await expect(page.getByText(role==='agent'?'Own morning visit':'Other staff morning visit',{exact:true})).toBeVisible();
        if(role==='manager') await expect(next).toContainText('14:00 Ghana time');
        await expect(page.getByRole('link',{name:/Visit reports/})).toHaveCount(0);
        await page.keyboard.press('Tab');
        await expect(link).toBeFocused();
        await tools.click();
        await expect(page.getByRole('link',{name:/Visit reports/})).toHaveCount(1);
        await expect(page.getByRole('link',{name:/Visit reports/})).toHaveAttribute('href','/dashboard/site-visits/reports');
        if(role==='agent') await expect(page.getByRole('link',{name:/Book for a Company Lead/})).toHaveCount(0);
      } else {
        await expect(next).toHaveCount(0);
        await expect(page.getByRole('link',{name:/Visit reports/})).toBeVisible();
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await page.close();
      console.log(`${width}px ${role}: taps, visit scope, report navigation and width passed`);
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});
