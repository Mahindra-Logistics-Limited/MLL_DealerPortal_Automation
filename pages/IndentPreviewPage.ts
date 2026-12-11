import { expect, type Locator, type Page } from '@playwright/test';
import { parseLabelValues, stripCustomerBar } from '../utilities/labelValueParser';
import { button, waitForLoader, waitForLoadingToFinish, withElementRetry } from '../utilities/ui';

/** The Indent Preview popup shown after Save. UNVERIFIED structure: read through its visible text. */
export class IndentPreviewPage {
  readonly dialog: Locator;

  constructor(private readonly page: Page) {
    this.dialog = page.getByRole('dialog').filter({ hasText: /indent/i }).last();
  }

  async waitUntilVisible(): Promise<void> {
    await expect(this.dialog, 'Indent Preview popup should open after Save').toBeVisible({ timeout: 30_000 });
    await waitForLoadingToFinish(this.page);
  }

  /**
   * The customer block of the popup is a collapsible section (like the fieldset on the create form): its consignor /
   * consignee / pickup details are hidden until the customer name is clicked. Opens it when it is closed.
   * `detailCaption` is a caption that only appears inside the expanded block (e.g. "Consignor").
   */
  async expandCustomer(customer: string, detailCaption: string): Promise<void> {
    await withElementRetry(this.page, `customer section "${customer}" in the Indent Preview`, customer, async () => {
      // Seen on the real popup: a bar reading "Customer: <name> - 1 Consignment(s)" with a chevron; clicking it expands the details.
      const header = this.dialog.getByText(/Consignment\(s\)/).first();
      await expect(header, `the customer bar "${customer} - n Consignment(s)" should be listed in the Indent Preview`).toBeVisible();
      await expect(header, 'the customer bar should name the customer entered at creation').toContainText(customer);
      const detail = this.dialog.getByText(detailCaption).first();
      if (!(await detail.isVisible().catch(() => false))) await header.click();
      await expect(detail, `"${detailCaption}" should be visible once the customer section is expanded`).toBeVisible();
    });
    await waitForLoadingToFinish(this.page);
  }

  /** Label -> displayed value for the given labels. A label missing from the popup has the value undefined. */
  async read(labels: string[]): Promise<Record<string, string | undefined>> {
    // "Status" and "Company" are shown in the popup but not validated; they are passed to the parser only so that
    // they end the value in front of them (otherwise "Type: Vehicle Status: Created" would be read as the Type).
    const all = parseLabelValues(stripCustomerBar(await this.dialog.innerText()), [...labels, ...IndentPreviewPage.UNCHECKED_LABELS.filter((l) => !labels.includes(l))]);
    return Object.fromEntries(labels.map((l) => [l, all[l]]));
  }

  private static readonly UNCHECKED_LABELS = ['Status', 'Company'];

  /**
   * Clicks Submit. The portal's submit API sometimes times out and the popup stays open; in that case Submit is clicked
   * again (up to `attempts` clicks in total). A click is only repeated when the outcome is a known failure - an error
   * response, an error message on the page, or no result at all after the wait - and never when the popup closed or the
   * success message is already shown, so an indent is not submitted twice.
   */
  /** Text of the success message seen while submitting (it can vanish while the portal's loader plays). */
  lastSuccessMessage?: string;

  async submit(successText?: string, attempts = 3, loose = false): Promise<void> {
    this.lastSuccessMessage = undefined;
    const submit = button(this.dialog, 'Submit');
    const failures: string[] = [];
    const onResponse = (response: import('@playwright/test').Response) => {
      const type = response.request().resourceType();
      if ((type === 'xhr' || type === 'fetch') && response.status() >= 400) {
        failures.push(`HTTP ${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`);
      }
    };
    const onFailed = (request: import('@playwright/test').Request) => {
      const type = request.resourceType();
      if (type === 'xhr' || type === 'fetch') failures.push(`request failed: ${request.method()} ${new URL(request.url()).pathname} (${request.failure()?.errorText ?? 'no response'})`);
    };
    this.page.on('response', onResponse);
    this.page.on('requestfailed', onFailed);
    try {
      for (let attempt = 1; attempt <= attempts; attempt++) {
        await withElementRetry(this.page, 'Submit button in the Indent Preview', 'Submit', async () => {
          await expect(submit, 'Submit should be visible and enabled in the Indent Preview').toBeVisible();
          await expect(submit).toBeEnabled();
        });
        failures.length = 0;
        await submit.click();
        const outcome = await this.waitForSubmitOutcome(successText, failures, 45_000, loose);
        if (outcome === 'done') return;
        const why = outcome.length ? outcome.join(' | ') : 'no result after the wait (API timeout?)';
        console.warn(`[submit] attempt ${attempt}/${attempts}: the indent was not submitted - ${why}${attempt < attempts ? ' - submitting again' : ''}`);
        if (attempt === attempts) throw new Error(`Indent was not submitted after ${attempts} Submit click(s): ${why}`);
        await waitForLoader(this.page, 60_000);
        if (!(await this.dialog.isVisible().catch(() => false))) return; // it went through while we were looking
      }
    } finally {
      this.page.off('response', onResponse);
      this.page.off('requestfailed', onFailed);
    }
  }

  /** 'done' once the popup closed or the success message shows; otherwise the failures seen (empty when it just timed out). */
  private async waitForSubmitOutcome(successText: string | undefined, failures: string[], timeoutMs = 45_000, loose = false): Promise<'done' | string[]> {
    const escapeWord = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const exact = successText ? this.page.getByText(new RegExp(successText.trim().split(/\s+/).map(escapeWord).join('\\s+'), 'i')) : undefined;
    // loose: any "... created/submitted/saved successfully" message counts, in case the portal words it differently from the config.
    const wide = loose ? this.page.getByText(/(created|submitted|saved)\s+successfully/i) : undefined;
    const success = exact && wide ? exact.or(wide).first() : (exact ?? wide)?.first();
    const errorBanner = this.page.locator('.toast-error, .alert-danger, [role="alert"]').filter({ hasText: /time.?out|timed out|gateway|try again|failed|error|unable/i });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (success && (await success.isVisible().catch(() => false))) {
        this.lastSuccessMessage = ((await success.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim() || undefined;
        return 'done';
      }
      if (!(await this.dialog.isVisible().catch(() => false))) {
        // The popup closed. Give the success toast a moment to be read (it may play behind the loader) before moving on.
        if (success && loose) {
          this.lastSuccessMessage = ((await success.innerText({ timeout: 3_000 }).catch(() => '')) || '').replace(/\s+/g, ' ').trim() || undefined;
        }
        return 'done';
      }
      const banner = await errorBanner.first().innerText().catch(() => '');
      if (banner.trim()) return [...failures, `message on the page: ${banner.replace(/\s+/g, ' ').trim().slice(0, 200)}`];
      if (failures.length) return [...failures];
      await this.page.waitForTimeout(500);
    }
    return [...failures];
  }
}
