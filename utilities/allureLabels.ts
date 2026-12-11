import * as allure from 'allure-js-commons';

/**
 * Allure report grouping for a Dealer Portal test: Epic -> Feature (company) -> Story (flow), plus who created and who
 * logged in. Failing to label must never fail a test, so every call is guarded.
 */
export async function labelAllure(opts: { company: string; flow: string; scenarioId: string; role: string; assignedBy?: string }): Promise<void> {
  try {
    await allure.epic('Dealer Portal');
    await allure.feature(opts.company.toUpperCase());
    await allure.story(opts.flow);
    await allure.suite(`${opts.company.toUpperCase()} - ${opts.flow}`);
    await allure.parameter('Scenario', opts.scenarioId);
    await allure.parameter('Logged in as', opts.role);
    if (opts.assignedBy) await allure.parameter('Assigned by', opts.assignedBy);
    await allure.owner('QA Automation');
  } catch {
    /* labels are optional */
  }
}
