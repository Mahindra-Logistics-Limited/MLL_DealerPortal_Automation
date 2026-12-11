import { expect, type Locator, type Page } from '@playwright/test';
import type { ScenarioContext } from '../../fixtures/auth.fixture';
import { CreateIndentPage } from '../CreateIndentPage';
import { IndentPage } from '../IndentPage';
import { IndentPreviewPage } from '../IndentPreviewPage';
import { IndentSearchPage } from '../IndentSearchPage';
import { ViewLRDetailsPage } from '../ViewLRDetailsPage';
import type { PreviewField, Role, StepName } from '../types/dealer.types';
import { ValidationCollector } from '../../utilities/assertions';
import { computePickup, parseDisplayedDateTime, shiftMinutes, todayIso } from '../../utilities/dateTimeUtils';
import { isPending, requireValue } from '../../utilities/pending';
import { dismissCookieBanner, waitForLoader, waitForLoadingToFinish } from '../../utilities/ui';

/**
 * Business steps of the indent scenario. Each public step is small and independent; the ORDER in which they run
 * comes from `config.sequence` (see utils/sequence.ts), not from this file.
 * Shared state (Reference Number, Indent ID) lives in `scenario.data`, created once per test.
 */
export class IndentFlow {
  private lrArea?: Locator;

  private readonly s: ScenarioContext;

  /**
   * `actor` is the role that performs the whole flow (login, create, validate, submit, search, LR details). Customer is the
   * default; Operations Manager runs the same steps with its own login, its own new indent and its own data.
   */
  constructor(s: ScenarioContext, private readonly actor: Role = 'customer') {
    this.s =
      actor === 'customer'
        ? s
        : Object.create(s, {
            data: { get: () => s.dataFor(actor) },
            publishIdentifiers: { value: () => s.publishIdentifiers(actor) },
          });
  }

  private get page(): Page {
    return this.s.roles.get(this.actor).page;
  }

  /** Step name -> implementation. Used by runSequence. */
  handlers(): Record<StepName, () => Promise<void>> {
    return {
      customerLogin: () => this.customerLogin(),
      createIndent: () => this.createIndent(),
      validatePreview: () => this.validatePreview(),
      submitIndent: () => this.submitIndent(),
      validateNotification: () => this.validateNotification(),
      searchIndent: () => this.searchIndent(),
      validateIndentTable: () => this.validateIndentTable(),
      openViewLrDetails: () => this.openViewLrDetails(),
      validateLrDetails: () => this.validateLrDetails(),
      verifyAsOperationsManager: () => this.verifyAsRole('operationsManager'),
    };
  }

  // ---------- Customer ----------

  async customerLogin(): Promise<void> {
    await this.s.roles.open(this.actor, this.s.config.roles[this.actor]);
  }

  async createIndent(): Promise<void> {
    const { config, data, log } = this.s;
    const page = this.page;
    const menuPath = requireValue(config.roles[this.actor].menuPath, `roles.${this.actor}.menuPath`);

    // Pickup is computed now, as late as possible, so "at least 5 minutes ahead" is still true when Save is pressed.
    const pickup = computePickup(new Date(), data.timezone, config.schedule.pickupLeadMinutes);
    data.pickupDate = pickup.date;
    data.pickupTime = pickup.time;
    data.pickupIsoDate = pickup.isoDate;
    data.pickupTime24 = pickup.time24;
    data.createdIsoDate = todayIso(new Date(), data.timezone);

    log.info(this.actor, `Creating ${data.movementType} ${data.type} Indent`);
    log.pass(this.actor, `Reference Number generated: ${data.referenceNumber}`);
    log.pass(this.actor, `Pickup generated (${data.timezone}): ${pickup.date} ${pickup.time}`);

    await new IndentPage(page).openMenu(menuPath);
    const form = new CreateIndentPage(page);
    await form.fillIndentDetails(data, this.s.config.suite === 'outbound'); // Outbound searches the Customer and Vehicle Type lists
    await form.clickNext(data.customer);
    await form.fillConsignorConsigneeAndPickup(data, this.s.config.suite !== 'inbound', this.s.config.suite === 'mll' ? 'code' : 'text', this.s.config.suite === 'outbound' ? 'codeExact' : undefined); // MLL / Outbound search the lists; Inbound is unchanged
    await form.save();
  }

