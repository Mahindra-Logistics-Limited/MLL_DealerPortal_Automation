/**
 * Runs the test cases listed in config/execution-config.json, in the configured order.
 *
 *   npm run execute:configured             (visible browser)
 *   npm run execute:configured:headless    (CI / server)
 *   npm run execute:configured:headless -- --suite=smoke --ids=TC_INDENT_001 --stop-on-failure
 */
import { main } from '../src/core/execute';

main(process.argv.slice(2)).then((code) => process.exit(code));
