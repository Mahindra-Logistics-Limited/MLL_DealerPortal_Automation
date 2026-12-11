import { expect, type Locator, type Page } from '@playwright/test';
import { OWN_POWER_SERVICE, ULIP_CHECKS, type AssignmentSettings } from '../config/assignment.config';
import { popupImage } from '../utilities/report/ulipView';
import { controlFor, readDropdownValue, selectFromDropdown } from '../utilities/dropdownSelect';
import { waitForLoader, waitForLoadingToFinish } from '../utilities/ui';

/** The values captured from the Assign Driver & BA popup just before Submit Assignment. */
export interface AssignmentSelection {
  trip: string;
  ba: string;
  driver: string;
  gpsType: 'GPS' | 'SIM';
  gpsDevice?: string;
  vehicle: string;
}

export interface UlipOutcome {
  passed: number;
  total: number;
  failures: { name: string; message: string }[];
}

/**
 * LR-level "Assign Driver & BA" popup, ULIP validation popup and the Dispatch button with its hover details.
 * UNVERIFIED against the live portal: nothing here has been run yet. Locators use roles/text; the dropdown markup
 * (utils/dropdownSelect.ts) and the ULIP row/tick detection (readUlip) are the parts most likely to need one fix on first run.
 */
const TEXT_VEHICLE_SERVICE = OWN_POWER_SERVICE;
const VEHICLE_TEXT_LENGTH = 14;

export class AssignDriverBAPage {
  constructor(private readonly page: Page, private readonly cfg: AssignmentSettings) {}

  /** The LR Details table row of the LR (first row when the LR number is unknown). */
  lrRow(lrNumber?: string): Locator {
    const rows = this.page.locator('table').filter({ has: this.page.locator('th', { hasText: /^\s*LR NUMBER\s*$/i }) }).first().locator('tbody tr');
    return lrNumber ? rows.filter({ hasText: lrNumber }).first() : rows.first();
  }

  assignButton(row: Locator): Locator {
    const l = this.cfg.labels.assignButton;
    return row.getByRole('button', { name: l }).or(row.getByRole('link', { name: l })).or(row.getByTitle(l)).or(row.getByText(l)).first();
  }

  dispatchButton(row: Locator): Locator {
    return row.getByRole('button', { name: this.cfg.labels.dispatchButton }).or(row.getByText(this.cfg.labels.dispatchButton)).first();
  }

  popup(): Locator {
    const t = this.cfg.labels.assignButton;
    return this.page.getByRole('dialog').filter({ hasText: t }).or(this.page.locator('.modal.show, .modal-dialog, .cdk-overlay-pane').filter({ hasText: t })).last();
  }

  async open(row: Locator): Promise<Locator> {
    const button = this.assignButton(row);
    await expect(button, 'the Assign Driver & BA button should be shown at the LR level').toBeVisible({ timeout: 30_000 });
    await button.click();
    await waitForLoader(this.page);
    const popup = this.popup();
    await expect(popup, 'the Assign Driver & BA popup should be displayed').toBeVisible({ timeout: 20_000 });
    return popup;
  }

  async selectBA(popup: Locator): Promise<string> {
    const { name, code } = this.cfg.ba;
    return selectFromDropdown(this.page, popup, {
      caption: this.cfg.labels.selectBA,
      terms: [...(code ? [`${name}-${code}`, `${name} - ${code}`] : []), name, ...(code ? [code] : []), name.slice(0, 6)],
      exact: [name, ...(code ? [`${name}-${code}`, `${name} - ${code}`, `${name} (${code})`] : [])],
      mustContain: code ? [name, code] : [name],
      startsWith: [`${name}-`, `${name} -`], // "DURGA LOGISTICS-1000.." must not match "SHREE DURGA LOGISTICS-1000.."
    });
  }