  async validatePreview(): Promise<void> {
    const { config, data, log } = this.s;
    const preview = new IndentPreviewPage(this.page);
    await preview.waitUntilVisible();

    const labels = config.labels.preview;
    if (config.skipPreviewComparison) {
      // Only the Indent ID is read (the search steps need it); nothing is compared and the customer section stays closed.
      const idText = (await preview.read([labels.indentId]))[labels.indentId] ?? '';
      const id = /\d+/.exec(idText)?.[0];
      if (!id) throw new Error(`Indent ID could not be read from the Indent Preview (shown: "${idText}")`);
      data.indentId = id;
      console.log(`INDENT ID: ${id}  REFERENCE NUMBER: ${data.referenceNumber}`);
      log.pass(this.actor, `Indent ID captured: ${id}`);
      log.warn(this.actor, 'Indent Preview comparison skipped (skipPreviewComparison=true in the suite config) - NOT VALIDATED');
      await this.s.publishIdentifiers();
      return;
    }

    // The customer section is collapsed in the popup; open it so consignor, consignee and pickup are on screen to be read.
    await preview.expandCustomer(data.customer, config.labels.preview.consignor);
    const captions = Object.values(labels);
    const shown = await preview.read(captions);
    const at = (f: PreviewField) => shown[labels[f]];

    const idText = at('indentId') ?? '';
    const indentId = /\d+/.exec(idText)?.[0];
    if (!indentId) throw new Error(`Indent ID could not be read from the Indent Preview (shown: "${idText}")`);
    data.indentId = indentId;
    console.log(`INDENT ID: ${indentId}  REFERENCE NUMBER: ${data.referenceNumber}`);
    log.pass(this.actor, `Indent ID captured: ${indentId}`);
    await this.s.publishIdentifiers();

    const v = new ValidationCollector(log, this.actor, 'Indent Preview');
    this.validateIndentFields(v, at, labels, indentId);
    v.assertNoFailures();
    log.pass(this.actor, 'Preview validation completed');
  }

  private submitNotice?: string;

  async submitIndent(): Promise<void> {
    const preview = new IndentPreviewPage(this.page);
    // Clicks Submit again if the API times out. Outbound also accepts any "... successfully" message and remembers it,
    // because the toast can sit behind the portal's loader and be gone by the time the notification step looks for it.
    const outbound = this.s.config.suite === 'outbound';
    await preview.submit(requireValue(this.s.config.expected.successMessage, 'expected.successMessage'), 3, outbound);
    this.submitNotice = preview.lastSuccessMessage;
    await waitForLoadingToFinish(this.page);
    this.s.log.info(this.actor, 'Indent submitted');
  }

  async validateNotification(): Promise<void> {
    const expected = requireValue(this.s.config.expected.successMessage, 'expected.successMessage');
    const message = this.page.getByText(expected, { exact: false }).first();
    // Look for the toast, and look once more after the loader is gone. If it still is not there, do not stop the flow:
    // the toast can play behind the portal's loader and vanish, and the Indent Status ("Submitted") in the indent table,
    // checked next, is the real proof of the submit.
    const seen = async (timeout: number) => message.waitFor({ state: 'visible', timeout }).then(() => true, () => false);
    if (this.submitNotice) {
      this.s.log.pass(this.actor, `Notification was shown while submitting: ${this.submitNotice}`, expected, this.submitNotice);
      return;
    }
    let found = await seen(3_000);
    if (!found) {
      console.warn(`[notification] "${expected}" not seen yet - checking again`);
      await waitForLoader(this.page);
      found = await seen(3_000);
    }
    if (!found) {
      if (this.submitNotice) {
        this.s.log.pass(this.actor, `Notification was shown while submitting: ${this.submitNotice}`, expected, this.submitNotice);
      } else {
        this.s.log.warn(this.actor, `Notification "${expected}" was not caught on screen (it can play behind the loader) - the Indent Status in the table is validated next`);
        console.warn(`[notification] "${expected}" not caught on screen - continuing to the indent search and table validation`);
      }
      return;
    }
    const actual = ((await message.innerText({ timeout: 5_000 }).catch(() => expected)) ?? '').replace(/\s+/g, ' ').trim(); // the toast may vanish right after it was seen
    expect(actual.toLowerCase(), 'notification text (case ignored)').toContain(expected.replace(/\s+/g, ' ').trim().toLowerCase());
    this.s.log.pass(this.actor, `Notification shown: ${expected}`, expected, actual);

    // Success state through semantics rather than colour, when the portal provides them.
    const semantic = this.page.getByRole('alert').or(this.page.getByRole('status')).filter({ hasText: expected });
    if ((await semantic.count()) > 0) this.s.log.pass(this.actor, 'Notification exposes role alert/status');
    else this.s.log.warn(this.actor, 'Notification has no alert/status role; success verified by its text only');
  }

  async searchIndent(): Promise<void> {
    await this.searchOn(this.page, this.actor);
  }

