import { notFound } from "next/navigation";
import { ContractReviewFixture } from "./review-fixture";

export default function Page() {
  if (process.env.NODE_ENV === "production" && process.env.VERCEL_ENV !== "preview") notFound();
  return <ContractReviewFixture />;
}
