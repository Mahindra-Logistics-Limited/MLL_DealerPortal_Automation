import { test, type Page } from '@playwright/test';
import type { ResultRecorder } from '../utils/ResultRecorder';
import type { RunState } from '../utils/RunState';

/** Thrown when data a test needs (created by an earlier flow) cannot be verified. The runner reports BLOCKED. */
export class PrerequisiteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrerequisiteError';
  }
}

/** What the authenticated fixture hands to every test case class. The page is already logged in. */
export interface TestContext {
  page: Page;
  runState: RunState;
  recorder: ResultRecorder;
}

/**
 * Parent of every test case class. A test case class only has to:
 *   1. declare static testCaseId / title / approvedRecord
 *   2. (optional) override prerequisites()
 *   3. implement execute() using this.step('readable name', async () => { ... })
 */
export abstract class BaseTestCase {
  constructor(protected readonly tc: TestContext) {}

  protected get page(): Page {
    return this.tc.page;
  }

  /** Check data created by earlier flows. Throw PrerequisiteError if it is not really there. */
  protected async prerequisites(): Promise<void> {}

  protected abstract execute(): Promise<void>;

  protected async step<T>(name: string, body: () => Promise<T>): Promise<T> {
    this.tc.recorder.step(name);
    return test.step(name, body);
  }

  async run(): Promise<void> {
    try {
      await this.step('Check prerequisites', () => this.prerequisites());
      await this.execute();
    } catch (e) {
      if (e instanceof PrerequisiteError) this.tc.recorder.blocked(e.message);
      throw e;
    }
  }
}
