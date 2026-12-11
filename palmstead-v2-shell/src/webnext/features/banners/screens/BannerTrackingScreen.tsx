"use client";

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { ArrowUpRight, ClipboardList, Download, Gauge, MapPin, MapPinned, Plus, Route, Search, Wrench } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router';
import Link from '@/app/(main)/dashboard/_components/portal-route-link';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { Banner } from '../../../types/domain';
import { BANNER_STATUS, BANNER_STATUS_ORDER, last6MonthKeys, monthShortLabel, REPORT_PERIODS, reportPeriodRange, type ReportPeriod } from '../lib/bannerLogic';
import { bannerSnapshot, filterBannerRegister, hasMapPin, reportBannerRows, statusFromURL, validBannerReportRange, type BannerFocus, type BannerOrder } from '../lib/bannerWorkspace';
import { useBanners, useLeadBannerCounts } from '../hooks/useBanners';
import { useDownloadBannerReportPdf } from '../hooks/useBannerReportPdf';
import { BannerAddModal } from '../components/BannerAddModal';
import styles from './BannerTrackingScreen.module.css';

const BannerMapPanel = dynamic(() => import('../components/BannerMapPanel').then(m => m.BannerMapPanel), {
  loading: () => <p role="status" className="py-8 text-sm text-muted-foreground">Loading the coverage map…</p>,
  ssr: false,
});

const views = [
  ['dashboard', 'Overview', Gauge], ['list', 'Register', ClipboardList],
  ['map', 'Map & routes', Route], ['reports', 'Reports', Download],
] as const;
type BannerTab = typeof views[number][0];
const fmt = new Intl.NumberFormat('en-GH');
const date = new Intl.DateTimeFormat('en-GH', { dateStyle:'medium', timeZone:'Africa/Accra' });
function displayDate(raw?: string | null) {
  if (!raw) return 'Date not recorded';
  const d = new Date(raw);
  return Number.isFinite(d.getTime()) ? date.format(d) : 'Date not recorded';
}
function recordHref(id: string) {return `/dashboard/banners/${encodeURIComponent(id)}`;}

export function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0,2).map(p => p[0]?.toUpperCase() ?? '').join('');
}

