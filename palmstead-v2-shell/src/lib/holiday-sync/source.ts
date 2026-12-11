import { createHash } from "node:crypto";

export const origin = "https://mint.gov.gh";
const annual = "/documents/statutory-holidays-commemorative-days-in-the-republic-of-ghana-for-the-year-";
const listing = "/media/press-releases";
const weekday = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const datePattern = "(\\d{1,2})(?:\\s*(?:st|nd|rd|th))?\\s+(" + months.join("|") + ")";
const weekdayPattern = "(" + weekday.join("|") + ")";
const dateRegex = new RegExp("^" + datePattern + "$", "i");
const declared = new RegExp("^Declaration of " + weekdayPattern + "\\s*,?\\s+" + datePattern + "\\s*,?\\s+(\\d{4})\\s+as a (?:Statutory )?Public Holiday$", "i");
const holidays = new Map([
  ["new_years_day", "New Year's Day"], ["constitution_day", "Constitution Day"], ["independence_day", "Independence Day"],
  ["good_friday", "Good Friday"], ["easter_monday", "Easter Monday"], ["labour_day", "Labour Day"], ["republic_day", "Republic Day"],
  ["founders_day", "Founder's Day"], ["farmers_day", "Farmers' Day"], ["christmas_day", "Christmas Day"], ["boxing_day", "Boxing Day"],
  ["eid_ul_fitr", "Eid-ul-Fitr"], ["eid_ul_adha", "Eid-ul-Adha"], ["shaqq_day", "Shaqq Day"],
]);

export type HolidayEvidence = { holiday_key: string; label: string; observed_date: string; source_url: string; source_sha256: string };
type Reader = (url: URL, signal: AbortSignal) => Promise<Uint8Array | null>;
type TextSpan = { str: string; transform: number[]; width: number };
const decoder = new TextDecoder("utf-8", { fatal: true });
const normalized = (s: string) => s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const sha = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");
const isNotice = (url: URL) => url.origin === origin && !url.username && !url.password && !url.hash && !url.search && /^\/media\/press-releases\/[a-z0-9-]+$/.test(url.pathname);
const visible = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&(?:nbsp|amp|quot|rsquo|lsquo|#39);/g, (m) => ({"&nbsp;":" ","&amp;":"&","&quot;":'"',"&rsquo;":"’","&lsquo;":"‘","&#39;":"'"}[m] ?? " ")).replace(/\s+/g, " ").trim();
function day(year: number, parts: RegExpMatchArray | string[]): Date {
  const month = months.findIndex((name) => name.toLowerCase() === parts[2].toLowerCase());
  const d = new Date(Date.UTC(year, month, Number(parts[1])));
  if (month < 0 || d.getUTCMonth() !== month || d.getUTCDate() !== Number(parts[1])) throw new Error("Invalid observed date");
  return d;
}
function row(key: string, date: Date, url: URL, digest: string): HolidayEvidence {
  return { holiday_key: key, label: holidays.get(key)!, observed_date: date.toISOString().slice(0, 10), source_url: url.href, source_sha256: digest };
}
export async function readGovSource(url: URL, signal: AbortSignal): Promise<Uint8Array | null> {
  if (url.origin !== origin || url.username || url.password || url.hash ||
    !(new RegExp("^" + annual + "\\d{4}(/download)?$").test(url.pathname) && !url.search ||
      isNotice(url) || url.pathname === listing && (!url.search || /^\?page=[2-4]$/.test(url.search)))) throw new Error("Unapproved holiday source");
  const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(9_000)]) });
  if (response.status === 404) return null;
  if (!response.ok || !response.body || Number(response.headers.get("content-length") ?? 0) > 5_000_000) throw new Error("Holiday source unavailable");
  const reader = response.body.getReader();
  let size = 0;
  const parts = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 5_000_000) throw new Error("Holiday source too large");
      parts.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(parts, size);
}
function page<Data>(bytes: Uint8Array, name: string): Data {
  const html = decoder.decode(bytes);
  const matches = [...html.matchAll(/<script\s+data-page="app"\s+type="application\/json">([\s\S]*?)<\/script>/g)];
  if (matches.length !== 1) throw new Error("Unexpected holiday source format");
  const value = JSON.parse(matches[0][1]);
  if (value.component !== name) throw new Error("Unexpected holiday source type");
  return value.props as Data;
}

