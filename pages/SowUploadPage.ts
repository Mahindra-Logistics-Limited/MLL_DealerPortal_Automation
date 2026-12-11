import * as fs from 'node:fs';
import type { Download, Locator, Page } from '@playwright/test';
import { sowUploadConfig, type SowUploadConfig } from '../config/sowUpload.config';
import { dismissCookieBanner, waitForLoadingToFinish } from '../utilities/ui';

/** Opens a SOW screen by its side-menu link (the "SOW" group is expanded first), else by its address. */
export async function openSowScreen(page: Page, path: string): Promise<void> {
  await waitForLoadingToFinish(page);
  await dismissCookieBanner(page, false);
  if (new URL(page.url()).pathname.replace(/\/+$/, '').toLowerCase() === path.toLowerCase()) return;
  const link = page.locator(`a[href$="${path}"]`).first();
  if (!(await link.isVisible().catch(() => false))) {
    await page.getByText(/^\W*SOW\W*$/).filter({ visible: true }).first().click({ timeout: 5_000 }).catch(() => undefined);
    await link.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
  }
  let clicked = (await link.isVisible().catch(() => false)) && (await link.click({ timeout: 5_000 }).then(() => true, () => false));
  if (!clicked && (await link.count())) clicked = await link.dispatchEvent('click').then(() => true, () => false);
  if (clicked) await page.waitForURL(new RegExp(`${path}/?(\\?.*)?$`), { timeout: 15_000 }).catch(() => (clicked = false));
  if (!clicked) await page.goto(new URL(path, page.url()).href);
  await waitForLoadingToFinish(page);
}

export interface UploadResult {
  /** Text the portal showed after the upload (toast / alert / dialog), '' when none. */
  message: string;
  /** Numbers in that text: "3 SOWs created", "18 rows with errors" (undefined when the text has none). */
  created?: number;
  failed?: number;
  /** The errors file downloaded right after the upload, saved under `saveDir`. */
  errorsFile?: string;
  errorsFileName?: string;
  /** Seconds from the upload click to the download. */
  downloadSec?: number;
  /** Where the upload control was found. */
  where: string;
  /** The file input's accept attribute (".xlsx"). */
  accept: string;
}

/**
 * I2679 - SOW bulk upload screen (BA). UNVERIFIED: the upload is not live in QA (2026-12-09). The control is looked for
 * on each configured path (default SOW > Reports, then SOW List): an "Upload" button opening a dialog, or a file input.
 */
export class SowUploadPage {
  constructor(
    readonly page: Page,
    private readonly cfg: SowUploadConfig = sowUploadConfig,
  ) {}

  private fileInput(): Locator {
    return this.page.locator('input[type="file"]').first();
  }

  /** Opens the screen that has the upload control; returns its path. */
  async open(): Promise<string> {
    for (const path of this.cfg.upload.paths) {
      await openSowScreen(this.page, path);
      if (await this.ready()) return path;
    }
    throw new Error(`No SOW upload control found on ${this.cfg.upload.paths.join(', ')} (an "Upload" button or a file input)`);
  }

  private async ready(): Promise<boolean> {
    if (await this.fileInput().count()) return true;
    const btn = this.page.getByRole('button', { name: this.cfg.upload.openButton }).or(this.page.getByRole('link', { name: this.cfg.upload.openButton })).first();
    return btn.isVisible().catch(() => false);
  }

  /** "Download template" button, when the screen has one: the downloaded file. */
  async downloadTemplate(saveTo: string): Promise<string | undefined> {
    await this.openDialog();
    const btn = this.page.getByRole('button', { name: this.cfg.upload.templateButton }).or(this.page.getByRole('link', { name: this.cfg.upload.templateButton })).first();
    if (!(await btn.isVisible().catch(() => false))) return undefined;
    const dl = this.page.waitForEvent('download', { timeout: 30_000 });
    await btn.click();
    const d = await dl;
    await d.saveAs(saveTo);
    return saveTo;
  }

