import { expect, type Locator, type Page } from '@playwright/test';
import { waitForLoader } from '../utilities/ui';

export type GpsChoice = 'none' | 'gps' | 'sim';

/** The values typed into the "DRIVER & VEHICLE" section of Create Indent. */
export interface AssignmentValues {
  baName: string;
  driverName: string;
  vehicle: string;
  gpsDevice: string;
}

/** What the section shows right now (placeholders are reported as ''). */
export interface ShownAssignment {
  ba: string;
  driver: string;
  gpsType: 'GPS' | 'SIM' | '';
  gpsDevice: string;
  vehicle: string;
}

const PLACEHOLDERS = [/^search ba$/i, /^search driver$/i, /^select gps device$/i, /^select vehicle( no\.?)?$/i, /^select$/i];

const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
const lower = (t: string) => norm(t).toLowerCase();

/**
 * "DRIVER & VEHICLE" section of the Create Indent form (Select BA, Select Driver, GPS Device Type, Select GPS Device,
 * Select Vehicle). All four lists are searched on the server: only the first 10 records are listed until text is typed,
 * and the list is re-drawn after typing - so an option is only clicked once the typed text has produced the wanted record.
 */
export class CreateIndentAssignmentSection {
  constructor(private readonly page: Page) {}

  /** The ng-multiselect-dropdown that belongs to the label with this exact caption. */
  private control(caption: string): Locator {
    return this.page.locator(`xpath=//label[normalize-space()="${caption}"]/ancestor::*[.//ng-multiselect-dropdown][1]//ng-multiselect-dropdown`).first();
  }

  private async shownIn(caption: string): Promise<string> {
    const text = norm((await this.control(caption).locator('.dropdown-btn').first().innerText().catch(() => '')) ?? '');
    return PLACEHOLDERS.some((p) => p.test(text)) ? '' : text;
  }