  async validateIndentTable(): Promise<void> {
    const { config, data, log } = this.s;
    const search = new IndentSearchPage(this.page);
    const row = await search.singleRowFor(this.indentId());
    const cols = config.labels.table;
    const shown = await search.readRow(row, Object.values(cols));

    // Nothing else in the row is worth checking unless the indent was actually submitted.
    const expectedStatus = requireValue(config.expected.indentStatus, 'expected.indentStatus');
    const actualStatus = shown[cols.indentStatus] ?? '(Indent Status column not found)';
    if (actualStatus.trim().toLowerCase() !== expectedStatus.trim().toLowerCase()) {
      const message = `Indent is not submitted: Indent ${this.indentId()} shows Indent Status "${actualStatus}" in the table (expected "${expectedStatus}")`;
      log.fail(this.actor, message, expectedStatus, actualStatus);
      throw new Error(message);
    }

    const v = new ValidationCollector(log, this.actor, 'Indent table');
    v.text('Indent ID', this.indentId(), shown[cols.indentId]);
    v.text('Indent Type', requireValue(config.expected.indentType, 'expected.indentType'), shown[cols.indentType]);
    const created = parseDisplayedDateTime(shown[cols.createdDate] ?? '');
    v.custom('Created Date', data.createdIsoDate ?? '', created.isoDate ?? `(unreadable: "${shown[cols.createdDate] ?? ''}")`, created.isoDate === data.createdIsoDate, 'date part only, application timezone');
    v.text('Indent Status', requireValue(config.expected.indentStatus, 'expected.indentStatus'), shown[cols.indentStatus]);
    v.assertNoFailures();
  }

  async openViewLrDetails(): Promise<void> {
    const search = new IndentSearchPage(this.page);
    const row = await search.singleRowFor(this.indentId());
    const lr = new ViewLRDetailsPage(this.page);
    await lr.openFor(row);
    this.lrArea = await lr.waitUntilLoaded(this.indentId(), this.s.data.referenceNumber);
  }

  async validateLrDetails(): Promise<void> {
    await this.validateLrOn(this.page, this.actor, this.lrArea);
  }

  // ---------- Other roles: same indent, never a new one ----------

  async verifyAsRole(role: Exclude<Role, 'customer'>): Promise<void> {
    const { config, log } = this.s;
    const label = 'Operations Manager';
    this.indentId(); // fails early if no indent exists yet

    await this.s.roles.close('customer'); // end the Customer session; each role gets its own context
    const navigation = config.roles[role];
    const session = await this.s.roles.open(role, navigation);

    if (isPending(navigation.menuPath)) {
      throw new Error(`${label} cannot reach the indent list: roles.${role}.menuPath is PENDING in config/${config.suite}.config.ts. Supply the menu captions.`);
    }
    // Operations Manager: accept the cookie bar (it can appear a moment after the page loads), open the Indent list, accept again.
    await dismissCookieBanner(session.page);
    await new IndentPage(session.page).openMenu(navigation.menuPath);
    await dismissCookieBanner(session.page);
    await this.searchOn(session.page, role);
    const row = await new IndentSearchPage(session.page).singleRowFor(this.indentId());
    const lr = new ViewLRDetailsPage(session.page);
    await lr.openFor(row);
    const area = await lr.waitUntilLoaded(this.indentId(), this.s.data.referenceNumber);
    await this.validateLrOn(session.page, role, area);
    log.pass(role, `${label} verification completed`);
    await this.s.roles.close(role);
  }

  // ---------- shared pieces ----------

  private indentId(): string {
    const id = this.s.data.indentId;
    if (!id) throw new Error('No Indent ID has been captured yet. The Preview step must run before this step.');
    return id;
  }

  private async searchOn(page: Page, role: Role): Promise<void> {
    const id = this.indentId();
    this.s.log.info(role, `Searching Indent ID ${id}`);
    const search = new IndentSearchPage(page);
    await search.searchUntilListed(id); // searches again if the row is not listed; on failure reports the server's error
    this.s.log.pass(role, `Search returned Indent ${id}`);
  }

