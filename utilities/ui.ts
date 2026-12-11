import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Selectors for "something is loading" indicators. `div.overlay` was seen on the real portal blocking clicks after login;
 * the other entries are common patterns that are not confirmed. Add the portal's real spinner selectors as they are found.
 */
export const LOADING_SELECTORS = ['[role="progressbar"]', '[aria-busy="true"]', '.loading', '.spinner', '.loader', '.loading-overlay', 'div.overlay'];

/**
 * Waits until the page is ready: the browser finished loading the document, background requests have settled
 * (best effort, the portal may poll forever) and none of the loading indicators is visible.
 * Returns quickly when the page is already idle.
 */
export async function waitForLoadingToFinish(page: Page, timeoutMs = 30_000): Promise<void> {
  await page.waitForLoadState('load', { timeout: timeoutMs });
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined); // polling pages never go idle; not an error
  for (const selector of LOADING_SELECTORS) {
    await page.locator(selector).first().waitFor({ state: 'hidden', timeout: timeoutMs });
  }
}

/** How many times an element lookup/interaction is attempted before the step fails (env ELEMENT_RETRIES, default 3). */
/**
 * The portal shows a full-page loader (div.overlay) after many actions (typing in a dropdown, Save, Submit, Apply).
 * While it plays, lists are not usable. Waits until it is gone; never throws (a loader that never appears is fine).
 */
export async function waitForLoader(page: Page, timeoutMs = 30_000): Promise<void> {
  await page.locator('div.overlay').first().waitFor({ state: 'hidden', timeout: timeoutMs }).catch(() => undefined);
}

export const ELEMENT_ATTEMPTS = Math.max(1, Number(process.env.ELEMENT_RETRIES ?? 3));

/**
 * Lists elements on the page that look like the one being searched for (text, id, name, placeholder, aria-label or
 * title contains the hint) with the attributes a tester needs to fix a locator: tag, id, name, class, type,
 * placeholder, aria-label, role and an XPath. Element VALUES are never read, so typed secrets cannot leak.
 */
export async function describeCandidates(page: Page, hint: string): Promise<string> {
  try {
    const rows = await page.evaluate((needle) => {
      const n = needle.toLowerCase();
      const xpath = (el: Element): string => {
        if ((el as HTMLElement).id) return `//*[@id="${(el as HTMLElement).id}"]`;
        const parts: string[] = [];
        for (let e: Element | null = el; e && e.nodeType === 1; e = e.parentElement) {
          const same = e.parentElement ? Array.from(e.parentElement.children).filter((c) => c.tagName === e!.tagName) : [e];
          parts.unshift(`${e.tagName.toLowerCase()}${same.length > 1 ? `[${same.indexOf(e) + 1}]` : ''}`);
        }
        return '/' + parts.join('/');
      };
      const hits: string[] = [];
      for (const el of Array.from(document.querySelectorAll('body *'))) {
        const own = Array.from(el.childNodes).filter((c) => c.nodeType === 3).map((c) => c.textContent ?? '').join(' ').trim();
        const attrs = ['id', 'name', 'placeholder', 'aria-label', 'title'].map((a) => el.getAttribute(a) ?? '');
        if (![own, ...attrs].some((t) => t && t.length < 120 && t.toLowerCase().includes(n))) continue;
        const a = (k: string) => el.getAttribute(k);
        hits.push(
          `<${el.tagName.toLowerCase()}> id=${a('id') ?? '-'} name=${a('name') ?? '-'} class="${(a('class') ?? '-').slice(0, 60)}" type=${a('type') ?? '-'} ` +
            `placeholder=${a('placeholder') ?? '-'} aria-label=${a('aria-label') ?? '-'} role=${a('role') ?? '-'} text="${own.slice(0, 40)}" xpath=${xpath(el)}`,
        );
        if (hits.length >= 8) break;
      }
      return hits;
    }, hint);
    return rows.length ? rows.map((r) => `  - ${r}`).join('\n') : `  (no element on ${safeUrl(page.url())} mentions "${hint}" in text, id, name, placeholder, aria-label or title)`;
  } catch (e) {
    return `  (could not inspect the page: ${(e as Error).message.split('\n')[0]})`;
  }
}

/**
 * Runs an element interaction up to ELEMENT_ATTEMPTS times. After every failed attempt the page is searched for look-alike
 * elements (ID / Name / XPath / ...) and printed, so the log shows what the portal really contains. The final failure
 * carries that same listing. The action must be safe to repeat (check "already done" first when it toggles state).
 */
