# Client payment proof and integrity

1. Make every new payment pending, tied to one existing lead on the server. Copy the lead owner and name from the lead; never trust a supplied owner key.
2. Store each client bank or mobile-money proof in a private, size-limited bucket. Keep the original file, its payment link and an immutable attachment history. Never overwrite a prior proof.
3. Compare readable amount, client name and reference on the device. Treat OCR as a warning signal; a bank receipt image does not prove settlement. Management must confirm the bank/mobile-money transaction and record a review before approval.
4. Block approval and company receipt creation for new payments without attached proof and review. Preserve historical approved payments; identify them clearly as legacy evidence gaps.
5. Remove direct payment updates and deletes from browser roles. Keep dated edits of pending entries and audited void/replacement of approved errors. Reject any client/owner reassignment.
6. Align Finance, pipeline and client history with the same payment API. Show both the original proof and issued receipt only to staff authorized for that lead.
7. Test cross-lead access, forged owner/path, missing proof, mismatched evidence, duplicate approval, edit/review reset, void and legacy reads against V2 without altering real client records. Then test Management and Staff preview, deploy and verify production.

