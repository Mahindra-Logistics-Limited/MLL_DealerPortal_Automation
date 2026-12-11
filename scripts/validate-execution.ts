/** Dry run: validates config, approvals, automation files and mapping without opening a browser. */
import { getAppEnv } from '../src/config/env';
import { ConfigError } from '../src/core/config';
import { parseArgs, preparePlan } from '../src/core/prepare';

(async () => {
  try {
    const env = getAppEnv();
    console.log(`Environment: ${env.appEnv} (${env.baseUrl})`);
    const { config, plan } = await preparePlan(parseArgs(process.argv.slice(2)));
    console.log(`Browser: ${config.browser} ${config.headless ? 'headless' : 'headed'} | stopOnFailure: ${config.stopOnFailure} | suite: ${config.selection.suite}\n`);
    console.table(
      plan.map((p) => ({
        '#': p.order,
        flow: `${p.flowSequence} ${p.flowName}`,
        testCase: p.testCaseId,
        dependsOn: p.dependsOn.join(', '),
        preflight: p.preflight.status,
        detail: p.preflight.reason ?? '',
      })),
    );
    const notReady = plan.filter((p) => p.preflight.status !== 'READY');
    if (plan.length === 0) {
      console.error('No test cases selected.');
      process.exit(1);
    }
    console.log(notReady.length ? `\n${notReady.length} of ${plan.length} selected case(s) will NOT run.` : '\nAll selected cases are approved and automated.');
    process.exit(notReady.length ? 1 : 0);
  } catch (e) {
    console.error(e instanceof ConfigError ? e.message : `Validation error: ${(e as Error).message}`);
    process.exit(2);
  }
})();