export async function withElementRetry<T>(page: Page, what: string, hint: string, action: () => Promise<T>): Promise<T> {
  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= ELEMENT_ATTEMPTS; attempt++) {
    try {
      return await action();
    } catch (e) {
      lastError = e as Error;
      const candidates = await describeCandidates(page, hint);
      console.warn(`[element-retry] ${what}: attempt ${attempt}/${ELEMENT_ATTEMPTS} failed - ${lastError.message.split('\n')[0]}\n  Elements that match "${hint}":\n${candidates}`);
      if (attempt === ELEMENT_ATTEMPTS) {
        throw new Error(`${what}: failed after ${ELEMENT_ATTEMPTS} attempts - ${lastError.message.split('\n')[0]}\nElements on the page that match "${hint}":\n${candidates}`);
      }
      await dismissCookieBanner(page, false).catch(() => undefined); // a late cookie bar can cover the element being looked for
      await page.keyboard.press('Escape').catch(() => undefined); // close any half-open list or picker before the next try
      await waitForLoadingToFinish(page).catch(() => undefined);
      await page.waitForTimeout(1000);
    }
  }
  throw lastError!;
}

/** A clickable menu entry with the given caption, whatever element the portal renders it as. */
export function menuItem(page: Page, caption: string): Locator {
  return page
    .getByRole('menuitem', { name: caption, exact: true })
    .or(page.getByRole('link', { name: caption, exact: true }))
    .or(page.getByRole('button', { name: caption, exact: true }))
    .or(page.getByText(caption, { exact: true }))
    .first();
}

export async function openMenuPath(page: Page, captions: string[]): Promise<void> {
  for (const caption of captions) {
    await withElementRetry(page, `menu entry "${caption}"`, caption, async () => {
      await waitForLoadingToFinish(page); // the menu is rendered after the page and its data finish loading
      const item = menuItem(page, caption);
      await expect(item, `menu entry "${caption}" should be visible`).toBeVisible();
      await item.click();
    });
    await waitForLoadingToFinish(page);
  }
}

/** The control that belongs to a caption: labelled input, combobox, or an input with that placeholder. */
export function fieldByCaption(scope: Page | Locator, caption: string): Locator {
  return scope
    .getByLabel(caption, { exact: true })
    .or(scope.getByRole('combobox', { name: caption, exact: true }))
    .or(scope.getByPlaceholder(caption, { exact: true }))
    .first();
}

/**
 * Chooses a value in a dropdown or autocomplete: a native <select>, or a custom list (click, optionally type to
 * filter, then click the option). The chosen text is checked afterwards when the control exposes its value.
 */
export async function chooseOption(page: Page, scope: Page | Locator, caption: string, value: string): Promise<void> {
  const field = fieldByCaption(scope, caption);
  await expect(field, `field "${caption}" should be visible`).toBeVisible();

  if ((await field.evaluate((el) => el.tagName)) === 'SELECT') {
    await field.selectOption({ label: value });
    return;
  }

  await field.click();
  const canType = await field.evaluate((el) => el.tagName === 'INPUT' && !(el as HTMLInputElement).readOnly);
  if (canType) await field.fill(value);

  const option = page.getByRole('option', { name: value, exact: true }).or(page.getByRole('option', { name: value })).first();
  await expect(option, `option "${value}" should appear for "${caption}"`).toBeVisible();
  await option.click();
}

export async function fillField(scope: Page | Locator, caption: string, value: string): Promise<void> {
  const field = fieldByCaption(scope, caption);
  await expect(field, `field "${caption}" should be visible`).toBeVisible();
  await field.fill(value);
  await field.blur();
}

export function button(scope: Page | Locator, name: string): Locator {
  return scope.getByRole('button', { name, exact: true });
}

/** Removes query string and fragment so a URL can be logged without tokens. */
export function safeUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return '(unparseable url)';
  }
}

