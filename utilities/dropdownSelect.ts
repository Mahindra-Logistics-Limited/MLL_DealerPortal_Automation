import { type Locator, type Page } from '@playwright/test';
import { waitForLoader } from './ui';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What identifies the wanted record, and what to type to find it. */
export interface DropdownTarget {
  /** Caption (label) of the control in the popup, e.g. "Select BA". */
  caption: string;
  /** Texts to type into the search box, tried in order (full text, name only, code only ...). Each is pasted, then typed one character at a time. */
  terms: string[];
  /** An option whose whole text equals one of these (ignoring case/spaces) is THE record. */
  exact: string[];
  /** Otherwise an option must contain ALL of these tokens, and exactly one option may do so. */
  mustContain: string[];
  /** An option that STARTS with one of these (e.g. "naveen1990 -") is also THE record; a longer name such as "DNNaveen1990002 -" is not. */
  startsWith?: string[];
  /** How each term is entered, in order. Default: paste, then type. 'type' = one character at a time. */
  modes?: ('paste' | 'type')[];
}

const MULTI = 'ng-multiselect-dropdown';
const OTHER_WIDGETS = 'ng-select, mat-select, select';

/**
 * The dropdown that belongs to a label. Inspected on the real Assign Driver & BA popup: every field is
 *   <div class="adba-field"><label class="adba-label">Select BA</label><ng-multiselect-dropdown>...</ng-multiselect-dropdown></div>
 * (the button shows the placeholder, e.g. "Search BA", until a record is chosen). Other markup is accepted as a fallback.
 */
export function controlFor(scope: Locator, caption: string): Locator {
  const label = scope.page().locator('label').filter({ hasText: new RegExp(escapeRe(caption).replace(/\s+/g, '\\s*'), 'i') });
  const block = scope.locator('.adba-field, .form-group, .filter-input, .field, div').filter({ has: label }).filter({ has: scope.page().locator(`${MULTI}, ${OTHER_WIDGETS}`) });
  return block.last().locator(`${MULTI}, ${OTHER_WIDGETS}`).first();
}

async function shownValue(control: Locator): Promise<string> {
  const tag = await control.evaluate((el) => el.tagName.toLowerCase()).catch(() => '');
  if (tag === 'select') return control.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.textContent ?? '');
  const own = control.locator('.dropdown-btn, .ng-value, .mat-select-value').first();
  return (((await own.innerText().catch(() => '')) ?? '') || ((await control.innerText().catch(() => '')) ?? '')).replace(/\s+/g, ' ').trim();
}

/** The value a labelled dropdown currently shows (its placeholder, e.g. "Search BA", when nothing is selected). */
export async function readDropdownValue(scope: Locator, caption: string): Promise<string> {
  return shownValue(controlFor(scope, caption));
}

const hasAll = (text: string, tokens: string[]) => tokens.every((t) => norm(text).includes(norm(t)));

/**
 * Selects the record described by `target`; never "the first option".
 * For each search term (pasted, then typed one character at a time) the options of THIS dropdown are read; an option equal
 * to a configured exact text wins, otherwise the single option containing every token. Several partial matches are an error,
 * not a guess. The selected value is read back before returning. Waits are locator based, not fixed sleeps.
 */
export async function selectFromDropdown(page: Page, scope: Locator, target: DropdownTarget): Promise<string> {
  const control = controlFor(scope, target.caption);
  if (!(await control.isVisible({ timeout: 20_000 }).catch(() => false))) {
    const seen = ((await scope.innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(0, 300);
    throw new Error(`Dropdown "${target.caption}" was not found in the popup. The popup shows: "${seen}"`);
  }
  const already = await shownValue(control);
  if (hasAll(already, target.mustContain)) return already;

  const tag = await control.evaluate((el) => el.tagName.toLowerCase());
  if (tag === 'select') {
    const labels = await control.locator('option').allInnerTexts();
    const hit = labels.filter((l) => target.exact.some((e) => norm(e) === norm(l)) || hasAll(l, target.mustContain));
    if (hit.length !== 1) throw new Error(`Dropdown "${target.caption}": ${hit.length} option(s) match ${JSON.stringify(target.mustContain)} (listed: ${labels.slice(0, 15).join(' | ')})`);
    await control.selectOption({ label: hit[0] });
    return hit[0];
  }

  // Everything is looked up INSIDE this dropdown, so the other (hidden) lists of the popup are never read.
  const root: Locator = tag === 'ng-multiselect-dropdown' ? control : scope;
  const failures: string[] = [];
  for (const mode of target.modes ?? (['paste', 'type'] as const)) {
    for (const term of target.terms) {
      await waitForLoader(page, 30_000);
      const list = root.locator('.dropdown-list, .ng-dropdown-panel, [role="listbox"]').first();
      if (!(await list.isVisible().catch(() => false))) await control.locator('.dropdown-btn, .ng-select-container, .mat-select-trigger').first().click();
      const search = root.locator('input[aria-label="multiselect-search"], .dropdown-list input[type="text"], .ng-dropdown-panel input, [role="listbox"] input').first();
      if (await search.isVisible().catch(() => false)) {
        await search.fill('');
        if (mode === 'paste') await search.fill(term);
        else await search.pressSequentially(term, { delay: 40 });
        await waitForLoader(page, 30_000);
      }
      const options = root.locator('li.multiselect-item-checkbox, li[role="option"], [role="option"], .ng-option, mat-option').filter({ hasText: /\S/ });
      await options.first().waitFor({ state: 'visible', timeout: 8_000 }).catch(() => undefined);
      const texts = (await options.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
      const exactIdx = texts.findIndex((t) => target.exact.some((e) => norm(e) === norm(t)) || (target.startsWith ?? []).some((p) => norm(t).startsWith(norm(p))));
      const partial = texts.map((t, i) => ({ t, i })).filter(({ t }) => hasAll(t, target.mustContain));
      let index = -1;
      if (exactIdx >= 0) index = exactIdx;
      else if (partial.length === 1) index = partial[0].i;
      else if (partial.length > 1) throw new Error(`Dropdown "${target.caption}": ${partial.length} options contain ${JSON.stringify(target.mustContain)} and none equals the configured text exactly (${partial.map((p) => p.t).slice(0, 6).join(' | ')}). Make the config value more specific.`);
      if (index < 0) {
        failures.push(`${mode} "${term}" -> ${texts.length} option(s): ${texts.slice(0, 5).join(' | ') || 'none'}`);
        continue;
      }
      await options.nth(index).click();
      await waitForLoader(page, 30_000);
      const shown = await shownValue(control);
      if (!hasAll(shown, target.mustContain)) {
        failures.push(`${mode} "${term}" selected "${texts[index]}" but the control shows "${shown}"`);
        continue;
      }
      // Close a list that stayed open by clicking the popup's title (Escape could close the whole popup).
      if (await root.locator('.dropdown-list').first().isVisible().catch(() => false)) {
        await scope.locator('.adba-title, .modal-title, h2, h3').first().click({ timeout: 2_000 }).catch(() => undefined);
      }
      return shown;
    }
  }
  const markup = ((await control.evaluate((el) => el.outerHTML).catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(0, 400);
  throw new Error(`Dropdown "${target.caption}": the record ${JSON.stringify(target.mustContain)} could not be selected. Tried: ${failures.join(' ; ')}. Control markup: ${markup}`);
}
