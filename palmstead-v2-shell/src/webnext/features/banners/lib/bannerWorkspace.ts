import type { Banner, BannerStatus } from '../../../types/domain';
import { BANNER_STATUS, validBannerCoordinates } from './bannerLogic';

export type BannerFocus = 'attention' | 'unmapped' | '';
export type BannerOrder = 'recent' | 'name' | 'priority';

const needsAttention = (b: Banner) => b.status === 'needs_maintenance' || b.status === 'being_replaced';
export const hasMapPin = (b: Banner) => validBannerCoordinates(b.lat, b.lng);
const label = (s: string | null | undefined) => s?.trim() || '';
const nameOrder = (a: Banner, b: Banner) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
const recentOrder = (a: Banner, b: Banner) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '') || nameOrder(a,b);
const rank = (b: Banner) => b.status === 'being_replaced' ? 0 : b.status === 'needs_maintenance' ? 1 : !hasMapPin(b) ? 2 : 3;

export function bannerSnapshot(rows: readonly Banner[]) {
  const tracked = rows.filter(b => b.status === 'placed' || needsAttention(b));
  const healthy = tracked.filter(b => b.status === 'placed').length;
  const attention = rows.filter(needsAttention);
  const missing = rows.filter(b => !hasMapPin(b));
  const areas = [...new Set(rows.map(b => label(b.area)).filter(Boolean))].sort((a,b) => a.localeCompare(b));
  const coverage = areas.map(area => {
    const matching = rows.filter(b => label(b.area) === area);
    return { area, count: matching.length, attention: matching.filter(needsAttention).length };
  }).sort((a,b) => b.count-a.count || a.area.localeCompare(b.area));
  return { total: rows.length, mapped: rows.length - missing.length, missing: missing.length, attention: attention.length,
    tracked: tracked.length, healthy, health: tracked.length ? Math.round(100*healthy/tracked.length) : null,
    areas, coverage, queue: [...rows].filter(b => needsAttention(b) || !hasMapPin(b)).sort((a,b) => rank(a)-rank(b) || recentOrder(a,b)),
    recent: [...rows].sort(recentOrder) };
}

export function filterBannerRegister(rows: readonly Banner[], opts: { area?: string; condition?: BannerStatus | ''; focus?: BannerFocus; query?: string; order?: BannerOrder }) {
  const q = label(opts.query).toLowerCase();
  return rows.filter(b => (!opts.area || label(b.area) === opts.area)
    && (!opts.condition || opts.condition === b.status)
    && (opts.focus === 'attention' ? needsAttention(b) : opts.focus === 'unmapped' ? !hasMapPin(b) : true)
    && (!q || `${b.name} ${b.area ?? ''}`.toLowerCase().includes(q)))
    .sort(opts.order === 'name' ? nameOrder : opts.order === 'priority' ? (a,b) => rank(a)-rank(b) || recentOrder(a,b) : recentOrder);
}

export function statusFromURL(value: string | null): BannerStatus | '' {
  return value && Object.prototype.hasOwnProperty.call(BANNER_STATUS, value) ? value as BannerStatus : '';
}

function isRealDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}

export function validBannerReportRange(from: string, to: string) {
  return isRealDate(from) && isRealDate(to) && from <= to;
}

export function reportBannerRows(rows: readonly Banner[], range: {from:string;to:string} | null) {
  return rows.filter(b => {
    if (!range) return true;
    const date = (b.createdAt ?? '').slice(0,10);
    return isRealDate(date) && date >= range.from && date <= range.to;
  }).sort((a,b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || nameOrder(a,b));
}