const escapeRegExp = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The portal's cookie consent popup covers the page until it is answered. Safe to call when it is absent. */
export async function dismissCookieBanner(page: Page, waitFirst = true): Promise<void> {
  if (waitFirst) await waitForLoadingToFinish(page); // the portal's div.overlay (inspected) blocks clicks while it loads
  // The portal renders several identical banners on top of each other (the bottom "cookieconsent" bar); the last one is on top.
  // Keep accepting until no banner is visible any more.
  const accept = page.getByRole('button', { name: 'Accept all cookies' });
  const bar = page.locator('.cc-window:visible');
  for (let i = 0; i < 15 && ((await accept.last().isVisible().catch(() => false)) || (await bar.count().catch(() => 0)) > 0); i++) {
    // dispatchEvent: the portal's div.overlay can sit in front of the banner and swallow a real mouse click
    // Short timeout + ignored failure: the banner can vanish between the check and the click (seen on QA, 2026-12-07),
    // which left dispatchEvent waiting 20 s for an element that no longer exists and failed the login.
    if (await accept.last().isVisible().catch(() => false)) await accept.last().dispatchEvent('click', undefined, { timeout: 3_000 }).catch(() => undefined);
    if (page.isClosed()) return;
    await page.waitForTimeout(500); // let the banner animate away before checking for the next one
  }
}

/**
 * The block of the Create Indent form that belongs to a label such as "Movement Type *"
 * (inspected on the real portal: div.filter-input holding a <label> and an ng-multiselect-dropdown).
 */
export function formBlock(scope: Page | Locator, caption: string): Locator {
  const pg = 'page' in scope && typeof scope.page === 'function' ? (scope as Locator).page() : (scope as Page);
  const label = pg.locator('label').filter({ hasText: new RegExp(`^\\s*${escapeRegExp(caption)}\\s*\\*?\\s*$`) });
  return scope.locator('.filter-input').filter({ has: label }).first();
}

/**
 * Consignor / Consignee style dropdown: the configured text is only a SEARCH term (it may be just a code such as "A005").
 * The list is opened, the term is typed into the list's search box when it has one, and the FIRST record is selected.
 * Returns the text the dropdown shows afterwards.
 */
export async function chooseFirstMatch(page: Page, caption: string, searchText: string, scope: Page | Locator = page): Promise<string> {
  return withElementRetry(page, `dropdown "${caption}" -> first record for "${searchText}"`, caption, async () => {
    const block = formBlock(scope, caption);
    await expect(block, `form field "${caption}" should be visible`).toBeVisible();
    const button = block.locator('.dropdown-btn');
    const before = ((await button.textContent()) ?? '').trim();
    if (!(await block.locator('.dropdown-list').isVisible())) await button.click();
    const list = block.locator('.dropdown-list');
    await expect(list, `the "${caption}" list should open`).toBeVisible();

    const search = list.locator('input[type="text"], input[type="search"], input:not([type])').first();
    // Typed like a person: one character at a time, and without a trailing "(CODE)" part of a name.
    const typed = searchText.replace(/\s*\([^)]*\)\s*$/, '').trim() || searchText;
    if (await search.isVisible().catch(() => false)) {
      await search.fill('');
      await search.pressSequentially(typed, { delay: 60 });
      await page.waitForTimeout(100); // let the list filter
    }
    const records = list.locator('li.multiselect-item-checkbox').filter({ hasNotText: /^\s*select all\s*$/i });
    // Pick the best record of the results, in this order: the exact configured text, the exact name (the "(CODE)" part
    // may differ on screen), a record containing the configured text, a record starting with the typed name, the first record.
    await expect(records.first(), `at least one record should be listed under "${caption}" for "${searchText}"`).toBeVisible();
    const texts = (await records.allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
    const norm = (t: string) => t.toLowerCase();
    const nameOf = (t: string) => norm(t.replace(/\s*\([^)]*\)\s*$/, '').trim());
    const wanted = norm(searchText.trim());
    const wantedName = nameOf(searchText);
    const rank = [
      (t: string) => norm(t) === wanted,
      (t: string) => nameOf(t) === wantedName,
      (t: string) => norm(t).includes(wanted),
      (t: string) => norm(t).startsWith(wantedName),
    ];
    let index = 0;
    for (const matches of rank) {
      const at = texts.findIndex(matches);
      if (at >= 0) {
        index = at;
        break;
      }
    }
    const first = records.nth(index);
    await expect(first, `at least one record should be listed under "${caption}" for "${searchText}"`).toBeVisible();
    await first.scrollIntoViewIfNeeded();
    await first.hover(); // move the mouse pointer onto the first record in the search results, as a user would
    await page.waitForTimeout(100);
    await first.click();

    await expect(button, `"${caption}" should show the selected record`).not.toHaveText(before);
    // The button text ends with the chip's close glyph ("... (A005) x"); it is not part of the record name.
    const shown = ((await button.textContent()) ?? '').replace(/\s+/g, ' ').trim().replace(/\s*[x×]$/i, '');
    if (await block.locator('.dropdown-list').isVisible()) await block.locator('label').first().click(); // close the list
    return shown;
  });
}

