export type ContractLegalText = {
  contractPreamble: string;
  contractDefinitions: string;
  contractTerms: string;
};

export type ContractClauseOverrides = Record<string, string>;
type ContractClauseSection = keyof ContractLegalText;

export type ContractClauseOption = {
  id: string;
  section: ContractClauseSection;
  group: string;
  marker: string;
  text: string;
};

const SECTIONS: readonly ContractClauseSection[] = ['contractPreamble', 'contractDefinitions', 'contractTerms'];
const ROOT: Record<ContractClauseSection, string> = {
  contractPreamble: 'Opening and recitals', contractDefinitions: 'Definitions and interpretation', contractTerms: 'Terms and notices',
};
const NUMBERED_HEADING = /^(\d+)\.\s+([\s\S]+)$/;
const NUMBERED_ITEM = /^(\d+(?:\.\d+)+)\s+([\s\S]+)$/;
const LETTERED_ITEM = /^((?:[ivx]+|[a-z])\.)\s+([\s\S]+)$/i;
const TOKEN = /\{[A-Z0-9_]+\}/g;
const INVALID_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/u;
type ClauseFragment = { original: string; option?: ContractClauseOption };

function sectionFragments(section: ContractClauseSection, block: string): ClauseFragment[] {
  let nearest = '';
  let parent = '';
  let group = ROOT[section];
  const seen = new Map<string, number>();
  return block.split(/(\n\s*\n)/).map((original) => {
    const paragraph = original.trim();
    if (!paragraph) return { original };
    const heading = paragraph.match(NUMBERED_HEADING);
    if (heading && paragraph === paragraph.toUpperCase()) {
      nearest = heading[1];
      parent = nearest;
      group = paragraph;
      return { original };
    }
    const numeric = paragraph.match(NUMBERED_ITEM);
    if (numeric) {
      nearest = numeric[1];
      if (nearest.split('.').length === 2) {
        parent = nearest;
        group = paragraph;
      }
    }
    const letter = !numeric ? paragraph.match(LETTERED_ITEM) : null;
    const marker = numeric?.[1] ?? letter?.[1] ?? '';
    const path = numeric ? 'number:' + marker : letter ? 'letter:' + (parent || 'root') + ':' + marker.toLowerCase() : 'paragraph:' + (nearest || 'root');
    const ordinal = (seen.get(path) ?? 0) + 1;
    seen.set(path, ordinal);
    return {
      original,
      option: {
        id: section + ':' + path + (ordinal > 1 ? ':' + ordinal : ''),
        section, group, marker, text: numeric?.[2] ?? letter?.[2] ?? paragraph,
      },
    };
  });
}

export function listContractClauseOptions(template: ContractLegalText): ContractClauseOption[] {
  return SECTIONS.flatMap((section) => sectionFragments(section, template[section]).flatMap(({ option }) => option ? [option] : []));
}

function overrideText(option: ContractClauseOption, value: unknown): string {
  if (typeof value !== 'string' || INVALID_TEXT.test(value)) throw new Error('Use plain text for each contract clause.');
  const body = value.trim().replace(/\s+/gu, ' ');
  if (!body || body.length > Math.max(1000, option.text.length + 100)) {
    throw new Error('Each edited contract clause needs wording and must fit within the per-clause length limit.');
  }
  if (!option.marker && (NUMBERED_HEADING.test(body) || NUMBERED_ITEM.test(body) || LETTERED_ITEM.test(body))) {
    throw new Error('Keep clause numbering in the template. Edit the wording only.');
  }
  const expected = (option.text.match(TOKEN) ?? []).sort();
  const submitted = (body.match(TOKEN) ?? []).sort();
  if (expected.join('|') !== submitted.join('|') || /[{}]/.test(body.replace(TOKEN, ''))) {
    throw new Error('Keep the original field placeholders in the clause so contract details can fill in correctly.');
  }
  return body;
}

/** Throws for stale/unknown keys and never mutates or persists the shared template. */
export function applyContractClauseOverrides(template: ContractLegalText, overrides?: ContractClauseOverrides): ContractLegalText {
  if (overrides === undefined) return template;
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('Invalid contract clause edits.');
  const pending = new Map(Object.entries(overrides));
  if (!pending.size) return template;
  const legal = { ...template };
  for (const section of SECTIONS) {
    legal[section] = sectionFragments(section, template[section]).map(({ original, option }) => {
      if (!option || !pending.has(option.id)) return original;
      const value = pending.get(option.id);
      pending.delete(option.id);
      if (value === option.text) return original;
      const body = overrideText(option, value);
      return original.replace(original.trim(), () => option.marker ? option.marker + ' ' + body : body);
    }).join('');
  }
  if (pending.size) throw new Error('A saved clause is not in the selected template. Review edits against the current wording.');
  return legal;
}
