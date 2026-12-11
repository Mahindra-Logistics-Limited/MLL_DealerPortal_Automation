import type { Page } from '@playwright/test';
import { openMenuPath } from '../utilities/ui';

/** Top level Indent navigation shared by every role. */
export class IndentPage {
  constructor(private readonly page: Page) {}

  async openMenu(captions: string[]): Promise<void> {
    await openMenuPath(this.page, captions);
  }
}
