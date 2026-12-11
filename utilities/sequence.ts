import type { StepName } from '../pages/types/dealer.types';

/** A step may only be placed after the steps it needs. This is what makes a custom order safe. */
export const STEP_REQUIRES: Record<StepName, StepName[]> = {
  customerLogin: [],
  createIndent: ['customerLogin'],
  validatePreview: ['createIndent'],
  submitIndent: ['validatePreview'],
  validateNotification: ['submitIndent'],
  searchIndent: ['submitIndent'],
  validateIndentTable: ['searchIndent'],
  openViewLrDetails: ['searchIndent'],
  validateLrDetails: ['openViewLrDetails'],
  verifyAsOperationsManager: ['submitIndent'],
};

/** The standard flow performed by every role in every company (Inbound, Outbound, MLL). */
export const STANDARD_INDENT_SEQUENCE: StepName[] = [
  'customerLogin',
  'createIndent',
  'validatePreview',
  'submitIndent',
  'validateNotification',
  'searchIndent',
  'validateIndentTable',
  'openViewLrDetails',
  'validateLrDetails',
];

export const STEP_TITLES: Record<StepName, string> = {
  customerLogin: 'Login',
  createIndent: 'Create Indent',
  validatePreview: 'Validate Indent Preview',
  submitIndent: 'Submit the Indent',
  validateNotification: 'Validate success notification',
  searchIndent: 'Search for the created Indent',
  validateIndentTable: 'Validate Indent table',
  openViewLrDetails: 'Open View LR Details',
  validateLrDetails: 'Validate LR details',
  verifyAsOperationsManager: 'Operations Manager verifies the same Indent',
};

export function validateSequence(sequence: StepName[]): string[] {
  const problems: string[] = [];
  const seen = new Set<StepName>();
  sequence.forEach((step, i) => {
    if (!(step in STEP_REQUIRES)) {
      problems.push(`Unknown step "${step}"`);
      return;
    }
    if (seen.has(step)) problems.push(`Step "${step}" is listed twice`);
    for (const need of STEP_REQUIRES[step]) {
      if (!sequence.slice(0, i).includes(need)) problems.push(`Step "${step}" needs "${need}" to run before it`);
    }
    seen.add(step);
  });
  return problems;
}

/** Runs the configured steps strictly in order. `wrap` lets the caller add reporting (e.g. test.step). */
export async function runSequence(
  sequence: StepName[],
  handlers: Record<StepName, () => Promise<void>>,
  wrap: <T>(title: string, body: () => Promise<T>) => Promise<T> = (_t, body) => body(),
): Promise<void> {
  const problems = validateSequence(sequence);
  if (problems.length) throw new Error(`Invalid execution sequence:\n - ${problems.join('\n - ')}`);
  let n = 0;
  for (const step of sequence) {
    n++;
    await wrap(`Step ${n}: ${STEP_TITLES[step]}`, handlers[step]);
  }
}