export function BannerTrackingScreen() {
  const navigate = useNavigate();
  const query = useBanners();
  const [search, setSearch] = useSearchParams();
  const raw = search.get('tab');
  const tab: BannerTab = raw === 'map' || raw === 'reports' || raw === 'list' ? raw : 'dashboard';
  const [showAdd, setShowAdd] = useState(false);
  const [textQuery, setTextQuery] = useState('');
  const [order, setOrder] = useState<BannerOrder>('recent');
  const rows = query.data;
  const snapshot = useMemo(() => rows ? bannerSnapshot(rows) : undefined, [rows]);
  const area = search.get('area') || '';
  const condition = statusFromURL(search.get('condition'));
  const rawFocus = search.get('focus');
  const focus: BannerFocus = rawFocus === 'attention' || rawFocus === 'unmapped' ? rawFocus : '';

  function selectView(next: BannerTab) {
    const params = new URLSearchParams(search);
    if (next === 'dashboard') params.delete('tab'); else params.set('tab', next);
    setSearch(params);
  }
  function setFilter(key: string, value: string) {
    const params = new URLSearchParams(search);
    if (value) params.set(key,value); else params.delete(key);
    setSearch(params,{replace:true});
  }
  function openList(preset: {focus?: BannerFocus; area?: string; condition?: string} = {}) {
    setTextQuery('');
    setOrder(preset.focus === 'attention' ? 'priority' : 'recent');
    setSearch(new URLSearchParams({ tab:'list', ...preset }));
  }
  function openRecord(id: string) {
    navigate(recordHref(id), { state: { bannerReturn: `/dashboard/banners${search.size ? '?' + search.toString() : ''}` }});
  }
  const unavailable = query.isError || query.isPaused;
  const showData = !unavailable && rows && snapshot;
  return <main className={`${styles.workspace} min-w-0 space-y-4 pb-14 lg:pb-4`}>
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-medium uppercase tracking-[.14em] text-muted-foreground">Field operations</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">Banner Tracker</h1>
        <p className="mt-1 text-sm text-muted-foreground">Coverage, maintenance and field routes</p>
      </div>
      <Button type="button" className="min-h-11" disabled={!showData} onClick={() => setShowAdd(true)}><Plus aria-hidden="true" /> Add banner or location</Button>
    </header>
    <nav aria-label="Banner Tracker views" className="grid grid-cols-2 gap-1 rounded-xl border bg-muted/40 p-1 sm:flex sm:w-fit">
      {views.map(([id,label,Icon]) => <button type="button" key={id} aria-current={tab === id ? 'page' : undefined}
        onClick={() => selectView(id)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium text-muted-foreground aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:shadow-sm focus-visible:outline-2 focus-visible:outline-ring">
        <Icon size={15} aria-hidden="true" />{label}
      </button>)}
    </nav>
    {unavailable ? <Card><CardContent className="flex flex-wrap items-center justify-between gap-3">
      <p role="status">Banner records couldn’t be loaded. No totals or exports are available from this view.</p>
      <Button type="button" variant="outline" disabled={query.isPaused || query.isFetching} onClick={() => void query.refetch()}>Retry</Button>
    </CardContent></Card> : !showData ? <p role="status" className="py-8 text-sm text-muted-foreground">Loading banner records…</p> : <>
      {tab === 'dashboard' && <Overview rows={rows} snapshot={snapshot} onList={openList} onMap={() => selectView('map')} onOpen={openRecord} />}
      {tab === 'list' && <Register rows={rows} areas={snapshot.areas} area={area} condition={condition} focus={focus}
        order={order} setOrder={setOrder} query={textQuery} setQuery={setTextQuery} setFilter={setFilter} reset={() => openList()} onOpen={openRecord} />}
      {tab === 'map' && <section aria-label="Map and route workspace">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-4 py-3">
          <p className="text-sm"><strong className="tabular-nums">{fmt.format(snapshot.mapped)} of {fmt.format(snapshot.total)}</strong> records have a saved map pin.</p>
          {snapshot.missing > 0 && <Button variant="outline" onClick={() => openList({focus:'unmapped'})}>Review missing pins <ArrowUpRight aria-hidden="true" /></Button>}
        </div>
        <BannerMapPanel banners={rows} />
      </section>}
      {tab === 'reports' && <Reports rows={rows} areas={snapshot.areas} onOpen={openRecord} />}
    </>}
    {showAdd && showData && <BannerAddModal areas={snapshot.areas} onDone={() => setShowAdd(false)} onClose={() => setShowAdd(false)} />}
  </main>;
}

function Overview({ rows,snapshot,onList,onMap,onOpen }: {
  rows: Banner[]; snapshot: ReturnType<typeof bannerSnapshot>;
  onList: (p?: {focus?: BannerFocus; area?: string; condition?: string}) => void;
  onMap: () => void; onOpen: (id:string) => void;
}) {
  const leadCounts = useLeadBannerCounts();
  const canReadCounts = leadCounts.isSuccess && !leadCounts.isPaused;
  const attributed = canReadCounts ? rows.reduce((sum,b) => sum + (leadCounts.data[b.id] ?? 0),0) : null;
  const metrics = [
    { label:'Banner records', value:snapshot.total, sub:'Placements and scouted sites', tone:'neutral', Icon:ClipboardList, take:() => onList() },
    { label:'Mapped', value:snapshot.mapped, sub:'With saved locations', tone:'mapped', Icon:MapPinned, take:onMap },
    { label:'Needs attention', value:snapshot.attention, sub:'Maintenance or replacement', tone:'attention', Icon:Wrench, take:() => onList({focus:'attention'}) },
    { label:'Missing map pin', value:snapshot.missing, sub:'No valid saved coordinates', tone:'unmapped', Icon:MapPin, take:() => onList({focus:'unmapped'}) },
  ];
  const months = last6MonthKeys().map(key => ({ key,label:monthShortLabel(key), count:rows.filter(b => b.createdAt?.slice(0,7) === key).length }));
  const peak = Math.max(1,...months.map(m => m.count));
  const mappedPercent = snapshot.total ? Math.round(snapshot.mapped / snapshot.total * 100) : null;
  return <section aria-label="Banner overview" className="grid min-w-0 gap-4">
    <section aria-labelledby="banner-coverage-title" className={styles.coverageHero}>
      <FieldArtwork />
      <div className={styles.heroCopy}>
        <p className={styles.heroEyebrow}><MapPinned size={14} aria-hidden="true" /> Coverage workspace</p>
        <h2 id="banner-coverage-title">Banner coverage &amp; routes</h2>
        <div className={styles.heroActions}>
          <button type="button" className={styles.heroPrimary} onClick={onMap}>Open coverage map <ArrowUpRight size={15} aria-hidden="true" /></button>
          <button type="button" className={styles.heroSecondary} onClick={() => onList()}>Open register <ArrowUpRight size={15} aria-hidden="true" /></button>
        </div>
      </div>
      <div className={styles.heroSummary}>
        <span>Saved map pins</span>
        <strong>{fmt.format(snapshot.mapped)} <small>of {fmt.format(snapshot.total)} records</small></strong>
        {mappedPercent !== null && <div className={styles.coverageTrack} aria-hidden="true"><i style={{ inlineSize:`${mappedPercent}%` }} /></div>}
        <small>{mappedPercent === null ? 'No banner records yet' : `${fmt.format(mappedPercent)}% mapped · ${fmt.format(snapshot.areas.length)} recorded areas`}</small>
      </div>
    </section>
    <div className={styles.metrics}>
      {metrics.map(({label,value,sub,tone,Icon,take}) => <Card key={label} className={styles.metricCard} data-tone={tone}>
        <CardContent className={styles.metricContent}>
          <div className={styles.metricTop}>
            <span className={styles.metricIcon}><Icon size={16} aria-hidden="true" /></span>
            <button type="button" onClick={take} className={styles.metricLink} aria-label={`${label}: ${fmt.format(value)}. Open details`}>
              <ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </div>
          <p className={styles.metricValue}>{fmt.format(value)}</p>
          <p className={styles.metricLabel}>{label}</p>
          <p className="text-xs text-muted-foreground">{sub}</p>
        </CardContent>
      </Card>)}
    </div>
    <div className="grid min-w-0 gap-4 xl:grid-cols-[1.35fr_1fr]">
      <Card className="min-w-0">
        <CardHeader><CardTitle className="flex items-center gap-2"><Wrench size={17} aria-hidden="true"/> Action queue</CardTitle>
          <CardDescription>Replacement first, then maintenance and missing pins.</CardDescription>
        </CardHeader>
        <CardContent>
          {snapshot.queue.length ? <ul className="divide-y">{snapshot.queue.slice(0,5).map(b =>
            <li key={b.id}><BannerRow banner={b} onOpen={() => onOpen(b.id)} attention compact /></li>)}</ul> :
            <p className="text-sm text-muted-foreground">{rows.length ? 'No maintenance, replacement, or mapping issues in the register.' : 'No banner records yet.'}</p>}
          {snapshot.attention > 0 && <Button variant="ghost" className="mt-2 min-h-11 px-1" onClick={() => onList({focus:'attention'})}>See all maintenance and replacement <ArrowUpRight aria-hidden="true" /></Button>}
        </CardContent>
      </Card>
      <Card className="min-w-0">
        <CardHeader><CardTitle>Coverage by area</CardTitle><CardDescription>{fmt.format(snapshot.areas.length)} recorded areas</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          {snapshot.coverage.slice(0,6).map(item => <button type="button" key={item.area} onClick={() => onList({area:item.area})} className={styles.coverageRow}>
            <span className={styles.coverageRowLabel}>{item.area}</span>
            <span className={styles.coverageRowCount}>{fmt.format(item.count)} records{item.attention > 0 ? ` · ${fmt.format(item.attention)} to review` : ''} <ArrowUpRight size={13} aria-hidden="true"/></span>
            <span className={styles.areaTrack} aria-hidden="true"><i style={{inlineSize:`${snapshot.total ? item.count / snapshot.total * 100 : 0}%`}}/></span>
          </button>)}
          {!snapshot.areas.length && <p className="text-sm text-muted-foreground">No areas recorded yet.</p>}
          <div className="flex flex-wrap gap-1.5 border-t pt-3" aria-label="Banner conditions">
            {BANNER_STATUS_ORDER.map(status => <button key={status} type="button" className={styles.conditionFilter} data-condition={status} onClick={() => onList({condition:status})}>
              <span className={styles.conditionDot} aria-hidden="true" />
              {BANNER_STATUS[status].label} <strong>{fmt.format(rows.filter(b => b.status === status).length)}</strong>
            </button>)}
          </div>
          <div className="grid grid-cols-2 gap-3 border-t pt-3 text-sm">
            <div><strong className="block text-lg tabular-nums">{snapshot.health == null ? '—' : `${snapshot.health}%`}</strong><span className="text-xs text-muted-foreground">Placed banners in good condition</span></div>
            <div><strong className="block text-lg tabular-nums">{attributed == null ? '—' : fmt.format(attributed)}</strong><span className="text-xs text-muted-foreground">Visible leads linked to banners</span></div>
          </div>
        </CardContent>
      </Card>
    </div>
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      <Card><CardHeader><CardTitle>Banner records added</CardTitle><CardDescription>Last six months</CardDescription></CardHeader>
        <CardContent><ol className="grid grid-cols-6 gap-1" aria-label="Banner records added by month">
          {months.map(m => <li key={m.key} className="min-w-0 text-center text-xs">
            <div className="flex h-24 flex-col items-center justify-end gap-1 border-b">
              <strong className="tabular-nums">{m.count}</strong>
              <span aria-hidden="true" className={styles.trendBar} style={{height:m.count ? `${m.count/peak*68}%` : '2px'}}/>
            </div><span className="mt-1 block text-muted-foreground">{m.label}</span>
          </li>)}
        </ol></CardContent></Card>
      <Card><CardHeader><CardTitle>Recently updated</CardTitle></CardHeader><CardContent>
        <ul className="divide-y">{snapshot.recent.slice(0,4).map(b => <li key={b.id}><BannerRow banner={b} onOpen={() => onOpen(b.id)} compact /></li>)}</ul>
        {rows.length === 0 && <p className="text-sm text-muted-foreground">No activity yet.</p>}
      </CardContent></Card>
    </div>
  </section>;
}

// Original abstract contour artwork. It is decorative, not a geographic
// representation or substitute for the actual saved locations in Map & routes.
function FieldArtwork() {
  return <svg className={styles.artwork} viewBox="0 0 490 270" fill="none" aria-hidden="true" focusable="false">
    <g stroke="currentColor" strokeWidth="1">
      <path d="M61 281C34 242 49 202 91 188C127 176 136 143 119 113C96 72 115 30 165 19C210 9 243 36 284 22C326 9 349-21 384-26"/>
      <path d="M79 282C56 248 75 217 111 203C156 185 158 144 142 114C123 76 137 47 174 36C216 25 247 50 292 35C334 20 356-4 386-13"/>
      <path d="M101 279C85 249 97 228 132 217C175 203 186 153 168 119C151 86 162 61 197 54C231 47 262 62 304 48C344 34 370 11 406 1"/>
      <path d="M123 277C110 255 126 241 151 230C199 209 209 162 193 127C177 93 190 82 213 74C251 62 279 79 320 62C353 48 376 31 422 18"/>
      <path d="M150 280C145 263 157 251 179 241C217 222 236 175 219 135C208 110 220 95 244 94C273 92 300 92 339 76C362 66 390 43 433 37"/>
      <path d="M178 279C176 263 189 258 205 248C240 228 259 186 242 143C234 121 243 112 273 112C310 112 333 107 356 91C384 72 414 60 458 56"/>
      <path d="M210 285C218 268 249 251 265 220C279 192 273 172 264 150C256 131 273 127 300 128C330 130 350 123 379 104C405 87 439 74 487 80"/>
      <path d="M237 286C248 274 272 250 285 223C301 192 295 180 284 153C279 143 295 142 318 145C355 149 376 138 406 120C434 101 467 97 502 103"/>
      <path d="M265 286C277 269 292 251 307 216C320 182 308 178 309 165C310 158 333 160 352 161C383 162 406 149 428 135C450 120 477 118 491 122"/>
      <path d="M294 285C298 269 319 244 329 215C337 192 328 187 334 181C346 169 381 188 412 169C443 152 462 141 493 144"/>
      <path d="M323 286C338 254 353 239 353 212C352 193 373 200 392 196C433 189 448 169 482 164"/>
      <path d="M353 287C365 263 379 241 373 223C368 209 394 218 407 213C434 203 457 189 491 184"/>
    </g>
    <g stroke="currentColor" strokeWidth="1.3" opacity=".65">
      <circle cx="366" cy="143" r="49" strokeDasharray="2 6"/><circle cx="366" cy="143" r="34"/>
      <path d="M366 103v80m-40-40h80"/><path d="m354 155 9-15 15-9-9 15-15 9Z" fill="currentColor"/>
    </g>
  </svg>;
}

function BannerThumbnail({ image }: { image?: string | null }) {
  const [broken, setBroken] = useState(false);
  return <span className={styles.thumb} aria-hidden="true">
    <MapPin size={18} />
    {image && !broken && (
      // eslint-disable-next-line @next/next/no-img-element -- existing stored photograph; defer off-screen requests.
      <img src={image} alt="" className={styles.thumbImage} loading="lazy" decoding="async" onError={() => setBroken(true)} />
    )}
  </span>;
}

function BannerRow({ banner:b,onOpen,attention=false,compact=false,linked }: { banner:Banner; onOpen:()=>void; attention?:boolean; compact?:boolean; linked?:number }) {
  const status = BANNER_STATUS[b.status];
  const issue = b.status === 'being_replaced' ? 'Replacement in progress' : b.status === 'needs_maintenance' ? 'Maintenance needed' : 'Location missing';
  const place = b.area?.trim() || 'Area not recorded';
  const pin = hasMapPin(b);
  return <button type="button" onClick={onOpen} className={styles.row} data-compact={compact || undefined} data-condition={b.status}>
    {compact ? <span className={styles.compactMark} aria-hidden="true">{attention ? <Wrench size={15} /> : <MapPin size={15} />}</span> : <BannerThumbnail key={b.image ?? ''} image={b.image} />}
    <span className={styles.rowIdentity}>
      <strong>{b.name}</strong>
      <small>{place} · {attention ? issue : displayDate(b.updatedAt || b.createdAt)}{linked != null && linked > 0 ? ` · ${fmt.format(linked)} linked lead${linked === 1 ? '' : 's'}` : ''}</small>
    </span>
    <span className={styles.rowMeta}>
      <span className={styles.badge}><span className={styles.conditionDot} aria-hidden="true" />{status?.label ?? 'Condition not recorded'}</span>
      {!compact && <small className={styles.pinLabel}><MapPin size={12} aria-hidden="true" />{pin ? 'Mapped' : 'No map pin'}</small>}
    </span>
    <span className={styles.rowArrow}><ArrowUpRight size={15} aria-hidden="true" /></span>
  </button>;
}

type FilterProps = { area:string; condition:ReturnType<typeof statusFromURL> };
function FilterFields({ areas,area,condition,onArea,onCondition }: FilterProps & {areas:string[];onArea:(v:string)=>void;onCondition:(v:string)=>void}) {
  return <>
    <label className={styles.field}>Area
      <select value={area} onChange={e => onArea(e.target.value)} className={styles.input}>
        <option value="">All areas</option>{area && !areas.includes(area) && <option value={area}>{area}</option>}
        {areas.map(a => <option key={a}>{a}</option>)}
      </select>
    </label>
    <label className={styles.field}>Condition
      <select value={condition} onChange={e => onCondition(e.target.value)} className={styles.input}>
        <option value="">All conditions</option>{BANNER_STATUS_ORDER.map(s => <option key={s} value={s}>{BANNER_STATUS[s].label}</option>)}
      </select>
    </label>
  </>;
}

function Register({rows,areas,area,condition,focus,order,setOrder,query,setQuery,setFilter,reset,onOpen}: FilterProps & {
  rows:Banner[]; areas:string[]; focus:BannerFocus; order:BannerOrder; setOrder:(v:BannerOrder)=>void;
  query:string; setQuery:(v:string)=>void; setFilter:(k:string,v:string)=>void; reset:()=>void; onOpen:(id:string)=>void;
}) {
  const filtered = useMemo(() => filterBannerRegister(rows,{area,condition,focus,query,order}),[rows,area,condition,focus,query,order]);
  const [shown,setShown] = useState(24);
  const counts = useLeadBannerCounts();
  const active = [area,condition,focus,query].some(Boolean);
  return <section aria-label="Banner register" className="space-y-3">
    <Card>
      <CardHeader className={styles.registerHeader}>
        <div><CardTitle className="flex items-center gap-2"><ClipboardList size={17} aria-hidden="true" /> Banner register</CardTitle>
          <CardDescription>Search and filter by area or condition.</CardDescription></div>
        <span className={styles.recordCount}>{fmt.format(filtered.length)} of {fmt.format(rows.length)} records</span>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className={styles.filters}>
          <label className={styles.field}>Find a banner <span className={styles.search}><Search size={16} aria-hidden="true"/><input type="search" value={query} onChange={e => {setQuery(e.target.value);setShown(24);}} placeholder="Name or area" /></span></label>
          <FilterFields areas={areas} area={area} condition={condition} onArea={v => {setFilter('area',v);setShown(24);}} onCondition={v => {setFilter('condition',v);setShown(24);}}/>
          <label className={styles.field}>Sort by <select className={styles.input} value={order} onChange={e => {setOrder(e.target.value as BannerOrder);setShown(24);}}>
            <option value="recent">Recently updated</option><option value="priority">Needs attention first</option><option value="name">Banner name</option>
          </select></label>
        </div>
        <div className="flex flex-wrap items-center gap-2" aria-label="Quick banner filters">
          {([['','All records'],['attention','Needs attention'],['unmapped','Missing map pin']] as const).map(([id,label]) => <Button type="button" key={id} variant={focus===id?'secondary':'outline'} size="sm" className="min-h-11" aria-pressed={focus===id} onClick={() => {setFilter('focus',id);setShown(24);}}>{label}</Button>)}
          {active && <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => {reset();setShown(24);}}>Clear filters</Button>}
        </div>
      </CardContent>
    </Card>
    <Card className={styles.registerCard}><CardContent>
      {filtered.length ? <ul className={styles.registerRows}>{filtered.slice(0,shown).map(b => <li key={b.id}><BannerRow banner={b} linked={counts.isSuccess && !counts.isPaused ? counts.data[b.id] : undefined} onOpen={() => onOpen(b.id)} /></li>)}</ul> :
        <p role="status" className="py-3 text-sm text-muted-foreground">{rows.length ? 'No banners match these filters.' : 'No banners recorded yet.'}</p>}
      {filtered.length > shown && <Button variant="outline" className="mt-3 min-h-11" onClick={() => setShown(n => n + 24)}>Show more ({fmt.format(filtered.length-shown)} remaining)</Button>}
    </CardContent></Card>
  </section>;
}