  /** Fields shared by the preview and the LR details screens. */
  private validateIndentFields(
    v: ValidationCollector,
    at: (f: PreviewField) => string | undefined,
    labels: Record<PreviewField, string>,
    indentId: string,
  ): void {
    const { data, config } = this.s;
    v.text(labels.indentId, indentId, at('indentId')?.match(/\d+/)?.[0]);
    v.text(labels.type, data.type, at('type'));
    v.text(labels.movementType, data.movementType, at('movementType'));
    v.text(labels.referenceNumber, data.referenceNumber, at('referenceNumber'));
    // Outbound / MLL: the screen may show the customer with its code ("NAME (CODE)"), so a partial match is enough there.
    if (config.suite === 'inbound') v.text(labels.customer, data.customer, at('customer'));
    else v.partialText(labels.customer, data.customer, at('customer'));
    v.text(labels.service, data.service, at('service'));
    v.text(labels.vehicleType, data.vehicleType, at('vehicleType'));
    v.text(labels.vehicleCount, String(data.vehicleCount), at('vehicleCount'));
    v.boolean(labels.returnable, data.returnable, at('returnable'));
    v.boolean(labels.dedicated, data.dedicated, at('dedicated'));
    v.text(labels.consignor, data.consignor, at('consignor'));
    v.text(labels.consignee, data.consignee, at('consignee'));

    // Pickup: compare the underlying date/time, not the display string (the screen may use 01-Oct-2026, 10:04 PM).
    const dateShown = at('pickupDate') ?? '';
    const timeShown = at('pickupTime') ?? '';
    const parsed = parseDisplayedDateTime(`${dateShown} ${timeShown}`);
    const expected = shiftMinutes(data.pickupIsoDate!, data.pickupTime24!, config.schedule.previewTimeOffsetMinutes);
    // Shown as e.g. "30-Oct-2026, 03:35 PM"; converted to yyyy-MM-dd and HH:mm (24h) so it can be compared with what was entered.
    const raw = `shown "${(dateShown === timeShown ? dateShown : `${dateShown} ${timeShown}`).trim()}"`;
    v.custom(labels.pickupDate, `${expected.isoDate} (entered ${data.pickupDate})`, parsed.isoDate ? `${parsed.isoDate} (${raw})` : `(unreadable: ${raw})`, parsed.isoDate === expected.isoDate);
    v.custom(labels.pickupTime, `${expected.time24} (entered ${data.pickupTime})`, parsed.time24 ? `${parsed.time24} (${raw})` : `(unreadable: ${raw})`, parsed.time24 === expected.time24);
  }

  private async validateLrOn(page: Page, role: Role, area?: Locator): Promise<void> {
    const { config, log, data } = this.s;
    const lr = new ViewLRDetailsPage(page);
    const target = area ?? (await lr.waitUntilLoaded(this.indentId(), data.referenceNumber));
    const labels = config.labels.lr;
    const conditionLabels = config.lrDetails.conditions.map((c) => c.label).filter((l) => !isPending(l)) as string[];
    const shown = await lr.read(target, [...new Set([...Object.values(labels), ...conditionLabels])]);
    const at = (f: PreviewField) => shown[labels[f]];

    const v = new ValidationCollector(log, role, 'LR details');
    this.validateIndentFields(v, at, labels, this.indentId());

    for (const c of config.lrDetails.conditions) {
      if (isPending(c.label) || isPending(c.expected)) {
        v.notConfigured(c.name, 'field caption/expected value not supplied for this suite');
      } else {
        v.text(c.name, c.expected, shown[c.label]);
      }
    }
    log.info(role, `LR details checked: ${v.results.filter((r) => r.status === 'PASS').length} passed, ${v.warnings.length} not validated (not configured)`);

    // After the validation has run: capture LR Number and Trip Number for this Indent ID. This happens before a validation
    // failure is thrown, so the numbers are still logged and reported when a field mismatched.
    let captureError: Error | undefined;
    try {
      await this.captureLrAndTrip(lr, role);
    } catch (e) {
      captureError = e as Error;
      log.fail(role, `LR Number / Trip Number could not be captured: ${captureError.message.split('\n')[0]}`);
    }
    v.assertNoFailures();
    if (captureError) throw captureError;
    log.pass(role, 'LR details validation completed');
  }

  /** Reads the LR Number and Trip Number of the indent, keeps them in the scenario data and prints them in console, log and report. */
  private async captureLrAndTrip(lr: ViewLRDetailsPage, role: Role): Promise<void> {
    const { data, log } = this.s;
    const ids = await lr.readLrAndTrip();
    const line = `Indent ${this.indentId()}  LR NUMBER: ${ids.lrNumber}  TRIP NUMBER: ${ids.tripNumber}`;
    if (!data.lrNumber) {
      data.lrNumber = ids.lrNumber;
      data.tripNumber = ids.tripNumber;
      log.pass(role, `LR Number captured for Indent ${this.indentId()}: ${ids.lrNumber}`);
      log.pass(role, `Trip Number captured for Indent ${this.indentId()}: ${ids.tripNumber}`);
      await this.s.publishIdentifiers(); // annotations (HTML report) + scenario-data.json attachment
    } else {
      const same = data.lrNumber === ids.lrNumber && data.tripNumber === ids.tripNumber;
      log.info(role, `${role} sees LR ${ids.lrNumber}, Trip ${ids.tripNumber} (${same ? 'same as captured' : `DIFFERENT from captured LR ${data.lrNumber}, Trip ${data.tripNumber}`})`);
    }
    console.log(line);
  }
}
