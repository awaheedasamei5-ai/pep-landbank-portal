import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";

// The app imports TS extensionless; exercising that same helper under native Node's test runner.
const req = createRequire(import.meta.url);
const paymentPath = req.resolve("../src/webnext/features/contracts/lib/contractPaymentBasis.ts");
const helperPath = req.resolve("../src/webnext/features/contracts/lib/contractPaymentPdfOptions.ts");
const js = ts.transpileModule(readFileSync(helperPath,"utf8"),{ compilerOptions:{ module: ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 } }).outputText;
const out = {};
new Function("exports","require",js)(out,(id)=>id==="./contractPaymentBasis"?req(paymentPath):createRequire(helperPath)(id));
const { resolveContractPayment } = req(paymentPath);

const manual = (paidAmount, purpose) => resolveContractPayment({agreedTotal:"50000.22",leadId:"x",basis:{kind:"manual",paidAmount,purpose,reason:"Private audit reason"}});
const approved = resolveContractPayment({
  agreedTotal:"50000.22",leadId:"x",basis:{kind:"ledger",snapshot:{
    leadId:"x", completeness:"verified", leadPaidTotal:"50000.22",checkedAt:"2026-12-17T10:00:00.000Z",
    rows:[{id:"approved-id",leadId:"x",status:"approved",amount:"50000.22"}],
  }},
});
const fields = (payment,isOutright=false,agreedTotal=50000.22) => out.contractPaymentPdfFields({payment},agreedTotal,isOutright);

test("full payment no longer creates a payment-on-signing or installments obligation",()=>{
  const pdf=fields(approved,false);
  assert.equal(pdf.amountPaidField,"50,000.22");
  assert.match(pdf.statusAndBalance,/Paid in full \(approved ledger\) \| Balance GHS 0.00/);
  assert.match(pdf.transactionPaymentClause,/approved Finance ledger records GHS 50,000.22 as full payment/);
  assert.doesNotMatch(pdf.transactionPaymentClause,/due upon execution/);
  assert.equal(pdf.showDefaultInstallmentFields,false);
  assert.equal(pdf.hasRemainingInstallments,false);
});

test("manual part payment claims neither Finance confirmation nor a recalculated schedule",()=>{
  const pdf=fields(manual("10000.25","deposit"),false);
  assert.equal(pdf.amountPaidField,"10,000.25");
  assert.match(pdf.statusAndBalance,/Deposit recorded \(manual declaration\) \| Balance GHS 39,999.97/);
  assert.match(pdf.transactionPaymentClause,/deposit.*Finance has not verified.*GHS 39,999.97/);
  assert.doesNotMatch(pdf.transactionPaymentClause,/Private audit reason|receipt/i);
  assert.equal(pdf.showDefaultInstallmentFields,false);
  assert.equal(pdf.hasRemainingInstallments,true);
  assert.match(fields(manual("10000.25","deposit"),true).transactionPaymentClause,/due upon execution/);
});

test("unpaid preserves the original transaction terms and changed price fails closed",()=>{
  const pdf=fields(manual("0"));
  assert.equal(pdf.transactionPaymentClause,undefined);
  assert.equal(pdf.showDefaultInstallmentFields,true);
  assert.throws(()=>fields(approved,false,50000.21),/figures changed/);
});

test("registration fields use the exact printed options and reject unsupported choices", ()=>{
  assert.deepEqual(out.contractRegistrationPdfFields({paymentMethod:"Momo",referral:"Sales Executive",salesExecutive:"  Fictional staff  "}), {
    paymentCheckbox:"3. Momo", referralCheckbox:"8. Sales Executive", salesExecutive:"Fictional staff",
  });
  assert.equal(out.contractRegistrationPdfFields({paymentMethod:"Bank Transfer",referral:"TikTok"}).referralCheckbox,"5. TikTok");
  assert.equal(out.contractRegistrationPdfFields().paymentCheckbox,"");
  assert.equal(out.contractRegistrationPdfFields({paymentMethod:"Cash"}).paymentCheckbox,"4. Cash");
  assert.deepEqual(out.CONTRACT_REGISTRATION_PAYMENT_METHODS, ["Cheque", "Bank deposit", "Momo", "Cash", "Bank Transfer"]);
  assert.deepEqual(out.GROUP_REGISTRATION_PAYMENT_CHECKBOXES, ["1. Cheque", "2. Bank deposit", "3. Momo", "5. Bank Transfer"]);
  assert.throws(()=>out.contractRegistrationPdfFields({paymentMethod:"Unknown"}),/registration details/);
  assert.throws(()=>out.contractRegistrationPdfFields({referral:"tik tok"}),/registration details/);
  assert.throws(()=>out.contractRegistrationPdfFields({salesExecutive:"Name\nUnexpected lines"}),/registration details/);
});