  private async openDialog(): Promise<void> {
    if (await this.fileInput().count()) return;
    const btn = this.page.getByRole('button', { name: this.cfg.upload.openButton }).or(this.page.getByRole('link', { name: this.cfg.upload.openButton })).first();
    await btn.click();
    await this.fileInput().waitFor({ state: 'attached', timeout: 15_000 });
  }

  /**
   * Chooses the file and uploads it. The errors file (SOW_Upload_Errors) is downloaded at once when a row has an error:
   * it is waited for (cfg.upload.downloadWaitMs) and saved as `saveDir/<its name>`.
   */
  async upload(file: string, saveDir: string): Promise<UploadResult> {
    const where = new URL(this.page.url()).pathname;
    await this.openDialog();
    const accept = (await this.fileInput().getAttribute('accept').catch(() => null)) ?? '';
    const start = Date.now();
    let download: Download | undefined;
    const dl = this.page.waitForEvent('download', { timeout: this.cfg.upload.downloadWaitMs }).then((d) => (download = d), () => undefined);
    await this.fileInput().setInputFiles(file);
    // A submit button (dialog or page) when the file is not sent on selection.
    const submit = this.page.getByRole('button', { name: this.cfg.upload.submitButton }).filter({ visible: true }).last();
    if (await submit.isVisible({ timeout: 3_000 }).catch(() => false)) {
      if (await submit.isEnabled().catch(() => false)) await submit.click();
    }
    await waitForLoadingToFinish(this.page, 120_000);
    const message = await this.resultMessage();
    // Wait for the download only while one can still come (a message saying everything was created ends the wait).
    if (!/all|success/i.test(message) || /error|invalid|fail/i.test(message)) await dl;
    const downloadSec = download ? Math.round((Date.now() - start) / 100) / 10 : undefined;
    let errorsFile: string | undefined;
    let errorsFileName: string | undefined;
    if (download) {
      errorsFileName = download.suggestedFilename();
      fs.mkdirSync(saveDir, { recursive: true });
      errorsFile = `${saveDir}/${Date.now()}-${errorsFileName}`;
      await download.saveAs(errorsFile);
    }
    const nums = (re: RegExp) => {
      const m = re.exec(message);
      return m ? Number(m[1]) : undefined;
    };
    await this.closeDialog();
    return {
      message,
      created: nums(/(\d+)\s*(?:SOWs?|rows?|records?)?\s*(?:were\s*|have\s*been\s*)?(?:created|uploaded|success)/i),
      failed: nums(/(\d+)\s*(?:SOWs?|rows?|records?)?\s*(?:with\s*errors?|have\s*errors?|failed|invalid|errors?)/i),
      errorsFile,
      errorsFileName,
      downloadSec,
      where,
      accept,
    };
  }

  /** Text of the toast / alert / dialog shown after the upload. */
  private async resultMessage(): Promise<string> {
    const sel = '.toast-message, .toast, .alert, [role="alert"], mat-snack-bar-container, .swal2-popup, [role="dialog"], .modal-body, .upload-result, mat-error, .mat-error, .text-danger, .invalid-feedback, .error, .error-message';
    const box = this.page.locator(sel).filter({ hasText: this.cfg.upload.resultText }).filter({ visible: true });
    await box.first().waitFor({ state: 'visible', timeout: 15_000 }).catch(() => undefined);
    const texts = await box.allInnerTexts().catch(() => [] as string[]);
    return [...new Set(texts.map((t) => t.replace(/\s+/g, ' ').replace(/\s*×\s*/g, ' ').trim()).filter(Boolean))].join(' | ');
  }

  private async closeDialog(): Promise<void> {
    const close = this.page.locator('[role="dialog"] button').filter({ hasText: /^\s*(close|ok|cancel|done|×)\s*$/i }).filter({ visible: true }).first();
    if (await close.isVisible().catch(() => false)) await close.click().catch(() => undefined);
    await this.page.keyboard.press('Escape').catch(() => undefined);
  }
}
