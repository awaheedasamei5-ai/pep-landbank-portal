import { visitEstateName } from '../../../shared/lib/estates.ts';

type VisitText = { name: string; site: string; visitTime: string | null; transport: string | null; pickup: string | null };

// A saved pickup field is not proof of a confirmed boarding point, a
// check-in time, or capacity. A change of date doesn't confirm it either.
export function bookingTransportMessage(visit: VisitText, formattedDate: string, kind: 'request' | 'reschedule') {
  const name = visit.name.trim() || 'there';
  const estate = visitEstateName(visit.site);
  const destination = estate ? ` to ${estate}` : '';
  const rawTime = (visit.visitTime ?? '').trim().replace(/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+/i, '');
  const twelveHour = /^(1[0-2]|0?[1-9]):([0-5][0-9])\s*([ap]m)$/i.exec(rawTime);
  const slotTime = twelveHour
    ? `${String(Number(twelveHour[1]) % 12 + (twelveHour[3].toLowerCase() === 'pm' ? 12 : 0)).padStart(2, '0')}:${twelveHour[2]}`
    : /^((?:[01][0-9]|2[0-3]):[0-5][0-9])(?::[0-5][0-9])?$/.exec(rawTime)?.[1];
  const time = slotTime ? ` at ${slotTime} Ghana time` : '';
  const transport = visit.transport?.trim().toLowerCase();
  const companyPickup = transport === 'company vehicle' || (!transport && !!visit.pickup?.trim());
  const pickup = companyPickup
    ? ' Pickup check-in time and location will be confirmed separately.'
    : '';
  const opener = kind === 'request'
    ? `Hi ${name}, we received your site visit request${destination}.`
    : `Hi ${name}, your site visit${destination} has been rescheduled.`;
  const closing = kind === 'request'
    ? " We'll confirm your booking shortly."
    : ' Please contact us if the new date does not work for you.';
  return `${opener} Visit slot: ${formattedDate}${time}.${pickup}${closing} - PEP Landbank`;
}