/**
 * Consignor 1 / Consignee 1 for companies whose lists are long (MLL, Outbound): the value is searched, never just clicked.
 * 1) paste the configured text into the list's search box; 2) if no matching record is listed, clear it and type it one
 * character at a time; 3) if still nothing, type only the name without a trailing "(CODE)". Then the matching record
 * (exact text, exact name, contains, starts with the name - in that order) is hovered and clicked. If no record matches,
 * the step fails (and is retried) instead of selecting an unrelated first record.
 *
 * by 'code' (MLL): only the code inside the trailing "(CODE)" is searched, e.g. "IN56" for "PFIZER LTD (IN56)", because
 * several plants can share a name; the record whose "(CODE)" equals it is then selected.
 *
 * by 'codeExact' (Outbound Consignee): search by the code (pasted, else typed one character at a time) and select a record
 * only if its ENTIRE text equals the configured value (ignoring spaces and case).
 *
 * by 'cascade' (Outbound Customer): paste the whole text; else type the name without the code character by character;
 * else type only the code. After each try the matching record (same text ignoring spaces, same name, same code) is selected.
 */
export async function chooseBySearch(page: Page, caption: string, value: string, scope: Page | Locator = page, by: 'text' | 'code' | 'cascade' | 'codeExact' = 'text', typeEntireTextFirst = false): Promise<string> {
  return withElementRetry(page, `dropdown "${caption}" -> search and select "${value}"`, caption, async () => {
    const block = formBlock(scope, caption);
    await expect(block, `form field "${caption}" should be visible`).toBeVisible();
    const button = block.locator('.dropdown-btn');
    const before = ((await button.textContent()) ?? '').trim();
    if (!(await block.locator('.dropdown-list').isVisible())) await button.click();
    const list = block.locator('.dropdown-list');
    await expect(list, `the "${caption}" list should open`).toBeVisible();

    const search = list.locator('input[type="text"], input[type="search"], input:not([type])').first();
    const records = list.locator('li.multiselect-item-checkbox').filter({ hasNotText: /^\s*select all\s*$/i });
    const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase();
    const nameOf = (t: string) => norm(t.replace(/\s*\([^)]*\)\s*$/, ''));
    const wanted = norm(value);
    const wantedName = nameOf(value);
    const code = /\(([^)]*)\)\s*$/.exec(value)?.[1]?.trim() || value.trim();
    const wantedCode = code.toLowerCase();
    const codeOf = (t: string) => /\(([^)]*)\)\s*$/.exec(t.replace(/\s+/g, ' ').trim())?.[1]?.trim().toLowerCase();
    const compact = (t: string) => norm(t).replace(/\s+/g, '');
    const rank =
      by === 'codeExact'
        ? [(t: string) => compact(t) === compact(value)]
        : by === 'cascade'
        ? [
            (t: string) => compact(t) === compact(value),
            (t: string) => nameOf(t) === wantedName && codeOf(t) === wantedCode,
            (t: string) => codeOf(t) === wantedCode && wantedCode !== '',
            (t: string) => nameOf(t) === wantedName,
            (t: string) => norm(t).includes(wanted),
          ]
        : by === 'code'
        ? [
            (t: string) => norm(t) === wanted,
            (t: string) => codeOf(t) === wantedCode,
            (t: string) => norm(t).includes(`(${wantedCode})`),
          ]
        : [
            (t: string) => norm(t) === wanted,
            (t: string) => nameOf(t) === wantedName,
            (t: string) => norm(t).includes(wanted),
            (t: string) => norm(t).startsWith(wantedName),
          ];
    const findIndex = async (): Promise<number> => {
      const texts = await records.allTextContents();
      for (const matches of rank) {
        const at = texts.findIndex(matches);
        if (at >= 0) return at;
      }
      return -1;
    };

    const name = value.replace(/\s*\([^)]*\)\s*$/, '').trim() || value;
    const attempts: { how: string; run: () => Promise<void> }[] =
      by === 'codeExact'
        ? [
            { how: `code "${code}" pasted`, run: async () => { await search.fill(''); await search.fill(code); } },
            { how: `code "${code}" typed character by character`, run: async () => { await search.fill(''); await search.pressSequentially(code, { delay: 60 }); } },
          ]
        : by === 'cascade'
        ? [
            { how: 'pasted', run: async () => { await search.fill(''); await search.fill(value); } },
            { how: `name "${name}" typed character by character`, run: async () => { await search.fill(''); await search.pressSequentially(name, { delay: 60 }); } },
            { how: `code "${code}" typed character by character`, run: async () => { await search.fill(''); await search.pressSequentially(code, { delay: 60 }); } },
          ]
        : by === 'code'
        ? [
            { how: `code "${code}" pasted`, run: async () => { await search.fill(''); await search.fill(code); } },
            { how: `code "${code}" typed character by character`, run: async () => { await search.fill(''); await search.pressSequentially(code, { delay: 60 }); } },
          ]
        : [
            { how: 'pasted', run: async () => { await search.fill(''); await search.fill(value); } },
            { how: 'typed character by character', run: async () => { await search.fill(''); await search.pressSequentially(value, { delay: 60 }); } },
            { how: 'typed character by character without the code', run: async () => { await search.fill(''); await search.pressSequentially(name, { delay: 60 }); } },
          ];
    if (typeEntireTextFirst) {
      attempts.unshift({ how: 'entire text typed character by character', run: async () => { await search.fill(''); await search.pressSequentially(value, { delay: 60 }); } });
    }
    let index = -1;
    if (await search.isVisible().catch(() => false)) {
      for (const attempt of attempts) {
        await attempt.run();
        await waitForLoader(page); // the loader can start right after typing; the list is not usable until it is gone
        await page.waitForTimeout(400); // let the list filter
        await waitForLoader(page);
        index = await findIndex();
        if (index < 0) {
          await page.waitForTimeout(700); // the list may still be refreshing: look once more before typing again
          await waitForLoader(page);
          index = await findIndex();
        }
        if (index >= 0) break;
        console.warn(`[search] "${caption}": "${value}" ${attempt.how} - no matching record listed yet`);
      }
    } else {
      index = await findIndex(); // no search box: pick from the opened list
    }
    if (index < 0) {
      const shown = (await records.allTextContents()).map((t) => norm(t)).slice(0, 8).join(' | ') || '(list is empty)';
      throw new Error(`no record matching "${value}" was found under "${caption}". Records listed: ${shown}`);
    }

    await waitForLoader(page);
    index = await findIndex(); // the list may have been re-rendered while the loader played
    if (index < 0) throw new Error(`the record for "${value}" disappeared from "${caption}" while the page was loading`);
    const record = records.nth(index);
    await record.scrollIntoViewIfNeeded();
    await record.hover(); // move the mouse pointer onto the record, as a user would
    await page.waitForTimeout(100);
    await record.click();
    await waitForLoader(page);

    await expect(button, `"${caption}" should show the selected record`).not.toHaveText(before);
    const shownText = ((await button.textContent()) ?? '').replace(/\s+/g, ' ').trim().replace(/\s*[x×]$/i, '');
    if (await block.locator('.dropdown-list').isVisible()) await block.locator('label').first().click(); // close the list
    return shownText;
  });
}

/** Picks one entry in the portal's ng-multiselect-dropdown for the given label. */
export async function chooseFromMultiselect(page: Page, caption: string, value: string, scope: Page | Locator = page): Promise<void> {
  await withElementRetry(page, `dropdown "${caption}" -> "${value}"`, caption, async () => {
    const block = formBlock(scope, caption);
    await expect(block, `form field "${caption}" should be visible`).toBeVisible();
    if (((await block.locator('.dropdown-btn').textContent()) ?? '').includes(value)) return; // a previous attempt already selected it
    await block.locator('.dropdown-btn').click();
    const item = block.locator('li.multiselect-item-checkbox').filter({ has: page.getByRole('checkbox', { name: value, exact: true }) }).first();
    await expect(item, `option "${value}" should be listed under "${caption}"`).toBeVisible();
    await item.click();
    await expect(block.locator('.dropdown-btn'), `"${caption}" should now show "${value}"`).toContainText(value);
    if (await block.locator('.dropdown-list').isVisible()) await block.locator('label').first().click(); // close the list
  });
}
