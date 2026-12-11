import { expect, type Locator, type Page } from '@playwright/test';
import { button, dismissCookieBanner, LOADING_SELECTORS, waitForLoadingToFinish, withElementRetry } from '../utilities/ui';

/**
 * Indent list with the "Select Search Type" dropdown, the "Search here" box and the Apply button.
 * UNVERIFIED against the live portal: the result table is located through ARIA table roles with a plain
 * <table> fallback.
 */
export class IndentSearchPage {
  constructor(private readonly page: Page) {}

  /**
   * Inspected on the real portal: "Select Search Type" is an ng-multiselect-dropdown whose button shows that text until
   * a type is chosen (options: Indent Id, LR Number, Trip Number, Vehicle Number). The text box beside it has the
   * placeholder "Select Search Type first" (it changes after a type is chosen); Apply and Reset are buttons.
   */
  async searchByIndentId(indentId: string, searchTypeCaption = 'Indent Id'): Promise<void> {
    await waitForLoadingToFinish(this.page);
    const typeButton = this.page.locator('.dropdown-btn').filter({ hasText: /Select Search Type|Indent Id|LR Number|Trip Number|Vehicle Number/ }).first();
    await withElementRetry(this.page, `search type "${searchTypeCaption}"`, 'Select Search Type', async () => {
      if (((await typeButton.textContent()) ?? '').trim() === searchTypeCaption) return; // already chosen by an earlier attempt
      await expect(typeButton, '"Select Search Type" dropdown should be visible').toBeVisible();
      await typeButton.click();
      const option = typeButton
        .locator('xpath=ancestor::ng-multiselect-dropdown[1]')
        .locator('li.multiselect-item-checkbox')
        .filter({ has: this.page.getByRole('checkbox', { name: searchTypeCaption, exact: true }) })
        .first();
      await expect(option, `search type option "${searchTypeCaption}" should be listed`).toBeVisible();
      await option.click();
      await expect(typeButton, `the search type should now show "${searchTypeCaption}"`).toContainText(searchTypeCaption);
    });
    await this.page.keyboard.press('Escape'); // close the list if it is still open

    // Any "Search..." text box that is not the dropdown's own filter box.
    const box = this.page.locator('input[placeholder*="search" i]:not([aria-label="multiselect-search"])').first();
    await withElementRetry(this.page, 'search value box', 'search', async () => {
      await expect(box, 'the search value box should be visible').toBeVisible();
      await expect(box, 'the search value box should be enabled once a search type is chosen').toBeEnabled();
      await box.fill(indentId);
    });
    await button(this.page, 'Apply').click();
    await waitForLoadingToFinish(this.page);
  }

  /**
   * Searches and waits for the indent's row. If the row is not listed: when the page is still loading, wait for the
   * loading to disappear and look again; otherwise search once more (up to 3 searches). When it still fails, the error
   * the server returned for the search (HTTP status, endpoint without query string, message) and any error shown on the
   * page are printed to the terminal and put in the thrown error, so they reach the report as well.
   */
  async searchUntilListed(indentId: string, refreshes = 3): Promise<Locator> {
    const attempts = refreshes + 1; // the first search, then one more after each hard refresh
    const watch = this.watchServerErrors();
    let lastFailure: unknown;
    try {
      for (let attempt = 1; attempt <= attempts; attempt++) {
        // Search up to 3 times in a row (no refresh): the loader can play for long and leave the data table empty.
        for (let again = 1; again <= 3; again++) {
          try {
            await this.searchByIndentId(indentId);
            lastFailure = undefined;
          } catch (e) {
            lastFailure = e;
            continue;
          }
          if (await this.rowListed(indentId, 15_000)) return this.singleRowFor(indentId);
          if (await this.isLoading()) {
            console.warn(`[search] Indent ${indentId} not listed and the page is still loading - waiting for the loader to finish`);
            await waitForLoadingToFinish(this.page, 45_000).catch(() => undefined);
            if (await this.rowListed(indentId, 10_000)) return this.singleRowFor(indentId);
          }
          if ((await this.rowsFor(indentId).count().catch(() => 0)) > 0) return this.singleRowFor(indentId);
          if (again < 3) console.warn(`[search] Indent ${indentId} is not in the data table - searching again (${again + 1}/3)`);
        }
        // First check whether the indent is in the data table after all; a result already there is never refreshed away.
        if ((await this.rowsFor(indentId).count().catch(() => 0)) > 0) return this.singleRowFor(indentId);
        const why = watch.errors.at(-1);
        console.warn(`[search] search ${attempt}/${attempts}: Indent ${indentId} is not in the data table${why ? ` (${why})` : ''}`);
        if (attempt < attempts) {
          // Not there: hard refresh the page and search for the indent again (up to `refreshes` times).
          console.warn(`[search] hard refresh ${attempt}/${refreshes}, then searching again`);
          await this.page.reload({ waitUntil: 'load' }).catch(() => undefined);
          await dismissCookieBanner(this.page, false).catch(() => undefined);
          await waitForLoadingToFinish(this.page).catch(() => undefined);
        }
      }
      const pageMessages = await this.pageErrors();
      const lines = [`Indent search failed: Indent ${indentId} was not listed after ${attempts} search(es) and ${refreshes} hard refresh(es).`];
      if (watch.errors.length) lines.push(`Server response: ${[...new Set(watch.errors)].slice(-3).join(' | ')}`);
      if (pageMessages.length) lines.push(`Message shown on the page: ${pageMessages.join(' | ')}`);
      if (lastFailure) lines.push(`Last error: ${(lastFailure as Error).message.split('\n')[0]}`);
      if (lines.length === 1) lines.push('The server returned no error response; the search simply listed no matching row.');
      console.error(`\n${lines.join('\n')}\n`);
      throw new Error(lines.join('\n'));
    } finally {
      watch.stop();
    }
  }