  /** Types `search` one character at a time, waits for the record `isWanted` accepts, clicks it and verifies the field shows it. */
  private async pick(caption: string, search: string, isWanted: (optionText: string) => boolean, shouldShow: (shown: string) => boolean): Promise<string> {
    const control = this.control(caption);
    let lastSeen = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
      await waitForLoader(this.page, 30_000);
      const list = control.locator('.dropdown-list').first();
      if (!(await list.isVisible().catch(() => false))) await control.locator('.dropdown-btn').first().click();
      await expect(list, `the "${caption}" list should open`).toBeVisible({ timeout: 10_000 });
      const box = control.locator('input[aria-label="multiselect-search"]').first();
      await box.fill('');
      await box.pressSequentially(search, { delay: 40 });
      const options = control.locator('li.multiselect-item-checkbox, li[role="option"]').filter({ hasText: /\S/ });
      // Poll: the list is re-drawn after typing, so wait until the wanted record is listed (not just "some" record).
      const deadline = Date.now() + 15_000;
      let index = -1;
      while (Date.now() < deadline) {
        const texts = (await options.allInnerTexts().catch(() => [])).map(norm);
        lastSeen = texts.slice(0, 6).join(' | ');
        index = texts.findIndex(isWanted);
        if (index >= 0) break;
        await this.page.waitForTimeout(300);
      }
      if (index < 0) continue;
      const target = options.nth(index);
      await target.scrollIntoViewIfNeeded().catch(() => undefined);
      await target.click({ timeout: 5_000 }).catch(() => undefined);
      await waitForLoader(this.page, 30_000);
      const shown = await this.shownIn(caption);
      if (shouldShow(shown)) {
        // Close a list that stayed open by clicking the section heading (Escape could do more than close the list).
        if (await control.locator('.dropdown-list').first().isVisible().catch(() => false)) {
          await this.page.getByText(/^\s*driver\s*&\s*vehicle\s*$/i).first().click({ timeout: 2_000 }).catch(() => undefined);
        }
        return shown;
      }
    }
    throw new Error(`"${caption}": could not select "${search}". Records listed after typing: ${lastSeen || '(none)'}; the field shows "${await this.shownIn(caption)}"`);
  }

  selectBA(name: string): Promise<string> {
    // "NAME-CODE" / "NAME - CODE", or just "NAME" when the portal lists the BA without a code (Outbound).
    return this.pick('Select BA', name, (t) => lower(t) === lower(name) || lower(t).startsWith(`${lower(name)}-`) || lower(t).startsWith(`${lower(name)} -`), (s) => lower(s).startsWith(lower(name)));
  }

  selectDriver(name: string): Promise<string> {
    return this.pick('Select Driver', name, (t) => lower(t).startsWith(`${lower(name)} -`) || lower(t) === lower(name), (s) => lower(s).startsWith(lower(name)));
  }

  selectVehicle(vehicle: string): Promise<string> {
    return this.pick('Select Vehicle', vehicle, (t) => lower(t) === lower(vehicle), (s) => lower(s) === lower(vehicle));
  }

  selectGpsDevice(device: string): Promise<string> {
    return this.pick('Select GPS Device', device, (t) => lower(t) === lower(device), (s) => lower(s) === lower(device));
  }

  /** Chooses the GPS Device Type card ("GPS" or "SIM Tracking"); the portal selects GPS by default. */
  async chooseGpsType(type: 'GPS' | 'SIM'): Promise<void> {
    const card = this.page.locator('label').filter({ has: this.page.locator('input[name="assignmentGpsType"]') }).filter({ hasText: type === 'GPS' ? /^\s*GPS\s*$/ : /SIM/i }).first();
    await card.click();
    const radio = card.locator('input[name="assignmentGpsType"]');
    await expect(radio, `the "${type === 'GPS' ? 'GPS' : 'SIM Tracking'}" card should be selected`).toBeChecked();
  }

  async read(): Promise<ShownAssignment> {
    const radios = this.page.locator('input[name="assignmentGpsType"]');
    const count = await radios.count();
    let gpsType: 'GPS' | 'SIM' | '' = '';
    for (let i = 0; i < count; i++) {
      if (await radios.nth(i).isChecked().catch(() => false)) {
        const label = norm((await radios.nth(i).locator('xpath=ancestor::label[1]').innerText().catch(() => '')) ?? '');
        gpsType = /sim/i.test(label) ? 'SIM' : 'GPS';
      }
    }
    return {
      ba: await this.shownIn('Select BA'),
      driver: await this.shownIn('Select Driver'),
      gpsType,
      gpsDevice: await this.shownIn('Select GPS Device'),
      vehicle: await this.shownIn('Select Vehicle'),
    };
  }

  /** Is a Vehicle DROPDOWN offered in DRIVER & VEHICLE? (Own Power has none - only an optional free-text "Vehicle No" box.) */
  async vehicleDropdownPresent(): Promise<boolean> {
    // The "Select Vehicle" caption, or a dropdown whose placeholder says "Select Vehicle".
    const dropdown = this.page
      .locator('label')
      .filter({ hasText: /^\s*select\s+vehicle\s*\*?\s*$/i })
      .or(this.page.locator('ng-multiselect-dropdown .dropdown-btn').filter({ hasText: /select\s+vehicle/i }));
    const n = await dropdown.count();
    for (let i = 0; i < n; i++) if (await dropdown.nth(i).isVisible().catch(() => false)) return true;
    return false;
  }

  /** The free-text "Vehicle No" box (Own Power), or null when there is none. Returns its current value. */
  async vehicleTextValue(): Promise<string | null> {
    const box = this.page.getByPlaceholder(/enter vehicle no/i).first();
    if (!(await box.isVisible().catch(() => false))) return null;
    return (await box.inputValue().catch(() => '')).trim();
  }

  /** The red line the portal shows under Next when only one of Driver / Vehicle is selected. */
  validationMessage(): Locator {
    return this.page.getByText(/please select .* or remove the/i).first();
  }
}
