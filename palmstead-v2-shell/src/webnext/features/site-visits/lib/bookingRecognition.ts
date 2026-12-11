import { recognizeClients, type RecognitionLead } from '../../pipeline/components/recognition/recognition';

/** Early results are hints, never authorization to save a visit. */
export function bookingSuggestions(input: {
  typedName: string;
  owner: string;
  checked: boolean;
  failed: boolean;
  locked: boolean;
  checkedRows: readonly RecognitionLead[];
  earlyRows?: readonly RecognitionLead[];
}) {
  if (input.failed || input.locked) return [];
  return recognizeClients(input.checked ? input.checkedRows : input.earlyRows ?? [], input.typedName, input.owner);
}