export async function parseAnnualPdf(bytes: Uint8Array, year: number, url: URL, digest: string) {
  if (bytes.length > 5_000_000 || Buffer.from(bytes.subarray(0, 5)).toString() !== "%PDF-" || sha(bytes) !== digest) throw new Error("Holiday document checksum mismatch");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: Uint8Array.from(bytes), useSystemFonts: false, disableFontFace: true, isEvalSupported: false, verbosity: 0 });
  try {
    const doc = await task.promise;
    if (doc.numPages !== 1) throw new Error("Annual calendar layout requires review");
    const content = await (await doc.getPage(1)).getTextContent();
    const spans = content.items.filter((s): s is TextSpan & typeof s => "str" in s && Boolean(s.str.trim()))
      .map((s) => ({ value: s.str.trim(), x: s.transform[4], y: s.transform[5], width: s.width }));
    const headers = ["HOLIDAY", "DATE", "DAY", "DAY OF"].map((label) => spans.find((s) => s.value === label));
    const commem = spans.find((s) => /commemorative days/i.test(s.value) && s.value.length < 22);
    if (!headers.every(Boolean) || !commem || !spans.map((s) => s.value).join("").replace(/\s+/g, "").includes("FORTHEYEAR"+year)) throw new Error("Missing annual calendar headings");
    const [h, date, nominal, observed] = headers as NonNullable<typeof headers[number]>[];
    if (![date.x, nominal.x, observed.x].every((x,i) => x > [h.x,date.x,nominal.x][i])) throw new Error("Invalid annual calendar columns");
    const contentRows = spans.filter((s) => s.y < h.y - 10 && s.y > commem.y);
    const anchors = contentRows.filter((s) => Math.abs(s.x - nominal.x) < 6 && (weekday.includes(s.value) || s.value === "***")).sort((a,b) => b.y-a.y);
    if (anchors.length < 8 || anchors.length > 35) throw new Error("Incomplete annual calendar rows");
    const collect = (slices: typeof spans) => {
      const sorted = slices.sort((a,b) => Math.abs(a.y-b.y) < 6 ? a.x-b.x : b.y-a.y);
      return sorted.map((span,i) => {
        const previous = sorted[i-1];
        const space = previous && (Math.abs(span.y-previous.y) >= 6 || span.x-previous.x-previous.width > 1.6);
        return (space ? " " : "")+span.value;
      }).join("").replace(/\s+/g," ").trim();
    };
    const out: HolidayEvidence[] = [];
    const used = new Set<string>();
    for (const [i, anchor] of anchors.entries()) {
      const next = anchors[i+1];
      const name = collect(contentRows.filter((s) => s.x < date.x-4 && Math.abs(s.y - anchor.y)<2));
      const key = normalized(name);
      const nominalText = collect(contentRows.filter((s) => s.x >= date.x-4 && s.x < nominal.x-4 && Math.abs(s.y-anchor.y)<6));
      if (!holidays.has(key) || !nominalText || nominalText === "***") continue;
      if (used.has(key)) throw new Error("Duplicate annual holiday name");
      used.add(key);
      const m = nominalText.match(dateRegex);
      if (!m) throw new Error("Invalid annual calendar date");
      const nominalDate = day(year,m);
      if (weekday[nominalDate.getUTCDay()] !== anchor.value) throw new Error("Annual date and weekday disagree");
      const candidates = contentRows.filter((s) => s.x >= observed.x-4 &&
        s.y < anchor.y+6 && (next ? s.y > next.y+6 : s.y > anchor.y-23));
      const observedText = collect(candidates);
      const match = observedText.match(new RegExp("^"+weekdayPattern+"(?:\\s*,\\s*(.+))?$","i"));
      if (!match) throw new Error("Invalid observed text for " + key);
      let finalDate = nominalDate;
      if (match[2]) {
        const observedParts = match[2].match(dateRegex);
        if (!observedParts) throw new Error("No explicit observed date for " + key);
        finalDate = day(year, observedParts);
      } else if (match[1] !== anchor.value) continue;
      if (weekday[finalDate.getUTCDay()] !== match[1]) throw new Error("Observed date and weekday disagree");
      out.push(row(key,finalDate,url,digest));
    }
    if (out.length < 8) throw new Error("Annual coverage could not be verified");
    return out;
  } finally { await task.destroy(); }
}