  private async rowListed(indentId: string, timeoutMs: number): Promise<boolean> {
    return this.rowsFor(indentId).first().waitFor({ state: 'visible', timeout: timeoutMs }).then(() => true, () => false);
  }

  private async isLoading(): Promise<boolean> {
    for (const selector of LOADING_SELECTORS) {
      if (await this.page.locator(selector).first().isVisible().catch(() => false)) return true;
    }
    return false;
  }

  /** Visible error banners / toasts on the page (text only, shortened). */
  private async pageErrors(): Promise<string[]> {
    const found = this.page.locator('.toast-error, .alert-danger, .error-message, .text-danger, [role="alert"]');
    const texts = await found.allInnerTexts().catch(() => [] as string[]);
    return [...new Set(texts.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean))].map((t) => t.slice(0, 200)).slice(0, 3);
  }

  /** Collects failed XHR/fetch responses (HTTP >= 400, or a JSON body that reports an error). Query strings are never kept. */
  private watchServerErrors(): { errors: string[]; stop: () => void } {
    const errors: string[] = [];
    const onResponse = async (response: import('@playwright/test').Response) => {
      try {
        const type = response.request().resourceType();
        if (type !== 'xhr' && type !== 'fetch') return;
        const url = new URL(response.url());
        const where = `${response.request().method()} ${url.pathname}`;
        const status = response.status();
        let text = '';
        if ((response.headers()['content-type'] ?? '').includes('json') || status >= 400) text = await response.text().catch(() => '');
        let message = '';
        try {
          const body = JSON.parse(text) as Record<string, unknown>;
          const failed = status >= 400 || body.success === false || body.isSuccess === false || /error|fail/i.test(String(body.status ?? ''));
          if (!failed) return;
          message = String(body.message ?? body.Message ?? body.error ?? body.errorMessage ?? body.title ?? body.detail ?? '');
        } catch {
          if (status < 400) return;
          message = text.replace(/<[^>]*>/g, ' ');
        }
        errors.push(`HTTP ${status} ${where}${message.trim() ? ` - ${message.replace(/\s+/g, ' ').trim().slice(0, 300)}` : ''}`);
      } catch {
        /* a response that cannot be inspected is simply not reported */
      }
    };
    this.page.on('response', onResponse);
    return { errors, stop: () => this.page.off('response', onResponse) };
  }

  /** Rows whose Indent ID cell is EXACTLY the id (so 17846 never matches 178462). */
  rowsFor(indentId: string): Locator {
    const exact = new RegExp(`^\\s*${indentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
    return this.page
      .getByRole('row')
      .filter({ has: this.page.getByRole('cell', { name: exact }) })
      .or(this.page.locator('tr').filter({ has: this.page.locator('td').filter({ hasText: exact }) }));
  }

  /** Waits for the result and requires exactly one matching row. */
  async singleRowFor(indentId: string): Promise<Locator> {
    const rows = this.rowsFor(indentId);
    await expect(rows.first(), `a row for Indent ${indentId} should appear`).toBeVisible({ timeout: 30_000 });
    await expect(rows, `exactly one row should match Indent ${indentId}`).toHaveCount(1);
    return rows.first();
  }

  /** Column caption -> cell text of the given row. */
  async readRow(row: Locator, captions: string[]): Promise<Record<string, string | undefined>> {
    const headers = await this.page.getByRole('columnheader').or(this.page.locator('th')).allInnerTexts();
    const cells = await row.getByRole('cell').or(row.locator('td')).allInnerTexts();
    const result: Record<string, string | undefined> = {};
    for (const caption of captions) {
      const index = headers.findIndex((h) => h.replace(/\s+/g, ' ').trim().toLowerCase() === caption.toLowerCase());
      result[caption] = index >= 0 && index < cells.length ? cells[index].replace(/\s+/g, ' ').trim() : undefined;
    }
    return result;
  }
}
