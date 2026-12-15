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
const links = require('../src/webnext/shared/lib/pipelineVisitsLink.ts');
const dateFilter = require('../src/webnext/shared/lib/periodFilter.ts');
const range = {from: '2027-01-01', to: '2027-01-07'};
const linked = {leadId:'lead-a',clientPool:'personal',attended:true};
const rows = [
  record('linked', 'Linked attended', 'agent-a', day, linked),
  record('past', 'Past unconfirmed', 'agent-a', '2026-12-21', {...linked,attended:null}),
  record('future', 'Future unconfirmed', 'agent-a', '2027-01-03', {...linked,attended:null}),
  record('out', 'Outside selected dates', 'agent-a', '2027-01-10', linked),
  record('unrelated', 'Unrelated attended', 'agent-a', day, {...linked,leadId:'unrelated'}),
  record('other', 'Other Pipeline attended', 'agent-b', day, {...linked,leadId:'lead-b'}),
];
const jsx = ts.transpileModule(fs.readFileSync(screen, 'utf8'), {compilerOptions:{
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop:true,
}}).outputText;
function render(role, search) {
  const data = rows.filter(v=>(role==='manager'||v.agentKey==='agent-a')&&!v.deletedAt);
  const identity = {profile:{key:'agent-a',role},demoMode:false};
  const ready = data => ({data,isSuccess:true,isError:false,isPaused:false});
  const box = ({children}) => el('div',null,children);
  const mocks = {
    'react-router': {useNavigate:()=>()=>{},useSearchParams:()=>[new URLSearchParams(search)]},
    '../hooks/useMobileVisitSlotClock': {useMobileVisitSlotClock:()=>Date.parse(day+'T12:00:00Z')},
    '../../../shared/hooks/useGhanaBusinessDay': {useGhanaBusinessDay:()=>day},
    '../../../shared/hooks/useScopedActivity': {usePipelineRegister:()=>ready([{id:'lead-a',agent:'agent-a'},{id:'lead-b',agent:'agent-b'}])},
    '../../../shared/lib/pipelineVisitsLink': links,
    '@tanstack/react-query':{useQuery:({queryKey})=>ready(queryKey[0]==='site-visit-booking-company-access'?{view:false}:[])},
    '@/lib/supabase.client':{requireSupabase:()=>{throw Error('fixture must stay offline')}},
    '../../../auth/useSessionStore':{useSessionStore:select=>select(identity)},
    '../../../shared/ui/Icon':{Icon:()=>null},
    '../../../shared/ui/PipePill':{PipePill:({label})=>el('span',null,label),PipePillStrip:box},
    '../../../shared/ui/PeriodFilterBar':{PeriodFilterBar:()=>null},
    '../../../shared/lib/periodFilter':dateFilter,
    '../../memos/hooks/useMemos':{useStaffDirectory:()=>ready([{key:'agent-a',role:'agent',name:'Fixture Staff A'}])},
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
    for(const [width,role] of [[320,'agent'],[320,'manager'],[1440,'agent'],[1440,'manager']]) {
      const page = await browser.newPage({viewport:{width,height:900},offline:true});
      const origin='https://palmstead-fixture.invalid';
      const href=links.pipelineVisitsHref(range,role==='manager'?'agent-a':undefined);
      const html=search=>`<style>*{box-sizing:border-box}body{margin:0;font-family:system-ui}:root{--c-accent:#2563eb;--primary-foreground:#fff;--c-card:#fff;--c-text:#172554;--c-line:#cbd5e1;--c-paper:#f8fafc;--c-muted:#475569}${css}</style>${render(role,search)}`;
      await page.route(origin+'/**',route=>{
        const url=new URL(route.request().url());
        return route.fulfill({status:200,contentType:'text/html',body:url.pathname==='/pipeline'?`<a href="${href}">Pipeline site visits</a>`:html(url.search)});
      });
      await page.goto(origin+'/pipeline');
      await page.getByRole('link',{name:'Pipeline site visits'}).click();
      await expect(page.getByText('1 linked attended visit',{exact:true})).toBeVisible();
      await expect(page.locator('time[datetime="2027-01-07"]')).toBeVisible();
      if(role==='manager') await expect(page.getByText('Fixture Staff A',{exact:false}).first()).toBeVisible();
      await expect(page.getByText('Linked attended',{exact:true})).toBeVisible();
      for(const name of ['Future unconfirmed','Outside selected dates','Unrelated attended','Other Pipeline attended']){
        await expect(page.getByText(name,{exact:true})).toHaveCount(0);
      }
      await expect(page.getByRole('region',{name:'Visit work queues'})).toHaveCount(0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await page.getByRole('link',{name:'Show all Site Visits'}).click();
      await expect(page).toHaveURL(origin+'/dashboard/site-visits');
      await expect(page.getByRole('button',{name:/Confirm attendance/})).toBeVisible();
      await page.close();
      console.log(`${width}px ${role}: real Pipeline href, exact date/scope/count, and full-register exit passed`);
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});
