import { z } from 'zod';
import type { EstateKey } from '../../../shared/lib/estates';
import { moneyInput, reconcileMixedQuote, type MixedQuote, type QuoteClientInput } from './mixedQuotation';

const minor=z.string().regex(/^(0|[1-9]\d{0,13})$/);
const snapshotSchema=z.object({
  version:z.literal(1),
  estate:z.enum(['royal-palm','nova-royal']),
  client:z.object({name:z.string().min(1).max(220),phone:z.string().max(40),email:z.string().max(160),address:z.string().max(220)}),
  lines:z.array(z.object({label:z.string().min(1).max(80),quantity:z.number().int().min(1).max(9999),price_minor:minor,discount_minor:minor})).min(1).max(40),
  finance_charge_minor:minor,
  deposit_minor:minor,
  installments_minor:z.array(z.string().regex(/^(0|[1-9]\d{0,21})$/)).max(36),
});
export type MixedQuoteSnapshot=z.infer<typeof snapshotSchema>;

export function makeMixedSnapshot(quote:MixedQuote, client:QuoteClientInput, estate:EstateKey):MixedQuoteSnapshot{
  return snapshotSchema.parse({
    version:1,estate,
    client:{name:client.name,phone:client.contact.trim(),email:client.email.trim(),address:client.address.trim()},
    lines:quote.lines.map(l=>({label:l.label,quantity:l.quantity,price_minor:String(l.unitPrice),discount_minor:String(l.discountPerPlot)})),
    finance_charge_minor:String(quote.financeCharge),
    deposit_minor:String(quote.deposit),
    installments_minor:quote.installments.map(m=>String(m.amount)),
  });
}

export function decodeMixedSnapshot(raw:unknown){
  const saved=snapshotSchema.parse(raw);
  const money=(value:string)=>moneyInput(BigInt(value));
  const quote=reconcileMixedQuote(saved.lines.map(line=>({label:line.label,quantity:String(line.quantity),unitPrice:money(line.price_minor),discountPerPlot:money(line.discount_minor)})),
    saved.installments_minor.length?{mode:'manual',months:saved.installments_minor.length,deposit:money(saved.deposit_minor),financeCharge:money(saved.finance_charge_minor),amounts:saved.installments_minor.map(money)}:{mode:'cash'});
  return {saved,quote,client:{name:saved.client.name,contact:saved.client.phone,email:saved.client.email,address:saved.client.address},estate:saved.estate};
}
