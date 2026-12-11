import { expect, type Locator, type Page } from '@playwright/test';
import { button, chooseBySearch, chooseFirstMatch, chooseFromMultiselect, formBlock, waitForLoader, waitForLoadingToFinish, withElementRetry } from '../utilities/ui';
import type { ScenarioData } from './types/dealer.types';

/**
 * Create Indent form (two steps: indent details, then consignor/consignee/pickup).
 * UNVERIFIED against the live portal: captions come from the scenario description
 * ("Type", "Movement Type", "Customer", "Service", "Vehicle Type", "Vehicle Count", "Reference Number",
 * "Consignor 1", "Consignee 1", "Pickup Date", "Pickup Time", "Next", "Save").
 * If the portal words a caption differently, fix it here only.
 */
export class CreateIndentPage {
  constructor(private readonly page: Page) {}

  /**
   * Step 1 of the form, using the controls found on the real portal:
   * Type = Consignment/Vehicle buttons; Movement Type, Customer, Service, Vehicle Type = ng-multiselect-dropdown;
   * Vehicle Count = number box (placeholder "Number"); Reference = textbox (placeholder "Enter Number");
   * Return (#return) and One Time Movement (#movement) = checkboxes. BA, Driver and Vehicle are left empty.
   */
  async fillIndentDetails(d: ScenarioData, searchLists = false): Promise<void> {
    await withElementRetry(this.page, `Type button "${d.type}"`, d.type, async () => {
      const typeButton = this.page.getByRole('button', { name: d.type, exact: true });
      await expect(typeButton, `Type button "${d.type}" should be visible`).toBeVisible();
      if (!/active-btn/.test((await typeButton.getAttribute('class')) ?? '')) await typeButton.click();
      await expect(typeButton).toHaveClass(/active-btn/);
    });

    await chooseFromMultiselect(this.page, 'Movement Type', d.movementType);
    if (searchLists) {
      // Outbound: paste the customer, else type its name, else type its code; then select the matching record.
      d.customer = await chooseBySearch(this.page, 'Customer', d.customer, this.page, 'cascade');
    } else {
      await chooseFromMultiselect(this.page, 'Customer', d.customer);
    }
    await chooseFromMultiselect(this.page, 'Service', d.service);
    if (searchLists) {
      // Outbound: same search as Customer (paste, else name typed one by one, else code), then select the matching record.
      d.vehicleType = await chooseBySearch(this.page, 'Vehicle Type', d.vehicleType, this.page, 'cascade');
    } else {
      await chooseFromMultiselect(this.page, 'Vehicle Type', d.vehicleType);
    }

    await withElementRetry(this.page, 'Vehicle Count box', 'Number', () => this.page.getByPlaceholder('Number', { exact: true }).fill(String(d.vehicleCount), { timeout: 5000 }));
    await withElementRetry(this.page, 'Reference Number box', 'Enter Number', () => this.page.getByPlaceholder('Enter Number', { exact: true }).fill(d.referenceNumber, { timeout: 5000 }));

    // "Without Return" and "With OTM" are checkbox states on this form; set them explicitly instead of trusting defaults.
    await withElementRetry(this.page, 'Return checkbox (#return)', 'return', () => this.page.locator('#return').setChecked(d.returnable, { timeout: 5000 }));
    await withElementRetry(this.page, 'One Time Movement checkbox (#movement)', 'movement', () => this.page.locator('#movement').setChecked(d.withOTM, { timeout: 5000 }));
  }