  async selectDriver(popup: Locator): Promise<string> {
    const { name, mobile } = this.cfg.driver;
    return selectFromDropdown(this.page, popup, {
      caption: this.cfg.labels.selectDriver,
      terms: [name, mobile, name.slice(0, 5)],
      exact: [name, `${name} (${mobile})`, `${name}-${mobile}`, `${name} - ${mobile}`],
      modes: ['type', 'paste'], // full text typed one character at a time first
      startsWith: [`${name} -`, `${name} (`], // the portal lists "name - mobile" (mobile without the 91 prefix)
      mustContain: [name],
    });
  }

  /** Both radios exist; GPS is the portal default. Selecting SIM must make the GPS Device selection unnecessary. */
  async selectGpsDeviceType(popup: Locator): Promise<void> {
    // Inspected on the real popup: <label class="adba-radio-card"><input type="radio" name="gpsDeviceType" value="GPS">GPS</label>
    const type = this.cfg.gps.deviceType;
    const radio = popup.locator(`input[type="radio"][name="gpsDeviceType"][value="${type}"]`).first();
    const card = popup.locator('label.adba-radio-card').filter({ hasText: type }).first();
    await expect(card, `the "${type}" option should be present under GPS Device Type`).toBeVisible({ timeout: 10_000 });
    if (!(await radio.isChecked())) await card.click(); // the radio input itself is visually hidden; its card is the click target
    await expect(radio, `"${type}" should be selected`).toBeChecked();
  }

  /** GPS: the GPS Device dropdown must be there and MMI26169 is selected. SIM: the dropdown must disappear and nothing is selected. */
  async selectGpsDevice(popup: Locator): Promise<string | undefined> {
    const control = controlFor(popup, this.cfg.labels.selectGpsDevice);
    if (this.cfg.gps.deviceType === 'SIM') {
      await expect(control, 'SIM is selected, so the GPS Device dropdown should disappear').toBeHidden({ timeout: 10_000 });
      return undefined;
    }
    return selectFromDropdown(this.page, popup, {
      caption: this.cfg.labels.selectGpsDevice,
      terms: [this.cfg.gps.deviceName, this.cfg.gps.deviceName.slice(0, 5)],
      exact: [this.cfg.gps.deviceName],
      mustContain: [this.cfg.gps.deviceName],
    });
  }

