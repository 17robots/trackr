import { tagColorForValue, type TagColor } from "./api";

export type OptionDraft = {
  id: string;
  origLabel?: string;
  label: string;
  color: TagColor;
};

let optDraftSeq = 0;
export function nextOptDraftId(): string {
  optDraftSeq += 1;
  return `opt_${optDraftSeq}`;
}

export function makeOptionDrafts(
  choices: string[],
  customColors?: Record<string, TagColor>,
): OptionDraft[] {
  const seen = new Set<string>();
  const out: OptionDraft[] = [];
  for (const raw of choices) {
    const label = raw.trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push({
      id: nextOptDraftId(),
      origLabel: label,
      label,
      color: tagColorForValue(label, customColors),
    });
  }
  return out;
}

export function optionDraftsToResult(drafts: OptionDraft[]): {
  choices: string[];
  choiceColors: Record<string, TagColor>;
  choiceRenames: Record<string, string>;
} {
  const choices: string[] = [];
  const choiceColors: Record<string, TagColor> = {};
  const choiceRenames: Record<string, string> = {};
  const seen = new Set<string>();
  for (const d of drafts) {
    const clean = d.label.trim().replace(/,/g, "");
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    choices.push(clean);
    choiceColors[clean] = d.color;
    if (d.origLabel && d.origLabel !== clean) {
      choiceRenames[d.origLabel] = clean;
    }
  }
  return { choices, choiceColors, choiceRenames };
}