function Reports({rows,areas,onOpen}: {rows:Banner[]; areas:string[]; onOpen:(id:string)=>void}) {
  const [period,setPeriod] = useState<ReportPeriod>('all');
  const [from,setFrom] = useState('');
  const [to,setTo] = useState('');
  const [area,setArea] = useState('');
  const [condition,setCondition] = useState<ReturnType<typeof statusFromURL>>('');
  const [limit,setLimit] = useState(20);
  const pdf = useDownloadBannerReportPdf();
  const valid = period !== 'custom' || validBannerReportRange(from,to);
  const range = valid ? reportPeriodRange(period,from,to) : null;
  const filtered = valid ? reportBannerRows(filterBannerRegister(rows,{area,condition}),range) : [];
  return <section aria-label="Banner reports" className="grid min-w-0 gap-4">
    <Card>
      <CardHeader><CardTitle>Banner reports</CardTitle><CardDescription>Filter by the date the record was added. The PDF includes the selected records and their status histories.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <div className={styles.filters}>
          <label className={styles.field}>Date added <select className={styles.input} value={period} onChange={e => {setPeriod(e.target.value as ReportPeriod);setLimit(20);}}>
            {REPORT_PERIODS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          </select></label>
          <FilterFields areas={areas} area={area} condition={condition} onArea={v => {setArea(v);setLimit(20);}} onCondition={v => {setCondition(statusFromURL(v));setLimit(20);}}/>
        </div>
        {period==='custom' && <div className={styles.filters}>
          <label className={styles.field}>Start date <input type="date" className={styles.input} value={from} max={to || undefined} onChange={e => {setFrom(e.target.value);setLimit(20);}} /></label>
          <label className={styles.field}>End date <input type="date" className={styles.input} value={to} min={from || undefined} onChange={e => {setTo(e.target.value);setLimit(20);}} /></label>
        </div>}
        {!valid && <p role="status" className="text-sm text-muted-foreground">Choose a start and end date in order to preview and export.</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" disabled={!valid || !filtered.length || pdf.isPending}
            onClick={() => pdf.mutate(filtered)}><Download aria-hidden="true" />{pdf.isPending ? 'Preparing…' : 'Download filtered PDF'}</Button>
          <Button variant="outline" className="min-h-11" asChild><Link href="/dashboard/banners/reports">Detailed banner report <ArrowUpRight aria-hidden="true" /></Link></Button>
        </div>
        {pdf.isError && <p role="alert" className="text-sm text-destructive">The full report couldn’t be prepared. No partial PDF was downloaded. Try again.</p>}
      </CardContent>
    </Card>
    {valid && <Card><CardHeader><CardTitle>Report preview</CardTitle><CardDescription>{fmt.format(filtered.length)} of {fmt.format(rows.length)} records</CardDescription></CardHeader>
      <CardContent><ul className="divide-y">{filtered.slice(0,limit).map(b => <li key={b.id}><BannerRow banner={b} onOpen={() => onOpen(b.id)} compact /></li>)}</ul>
        {!filtered.length && <p className="text-sm text-muted-foreground">No records match this report.</p>}
        {filtered.length>limit && <Button variant="outline" className="mt-3 min-h-11" onClick={() => setLimit(n => n+20)}>Show more records</Button>}
      </CardContent></Card>}
  </section>;
}