  /**
   * Vehicle is a dropdown on some portals and a free-text box on others (Outbound). A dropdown -> the configured vehicle is
   * selected; a text box -> the configured prefix (TC) plus random digits is typed. Returns the value that was used.
   */
  async selectVehicle(popup: Locator, service = ''): Promise<string> {
    const dropdown = controlFor(popup, this.cfg.labels.selectVehicle);
    // Rule: service "Own Power-SURFACE" -> Vehicle No is a text box (TC + random text); any other service -> a dropdown searched from config.
    const textBox = service.trim().toLowerCase() === TEXT_VEHICLE_SERVICE.toLowerCase();
    if (!textBox) {
      if (!(await dropdown.isVisible({ timeout: 10_000 }).catch(() => false))) {
        throw new Error(`Vehicle: service "${service}" should show a "${this.cfg.labels.selectVehicle}" dropdown, but none was found`);
      }
      return selectFromDropdown(this.page, popup, {
        caption: this.cfg.labels.selectVehicle,
        terms: [this.cfg.vehicle, this.cfg.vehicle.slice(0, 6)],
        exact: [this.cfg.vehicle],
        mustContain: [this.cfg.vehicle],
        modes: ['type', 'paste'], // full text typed one character at a time first
      });
    }
    const box = popup.locator('input[placeholder*="vehicle" i]:visible, input[formcontrolname*="vehicle" i]:visible, input[name*="vehicle" i]:visible').first();
    await box.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
    if (!(await box.isVisible().catch(() => false))) {
      const seen = ((await popup.innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(0, 300);
      throw new Error(`Vehicle: neither a "${this.cfg.labels.selectVehicle}" dropdown nor a vehicle text box was found. The popup shows: "${seen}"`);
    }
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789';
    const rest = Array.from({ length: Math.max(0, VEHICLE_TEXT_LENGTH - this.cfg.vehicleTextPrefix.length) }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    const value = `${this.cfg.vehicleTextPrefix}${rest}`; // 14 characters in total, starting with TC
    await box.fill(value);
    await expect(box, `the vehicle box should show ${value}`).toHaveValue(value);
    return value;
  }

  /**
   * Reads what the popup shows right now (after every field is filled, before Submit): trip number, BA, driver, GPS/SIM,
   * GPS device and vehicle. These captured values are what is validated later, trip-wise.
   */
  async readSelections(popup: Locator): Promise<AssignmentSelection> {
    const trip = /Trip:\s*(\S+)/i.exec(await popup.innerText())?.[1] ?? '';
    const sim = await popup.locator('input[type="radio"][name="gpsDeviceType"][value="SIM"]').isChecked().catch(() => false);
    const gpsType: 'GPS' | 'SIM' = sim ? 'SIM' : 'GPS';
    const vehicleDropdown = controlFor(popup, this.cfg.labels.selectVehicle);
    const vehicle = (await vehicleDropdown.isVisible().catch(() => false))
      ? await readDropdownValue(popup, this.cfg.labels.selectVehicle)
      : await popup.locator('input[type="text"], input:not([type])').last().inputValue().catch(() => '');
    return {
      trip,
      ba: await readDropdownValue(popup, this.cfg.labels.selectBA),
      driver: await readDropdownValue(popup, this.cfg.labels.selectDriver),
      gpsType,
      gpsDevice: gpsType === 'GPS' ? await readDropdownValue(popup, this.cfg.labels.selectGpsDevice) : undefined,
      vehicle,
    };
  }

  /** Clicks Submit Assignment (the caller has validated every selection first). */
  async submit(popup: Locator): Promise<void> {
    const submit = popup.getByRole('button', { name: this.cfg.labels.submit }).first();
    await expect(submit, 'Submit Assignment should be enabled once all mandatory fields are selected').toBeEnabled();
    await submit.click();
  }

  /** The ULIP popup: waits for its result (the check can take a while), reads each of the 12 checks. */
  async readUlip(wanted: readonly string[] | 'any' = ULIP_CHECKS): Promise<{ popup: Locator; outcome: UlipOutcome; headline: string; checks: readonly string[]; image?: string }> {
    const popup = this.page.getByRole('dialog').filter({ hasText: /ULIP/i }).or(this.page.locator('.modal.show, .swal2-popup, .cdk-overlay-pane').filter({ hasText: /ULIP/i })).last();
    await expect(popup, 'the ULIP Validation popup should be displayed after Submit Assignment').toBeVisible({ timeout: 120_000 });
    await waitForLoader(this.page);
    const headline = ((await popup.innerText()).replace(/\s+/g, ' ').trim()).slice(0, 300);
    const image = await popupImage(popup); // the popup as shown, for the report's "View ULIP checks" link
    // 'any' (Outbound): no fixed list - whatever checks the popup lists (at least one) must all be green.
    const checks: readonly string[] = wanted === 'any'
      ? (await popup.innerText()).split(/\r?\n/).map((l) => l.replace(/^[\s\u2713\u2714\u2705]+/, '').trim())
          .filter((l) => l && !/ulip|checks?\s+passed|validation|^ok$|^close$|^\W*$/i.test(l))
      : wanted;
    const failures: { name: string; message: string }[] = [];
    if (wanted === 'any' && checks.length === 0) failures.push({ name: 'ULIP checks', message: 'no ULIP check is listed in the popup (at least 1 is expected)' });
    let passed = 0;
    for (const name of checks) {
      // Case-insensitive whole-text match (the portal writes "Registration Certificate insurance" with a small i).
      const label = popup.getByText(name, { exact: true }).or(popup.locator('*', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).last()).first();
      if (!(await label.isVisible().catch(() => false))) {
        failures.push({ name, message: 'check is not displayed' });
        continue;
      }
      // Walk up from the label to the row that also holds the tick/cross; judge by icon class/text of that row.
      const verdict = await label.evaluate((el, ctx) => {
        let node: HTMLElement | null = el as HTMLElement;
        for (let i = 0; i < 4 && node; i++, node = node.parentElement) {
          // Never judge an area that also holds ANOTHER check (that would mix their icons).
          const lines = (node.innerText || '').split(/\r?\n/).map((l) => l.trim().toLowerCase());
          if (ctx.others.some((o) => lines.includes(o))) break;
          const html = node.outerHTML.toLowerCase();
          const text = (node.innerText || '').toLowerCase();
          const bad = /fail|error|danger|cancel|cross|✗|✕|✘|❌|invalid|expired/.test(html.replace(/<[^>]*aria-hidden[^>]*>/g, '')) || /✗|✕|✘|❌|invalid|expired|failed/.test(text);
          const good = /success|check_circle|done|check|pass|✓|✔|✅|valid/.test(html) || /✓|✔|✅|check_circle|valid|passed/.test(text);
          if (bad) return { state: 'fail', text: (node.innerText || '').trim().slice(0, 160) };
          if (good) return { state: 'pass', text: '' };
        }
        return { state: 'unknown', text: (el.parentElement?.outerHTML ?? '').slice(0, 160) };
      }, { others: checks.filter((o) => o !== name).map((o) => o.toLowerCase()) });
      if (verdict.state === 'pass') passed++;
      else failures.push({ name, message: verdict.state === 'fail' ? verdict.text || 'check failed' : `no success tick found next to the check (${verdict.text})` });
    }
    return { popup, outcome: { passed, total: checks.length, failures }, headline, checks, image };
  }

  async confirmUlip(popup: Locator): Promise<void> {
    await popup.getByRole('button', { name: /^\s*ok\s*$/i }).first().click();
    await waitForLoadingToFinish(this.page);
  }

  /** After OK: Assign button gone, Dispatch shown. Returns false/true per check as a list of problems (empty = fine). */
  async dispatchProblems(row: Locator): Promise<string[]> {
    const problems: string[] = [];
    try {
      await expect(this.dispatchButton(row), 'Dispatch button should replace Assign Driver & BA').toBeVisible({ timeout: 30_000 });
    } catch {
      problems.push('Dispatch button is not displayed');
    }
    if (await this.assignButton(row).isVisible().catch(() => false)) problems.push('Assign Driver & BA button is still displayed');
    return problems;
  }

  /**
   * Clicks Dispatch, waits for the loader to finish, then (button now "In Progress") refreshes the page every 10 s until the
   * button reads "Dispatched". Returns the seconds the dispatch took; throws when it is not Dispatched within maxMinutes.
   */
  async dispatchTrip(row: Locator, maxMinutes: number, onPoll: (msg: string) => void): Promise<number> {
    const started = Date.now();
    await this.page.keyboard.press('Escape').catch(() => undefined); // close the assignment-details panel the hover step may have left open
    await this.page.mouse.move(0, 0);
    const btn = this.dispatchButton(row); // same lookup the earlier Dispatch checks use (role, then text)
    await expect(btn, 'the Dispatch button should be shown before dispatching').toBeVisible({ timeout: 30_000 });
    const toastText = async () => ((await this.page.locator('.toast, .toast-message, .toast-error, [role="alert"], .swal2-popup, .mat-mdc-snack-bar-container').allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ').trim());
    // What the dispatch API answered (the portal shows no message when it rejects the call).
    const apiAnswers: string[] = [];
    const onResponse = async (r: import('@playwright/test').Response) => {
      if (!/dispatchLr/i.test(r.url())) return;
      const body = ((await r.text().catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(0, 400);
      apiAnswers.push(`HTTP ${r.status()} ${body}`);
    };
    this.page.on('response', onResponse);
    const apiSaid = () => (apiAnswers.length ? ` Dispatch API answered: ${apiAnswers.slice(-1)[0]}` : '');
    const clickDispatch = async () => {
      await btn.click();
      await waitForLoader(this.page, 60_000); // the loader plays for some time after the click
      await waitForLoadingToFinish(this.page, 60_000).catch(() => undefined);
      await this.page.waitForTimeout(3_000); // let the button text change before judging the click
    };
    await clickDispatch();
    let clicks = 1;
    // The button reads e.g. "check_circle Dispatched" (icon text + label), so match the word in the row, not the whole text.
    const inProgress = row.getByText(/in\s*progress/i).first();
    const deadline = Date.now() + maxMinutes * 60_000;
    let last = '';
    for (let n = 1; ; n++) {
      // innerText holds only what is visible on screen (a hidden element with the same word cannot fool it).
      last = ((await row.innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
      if (/dispatched/i.test(last)) return Math.round((Date.now() - started) / 1000);
      // The click was rejected (the row still offers Dispatch and is neither In Progress nor Dispatched): say why, and click again (max 3 clicks).
      if (!(await inProgress.isVisible().catch(() => false)) && (await btn.isVisible().catch(() => false))) {
        const why = await toastText();
        onPoll(`Dispatch click ${clicks}/3 did not start the dispatch${why ? ` - portal says: "${why}"` : ''}.${apiSaid()}`);
        if (clicks >= 3) throw new Error(`The portal did not start the dispatch after 3 clicks${why ? `: "${why}"` : ' (no message shown on screen)'}.${apiSaid()}`);
        await this.page.waitForTimeout(5_000);
        clicks++;
        await clickDispatch();
        continue;
      }
      const state = (await inProgress.isVisible().catch(() => false)) ? 'In Progress' : `not yet In Progress (row: "${last.slice(0, 120)}")`;
      if (Date.now() >= deadline) throw new Error(`Trip was not Dispatched within ${maxMinutes} minute(s); last state: ${state}`);
      onPoll(`${state} - refreshing in 10 s (refresh ${n})`);
      await this.page.waitForTimeout(10_000);
      await this.page.reload({ waitUntil: 'domcontentloaded' });
      await waitForLoader(this.page, 60_000);
    }
  }

  /**
   * Hovers the Dispatch button and the elements beside it until a tooltip with "Vehicle No" appears; returns its lines
   * as label -> value (BA, Vehicle No, Driver, GPS Device).
   */
  async readHoverDetails(row: Locator): Promise<Record<string, string>> {
    // Inspected: <button class="btn-info-icon" title="View Assigned Driver / Vehicle / BA / GPS Details"> sits beside Dispatch.
    const tip = this.page.locator('[role="tooltip"], [class*="tooltip"], [class*="popover"], [class*="overlay-pane"], mat-dialog-container, .modal.show').filter({ hasText: /vehicle\s*no/i }).last();
    const dispatch = this.dispatchButton(row);
    const info = row.locator('button.btn-info-icon, button[title*="Assigned" i]').first();
    const targets: Locator[] = [info, dispatch.locator('xpath=preceding-sibling::*').last(), dispatch];
    let shown = false;
    for (const target of targets) {
      if (!(await target.isVisible().catch(() => false))) continue;
      await target.hover({ timeout: 5_000 }).catch(() => undefined);
      shown = await tip.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false);
      if (!shown && target === info) {
        await target.click({ timeout: 5_000 }).catch(() => undefined); // the portal may open the details on click instead of hover
        shown = await tip.waitFor({ state: 'visible', timeout: 4_000 }).then(() => true, () => false);
      }
      if (shown) break;
    }
    if (!shown) {
      const near = ((await row.locator('xpath=ancestor::table[1]/..').innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(0, 300);
      throw new Error(`the assignment details (BA, Vehicle No, Driver, GPS Device) did not appear when hovering the info icon beside the Dispatch button. Nearby text: "${near}"`);
    }
    const lines = (await tip.innerText()).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const known = ['BA', 'Vehicle No', 'Driver', 'GPS Device'];
    const result: Record<string, string> = {};
    for (let i = 0; i < lines.length; i++) {
      const inline = /^(BA|Vehicle No|Driver|GPS Device)\s*[:\-]?\s*(.*)$/i.exec(lines[i]);
      if (!inline) continue;
      const key = known.find((k) => k.toLowerCase() === inline[1].toLowerCase())!;
      result[key] = inline[2] || (lines[i + 1] && !known.some((k) => k.toLowerCase() === lines[i + 1].toLowerCase()) ? lines[i + 1] : '');
    }
    return result;
  }
}
