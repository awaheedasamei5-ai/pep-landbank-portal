import { isCashPlotSize, type CashPlotSize } from "../../../shared/lib/plotSizeCatalog.ts";
import { parseContractCediToPesewas, type ContractPaymentResult } from "./contractPaymentBasis.ts";

type Terms = {
  standalonePlotSize?: CashPlotSize;
  isWalkIn?: boolean;
  hasCustomTemplate?: boolean;
  hasLinkedRequest?: boolean;
  acres?: number;
  quantity: number;
  plan: string;
  agreedPrice?: number;
  payment?: Extract<ContractPaymentResult, { kind: "ready" }>;
};

export function assertStandaloneCatalogContract(terms: Terms) {
  if (!terms.standalonePlotSize) return;
  const price = parseContractCediToPesewas(terms.agreedPrice ?? "");
  if (!isCashPlotSize(terms.standalonePlotSize) || !terms.isWalkIn || terms.hasCustomTemplate ||
    terms.hasLinkedRequest || terms.plan !== "Full Payment" || !Number.isSafeInteger(terms.quantity) || terms.quantity < 1 ||
    terms.acres == null || !Number.isFinite(terms.acres) || terms.acres <= 0 || price == null || price <= 0 ||
    terms.payment?.source !== "manual-standalone" || terms.payment.totalPesewas !== price) {
    throw new Error("Choose a standalone outright contract and enter the surveyed acreage, agreed total and amount actually paid.");
  }
}