  /**
   * Clicks Next. Sometimes the loader plays but step 2 (the customer fieldset with Consignor / Consignee) never shows;
   * when it is not on screen after the loader, Next is clicked again (up to 3 clicks in total). A repeat click only
   * happens while step 2 is absent, so a page that already moved on is never clicked twice.
   */
  async clickNext(customer?: string, attempts = 3): Promise<void> {
    const next = button(this.page, 'Next');
    const section = customer ? this.page.locator('fieldset').filter({ hasText: customer }) : this.page.locator('fieldset');
    const step2 = section.first().or(button(this.page, 'Save')).first(); // .first(): both can be on screen, and a strict-mode error would read as "not found"
    await next.click(); // one click; it is repeated only when the next element is still not there
    for (let attempt = 1; ; attempt++) {
      await waitForLoader(this.page, 60_000); // never click while the loader is playing
      await waitForLoadingToFinish(this.page).catch(() => undefined);
      if (await step2.waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false)) return;
      if (!(await next.isVisible().catch(() => false))) return; // the page moved on; nothing to click again
      if (attempt >= attempts) return; // the next step reports what is missing, with diagnostics
      console.warn(`[next] the customer section was not found after Next - clicking Next again (${attempt + 1}/${attempts})`);
      await next.click();
    }
  }

  /**
   * The fieldset of the selected customer. It starts collapsed (its legend shows the customer name and an
   * expand icon); clicking the legend opens it. Inspected on the real portal.
   */
  private async customerSection(customer: string): Promise<Locator> {
    const section = this.page.locator('fieldset').filter({ hasText: customer }).first();
    await withElementRetry(this.page, `customer fieldset "${customer}"`, customer, async () => {
      await expect(section, `fieldset for customer "${customer}" should be present`).toBeVisible();
      const consignor = formBlock(section, 'Consignor 1');
      if (!(await consignor.isVisible())) await section.locator('legend').click();
      await expect(consignor, 'Consignor 1 should be visible once the customer fieldset is expanded').toBeVisible();
    });
    return section;
  }

  /** Consignor 1 / Consignee 1 are ng-multiselect-dropdowns inside the fieldset; their options load when the list is opened. */
  async fillConsignorConsigneeAndPickup(d: ScenarioData, searchFirst = false, by: 'text' | 'code' = 'text', consigneeBy: 'text' | 'code' | 'codeExact' = by): Promise<void> {
    const section = await this.customerSection(d.customer);
    if (searchFirst) {
      // MLL / Outbound: paste into the search box, fall back to typing one character at a time, select the matching record.
      // MLL searches by the code only (by = 'code').
      d.consignor = await chooseBySearch(this.page, 'Consignor 1', d.consignor, section, by);
      // Consignee: the ENTIRE configured text is typed one character at a time first.
      d.consignee = await chooseBySearch(this.page, 'Consignee 1', d.consignee, section, consigneeBy, true);
    } else {
      await chooseFromMultiselect(this.page, 'Consignor 1', d.consignor, section);
      // Consignee comes from the config as a search term (e.g. a code); the first record found is selected.
      d.consignee = await chooseFirstMatch(this.page, 'Consignee 1', d.consignee, section);
    }
    await this.pickDate(d.pickupDate!, d.pickupIsoDate!);
    await this.pickTime(d.pickupTime24!, d.pickupTime!);
  }

  /**
   * Pickup Date is a calendar widget: click the input, click the day (only today and later are enabled), and the
   * input then shows dd/MM/yyyy. If the day is not in the month shown (after midnight on the last day of a month),
   * the calendar is advanced one month.
   */
  async pickDate(displayDate: string, isoDate: string, caption = 'Pickup Date'): Promise<void> {
    await withElementRetry(this.page, `${caption} calendar`, caption, async () => {
      const input = formBlock(this.page, caption).locator('input');
      if ((await input.inputValue().catch(() => '')) === displayDate) return;
      await input.click();
      const calendar = this.page.locator('.md-drppicker:not(.hidden)').first();
      await expect(calendar, `the ${caption} calendar should open`).toBeVisible();
      const day = String(Number(isoDate.slice(8, 10)));
      const cell = calendar.locator('td.available:not(.off):not(.disabled)').filter({ hasText: new RegExp(`^\\s*${day}\\s*$`) });
      if ((await cell.count()) === 0) await calendar.locator('th.next').click();
      await cell.first().click();
      await expect(input, `${caption} should show ${displayDate}`).toHaveValue(displayDate);
    });
  }

  /**
   * Pickup Time is a read-only box that opens a clock dial (ngx-material-timepicker): AM/PM buttons, an hour face,
   * a minute face and Ok. The dial header shows the hour and minute being set; each is set and READ BACK, first by
   * clicking the dial at the matching angle and, if that did not give the wanted number, with the arrow keys.
   */
  async pickTime(time24: string, displayTime: string, caption = 'Pickup Time'): Promise<void> {
    await withElementRetry(this.page, `${caption} clock`, caption, () => this.pickTimeOnce(time24, displayTime, caption));
  }

  private async pickTimeOnce(time24: string, displayTime: string, caption = 'Pickup Time'): Promise<void> {
    const input = formBlock(this.page, caption).locator('input');
    if ((await input.inputValue().catch(() => '')) === displayTime) return;
    await input.click();
    const picker = this.page.locator('.timepicker').first();
    await expect(picker, `the ${caption} clock should open`).toBeVisible();

    const [h24, minute] = time24.split(':').map(Number);
    const hour12 = h24 % 12 || 12;
    await picker.locator('.timepicker-period__btn', { hasText: h24 < 12 ? 'AM' : 'PM' }).click();

    const controls = picker.locator('.timepicker-dial__control');
    const hourBox = controls.nth(0);
    const minuteBox = controls.nth(1);
    const face = picker.locator('.clock-face').first();
    const read = async (box: Locator) => Number(await box.inputValue());

    const clickOnDial = async (fraction: number, ring: number) => {
      const b = (await face.boundingBox())!;
      const radius = (b.width / 2) * ring;
      const angle = fraction * 2 * Math.PI;
      await this.page.mouse.click(b.x + b.width / 2 + radius * Math.sin(angle), b.y + b.height / 2 - radius * Math.cos(angle));
    };
    const setValue = async (box: Locator, target: number, fraction: number, modulo: number, what: string) => {
      await box.click(); // brings the matching face (hours or minutes) to the front
      for (const ring of [0.8, 0.7, 0.9]) {
        if ((await read(box)) === target) return;
        await clickOnDial(fraction, ring);
        await box.click();
      }
      for (let i = 0; i < modulo && (await read(box)) !== target; i++) await box.press('ArrowUp');
      if ((await read(box)) !== target) throw new Error(`${caption} ${what}: could not set ${target}; the clock shows ${await box.inputValue()}`);
    };

    await setValue(hourBox, hour12, (hour12 % 12) / 12, 12, 'hour');
    await setValue(minuteBox, minute, minute / 60, 60, 'minute');
    await picker.locator('.timepicker-button', { hasText: 'Ok' }).click();
    await expect(input, `${caption} should show ${displayTime}`).toHaveValue(displayTime);
  }

  async save(): Promise<void> {
    await button(this.page, 'Save').click();
  }
}