async function annualEvidence(year: number, read: Reader, signal: AbortSignal) {
  const url = new URL(annual + year, origin);
  const bytes = await read(url,signal);
  if (!bytes) return [];
  const meta = page<{ supersededBy?: unknown; document: { isRepealed?: boolean; isPdf: boolean; checksum: string; downloadUrl: string } }>(bytes,"Documents/Show");
  const d = meta.document;
  const download = new URL(d.downloadUrl);
  if (meta.supersededBy || d.isRepealed || !d.isPdf || !/^[a-f0-9]{64}$/.test(d.checksum) || download.href !== url.href+"/download") throw new Error("Annual calendar metadata changed");
  const pdf = await read(download,signal);
  if (!pdf) throw new Error("Published PDF not available");
  return parseAnnualPdf(pdf,year,url,d.checksum);
}
export function parseNotice(bytes: Uint8Array, url: URL, now: Date): HolidayEvidence | null {
  if (!isNotice(url)) throw new Error("Unexpected notice URL");
  const item = page<{ item: { title: string; body: string; kicker: string; publishedAt: string } }>(bytes,"Media/Show").item;
  const published = Date.parse(item.publishedAt);
  const m = visible(item.title).match(declared);
  if (!m || item.kicker !== "Press Release" || !Number.isFinite(published) || published > now.getTime()) return null;
  const date = day(Number(m[4]),["",m[2],m[3]]);
  if (weekday[date.getUTCDay()] !== m[1]) return null;
  const body = visible(item.body);
  if (!/minister for the interior/i.test(body) || !/throughout the country/i.test(body)) return null;
  const checkBody = new RegExp(m[1]+"\\s*,?\\s+"+date.getUTCDate()+"(?:st|nd|rd|th)?\\s+"+months[date.getUTCMonth()]+"\\s*,?\\s+"+date.getUTCFullYear()+"[^.;]{0,180}\\b(?:public holiday|observed)\\b","i");
  if (!checkBody.test(body)) return null;
  const words = "_" + normalized(body) + "_";
  const names = [...holidays.keys()].filter((key) => words.includes("_"+key+"_"));
  if (names.length !== 1) return null;
  return row(names[0],date,url,sha(JSON.stringify([item.title,item.body,item.publishedAt])));
}

async function notices(read: Reader, now: Date, signal: AbortSignal) {
  const urls = new Set<string>();
  for (let idx=1;idx<=4;idx++) {
    const url = new URL(listing+(idx>1?"?page="+idx:""),origin);
    const bytes = await read(url,signal);
    if (!bytes) throw new Error("Missing holiday notice listing");
    const { items } = page<{ items: { current_page: number; next_page_url: string | null; data: { title: string; url: string }[] } }>(bytes,"Media/Listing");
    if (items.current_page!==idx || !Array.isArray(items.data)) throw new Error("Incomplete holiday notices");
    for (const item of items.data) {
      if (!/holiday|eid|shaqq/i.test(item.title)) continue;
      const candidate = new URL(item.url);
      if (!isNotice(candidate)) throw new Error("Unexpected linked notice");
      urls.add(candidate.href);
    }
    if (!items.next_page_url) break;
  }
  if (urls.size>20) throw new Error("Holiday notice volume requires review");
  const rows: HolidayEvidence[] = [];
  let unparsed = 0;
  for (const href of urls) {
    const url = new URL(href);
    const bytes = await read(url,signal);
    if (!bytes) throw new Error("Holiday notice disappeared during check");
    const row = parseNotice(bytes,url,now);
    if (row) rows.push(row);
    else unparsed++;
  }
  return { rows, unparsed };
}

export async function stageBatches(now: Date, read: Reader = readGovSource, signal = AbortSignal.timeout(70_000)) {
  const year = now.getUTCFullYear(); // Ghana uses UTC year boundaries.
  const checked = now.toISOString();
  const [annualCurrent, annualNext, noticeResult] = await Promise.allSettled([
    annualEvidence(year,read,signal),annualEvidence(year+1,read,signal),notices(read,now,signal),
  ]);
  return [annualCurrent,annualNext].map((result,idx) => {
    const target = year+idx;
    const rows = result.status === "fulfilled" && noticeResult.status === "fulfilled"
      ? [...result.value,...noticeResult.value.rows.filter((r) => r.observed_date.startsWith(target+"-"))]
      : [];
    // Keep conflicting evidence, not an assumed winner. SQL stages the entire batch for review.
    const evidence = [...new Map(rows.map((r) => [JSON.stringify(r),r])).values()].sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return {
      rpc: {p_year:target,p_checked_at:checked,p_candidates:evidence.length?evidence:null,
        p_digest:evidence.length?sha(JSON.stringify(evidence)):null,p_apply:false},
      unparsed_notices:noticeResult.status==="fulfilled"?noticeResult.value.unparsed:null,
    };
  });
}
