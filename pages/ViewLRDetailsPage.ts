import { expect, type Locator, type Page } from '@playwright/test';
import { parseLabelValues, stripCustomerBar } from '../utilities/labelValueParser';
import { waitForLoadingToFinish } from '../utilities/ui';

/** View LR Details (modal, panel or page). UNVERIFIED structure: read through its visible text. */
export class ViewLRDetailsPage {
  constructor(private readonly page: Page) {}

  /** Clicks the View LR Details icon of THIS row (found by title, accessible name or aria-label). */
  async openFor(row: Locator): Promise<void> {
    const icon = row
      .getByRole('button', { name: /view lr details/i })
      .or(row.getByRole('link', { name: /view lr details/i }))
      .or(row.getByTitle(/view lr details/i))
      .or(row.getByLabel(/view lr details/i))
      .first();
    await expect(icon, 'View LR Details icon should be present on the Indent row').toBeVisible();
    await icon.click();
    await waitForLoadingToFinish(this.page);
  }

  /**
   * The smallest area that shows both the Indent ID and the Reference Number: the dialog if one opened,
   * otherwise the innermost block on the page containing both.
   */
  container(indentId: string, referenceNumber: string): Locator {
    // On the real portal View LR Details is a full page (/Indent/LrDetails/<id>). The header (Indent ID, Reference Number)
    // and the Consignment block (Consignor, Consignee, Pickup Date) are separate blocks, so the whole page is the area.
    if (/\/LrDetails\//i.test(this.page.url())) return this.page.locator('body');
    const dialog = this.page.getByRole('dialog').filter({ hasText: indentId });
    const block = this.page.locator('div, section, main, form, article').filter({ hasText: indentId }).filter({ hasText: referenceNumber }).last();
    return dialog.or(block).first();
  }

  async waitUntilLoaded(indentId: string, referenceNumber: string): Promise<Locator> {
    await waitForLoadingToFinish(this.page);
    // Text is awaited instead of toBeVisible: <body> of this Angular page can have no height of its own and is then reported as "hidden".
    await expect(this.container(indentId, referenceNumber), `LR details of Indent ${indentId} should show the Indent ID`).toContainText(indentId, { timeout: 30_000 });
    await expect(this.container(indentId, referenceNumber), `LR details of Indent ${indentId} should show the Reference Number`).toContainText(referenceNumber, { timeout: 30_000 });
    // The consignment block (Consignor, Consignee, Pickup Date) is rendered after the header; wait for it too.
    await expect(this.container(indentId, referenceNumber), 'the LR Details page should show the Consignment block (Pickup Date)').toContainText(/Pickup Date/i, { timeout: 30_000 });
    return this.container(indentId, referenceNumber);
  }

  /**
   * Inspected on the real page: the header block also shows "Status:", "Company:" and, under the consignment, "Weight:".
   * They are not validated but must end the value in front of them (else "Reference Number: REF... Company: NA").
   */
  private static readonly UNCHECKED_LABELS = ['Status', 'Company', 'Weight', 'LR Details'];

  async read(area: Locator, labels: string[]): Promise<Record<string, string | undefined>> {
    const all = parseLabelValues(stripCustomerBar(await area.innerText()), [...labels, ...ViewLRDetailsPage.UNCHECKED_LABELS.filter((l) => !labels.includes(l))]);
    return Object.fromEntries(labels.map((l) => [l, all[l]]));
  }

  /**
   * LR Number and Trip Number from the first row of the "LR Details" table (columns LR NUMBER ... TRIP NUMBER ...).
   * The LR cell also contains a copy icon ("content_copy"), so only the first word of each cell is taken.
   */
  async readLrAndTrip(): Promise<{ lrNumber: string; tripNumber: string }> {
    const table = this.page.locator('table').filter({ has: this.page.locator('th', { hasText: /^\s*LR NUMBER\s*$/i }) }).first();
    await expect(table, 'the LR table (LR NUMBER, TRIP NUMBER ...) should be shown on the LR Details screen').toBeVisible({ timeout: 30_000 });
    const headers = (await table.locator('th').allInnerTexts()).map((h) => h.replace(/\s+/g, ' ').trim().toUpperCase());
    const row = table.locator('tbody tr').first();
    await expect(row, 'the LR table should have at least one LR row').toBeVisible();
    const cells = (await row.locator('td').allInnerTexts()).map((c) => c.replace(/\s+/g, ' ').trim());
    const pick = (header: string) => {
      const i = headers.indexOf(header);
      return i >= 0 && i < cells.length ? (cells[i].split(' ')[0] ?? '') : '';
    };
    const lrNumber = pick('LR NUMBER');
    const tripNumber = pick('TRIP NUMBER');
    if (!lrNumber) throw new Error(`LR Number could not be read from the LR table (columns: ${headers.join(', ')}; first row: ${cells.join(' | ')})`);
    if (!tripNumber) throw new Error(`Trip Number could not be read from the LR table (columns: ${headers.join(', ')}; first row: ${cells.join(' | ')})`);
    return { lrNumber, tripNumber };
  }
}
