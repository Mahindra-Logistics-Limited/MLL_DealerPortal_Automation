# LF Tasks Automation

> **Dealer Portal suites (Inbound / Outbound / MLL):** see [docs/DEALER_PORTAL.md](docs/DEALER_PORTAL.md) and `npm run test:inbound`.
> **All run commands (by company and login type):** see [docs/RUN_COMMANDS.md](docs/RUN_COMMANDS.md).
> That work uses `.env` (BASE_URL, LOGIN_URL, role credentials). The Excel-approved demo framework described below now reads
> its mock settings from `.env.demo` (copy `.env.demo.example`), and its report command is `npm run report:configured`.


Playwright + TypeScript framework where **approved Excel test cases** drive a **configurable, sequential** run.
Every test case has its own class and spec, every case logs in first through one shared `LoginPage`,
and every run produces a consolidated HTML/JSON report with logs, screenshots and traces.

```
templates/Company_TestCase_Template.xlsx   the format every workbook follows (never edited)
requirements/<Task_Name>.json              input to the generator (one file per task/requirement)
testcases/<Task_Name>.xlsx                 generated workbooks, one per task, never overwritten
approvals/approval-lock.json               recorded approvals (hash of each approved case)
config/execution-config.json               WHAT runs, in WHICH order, HOW
tests/<ID>/<ID>.class.ts + <ID>.spec.ts    one class + one spec per test case
src/pages/LoginPage.ts                     the only login implementation
src/fixtures/authenticated-test.ts         logs in before every test, verifies the Dashboard
scripts/execute-configured-tests.ts        the runner
runs/<runId>/                              report.html, execution-summary.json, execution.log, per-case evidence
mock-app/                                  tiny demo app (APP_ENV=mock) to try everything without a real system
```

## Setup

```
npm install
npx playwright install chromium     # only if Google Chrome is not installed; the default browser is "chrome"
copy .env.demo.example .env.demo    # demo/mock settings (the Dealer Portal uses .env.example -> .env)
```

`.env` holds `APP_ENV`, `BASE_URL`, `APP_USERNAME`, `APP_PASSWORD`. In CI, provide them as secrets/environment variables instead.
`APP_ENV=mock` + `BASE_URL=http://localhost:4300` uses the built-in demo app, which the runner starts and stops itself.

## Commands

| Command | What it does |
|---|---|
| `npm run execute:configured` | Run the configured sequence in visible Chrome |
| `npm run execute:configured:headless` | Same, headless (CI/servers) |
| `npm run validate:execution` | Dry run: checks config, approvals, automation files, mapping. No browser |
| `npm run report:configured` | Open the HTML report of the latest configured run (`npm run report` now opens the Dealer Portal report) |
| `npm run generate:testcases -- requirements/<file>.json` | Create a new workbook from a requirement |
| `npm run approve -- --ids A,B --by "Name"` | Record approval of cases set to APPROVED in the workbook |
| `npm run test:unit` | Unit tests of the framework itself |
| `npm run typecheck` | TypeScript check |

Extra options for both execute commands: `--suite=smoke|regression|all`, `--ids=TC_A,TC_B`, `--browser=chrome|msedge|chromium|firefox|webkit`, `--stop-on-failure`, `--continue-on-failure`, `--config=path`.

## 1. How common login works

`src/pages/LoginPage.ts` holds the login locators and steps. `src/fixtures/authenticated-test.ts` is the Playwright fixture that every spec uses.
Before the first line of a test case runs, the fixture:

1. reads `BASE_URL`, `APP_USERNAME`, `APP_PASSWORD` from the environment (`src/config/env.ts`, which also refuses production),
2. calls `LoginPage.loginAndVerifyDashboard()`, which logs in and checks the Dashboard (`DashboardPage.assertLoaded()`),
3. only then starts the trace.

If the login screen changes, edit **only** `LoginPage.ts` (locators and steps) and `DashboardPage.ts` (what proves success).

**Login before every test case:** each test case runs in its own Playwright process with a fresh browser, and the fixture logs in at the start of each.
`loginBeforeEachTest` must stay `true` in the config.

**If login fails:** the case is reported **BLOCKED** (login status FAILED) with a message such as
`Login failed before the test steps could run. ... Application said: "Invalid username or password"`.
Evidence is `login-failure.png` with the username/password fields masked. The password is registered as a secret and replaced by `***`
in logs and error messages. Traces start after login, so typed credentials never appear in trace files
(session cookies do appear in traces; treat trace files as internal).

## 2. Adding a new test case (beginner walkthrough)

Example: *TC_DRIVER_001 – assign a driver*.

**Step 1: write it in the workbook.** Normal route: put it in a requirement file and generate the workbook (section 3).
Columns are exactly the template's: Test ID, Category, Priority, Test Title, Preconditions, Test Steps, Expected Result, Status, Remarks.

**Step 2: create the class** `tests/TC_DRIVER_001/TC_DRIVER_001.class.ts`

```ts
import { expect } from '@playwright/test';
import { BaseTestCase } from '../../src/base/BaseTestCase';
import { DriverPage } from '../../src/pages/DriverPage';   // create page objects in src/pages, do not put locators in the class

export class TC_DRIVER_001 extends BaseTestCase {
  static readonly testCaseId = 'TC_DRIVER_001';             // must equal the Test ID and the folder name
  static readonly title = 'Assign a driver to an indent that has a vehicle';
  static readonly approvedRecord = 'testcases/<Task_Name>.xlsx#TC_DRIVER_001';

  protected async execute(): Promise<void> {
    await this.step('Step 1: Open Assign Driver', async () => { /* use page objects */ });
    await this.step('Step 2: Select a driver and submit', async () => { /* ... */ });
    await this.step('Step 3: Status is DRIVER_ASSIGNED', async () => { /* expect(...) */ });
  }
}
```

The page is already logged in. Do not write login code. Keep each case independent: it shares no code state with other cases.
If it needs data from an earlier flow, see section 6.

**Step 3: create the spec** `tests/TC_DRIVER_001/TC_DRIVER_001.spec.ts`

```ts
import { test } from '../../src/fixtures/authenticated-test';
import { TC_DRIVER_001 } from './TC_DRIVER_001.class';

test(`${TC_DRIVER_001.testCaseId} ${TC_DRIVER_001.title}`, async ({ tc }) => {
  await new TC_DRIVER_001(tc).run();
});
```

The title must start with the Test Case ID. One class and one spec per test case; never combine cases.

**Step 4: get it approved.** Open the workbook, review the case, set `Status` to `APPROVED`, then record it:
`npm run approve -- --ids TC_DRIVER_001 --by "Your Name"`.

**Step 5: register it in the order.** Add the ID to a flow in `config/execution-config.json`, and enable the flow.

**Step 6: check:** `npm run validate:execution`, then run it: `npm run execute:configured -- --ids=TC_DRIVER_001`.

### What the runner checks before running a case

| Situation | Reported as | Runs? |
|---|---|---|
| Status is DRAFT / IN_REVIEW / REJECTED / NEEDS_CLARIFICATION / blank | `NOT_APPROVED` | never |
| APPROVED but approval not recorded, or Title/Steps/Expected/Preconditions/Category/Priority changed after approval | `REAPPROVAL_REQUIRED` | no |
| Not in any workbook | `NOT_FOUND` | no |
| Class or spec file missing | `NOT_AUTOMATED` | no |
| Class does not declare `testCaseId = '<ID>'`, or spec does not import `./<ID>.class` | `BLOCKED` (mapping error) | no |

Nothing is dropped silently: every selected case appears in the report. Changing only Status or Remarks does not invalidate an approval.

## 3. New requirement -> new test cases (old ones untouched)

1. Create `requirements/<Task_Name>.json` (copy `requirements/Indent_Vehicle_Assignment_Flow.json`). The task name becomes the workbook name.
2. `npm run generate:testcases -- requirements/<Task_Name>.json` creates `testcases/<Task_Name>.xlsx` in the template format, all `DRAFT`.
   It refuses to overwrite an existing workbook and refuses Test IDs already used elsewhere.
3. Review, set `APPROVED`, run `npm run approve`, write class + spec per case, add to the config.

## 4. Configuring the execution order

`config/execution-config.json`:

| Key | Meaning |
|---|---|
| `executionMode` | `sequential` (only supported mode) |
| `browser` | `chrome`, `msedge`, `chromium`, `firefox`, `webkit` |
| `headless` | `false` = visible browser, `true` = headless |
| `loginBeforeEachTest` | must be `true` |
| `stopOnFailure` | `true`: after the first FAILED/BLOCKED case, the rest are SKIPPED. `false`: continue |
| `selection.suite` | `all`, `smoke` or `regression` (lists in `suites`) |
| `selection.testCaseIds` | optional: run only these IDs (they must be in an enabled flow). `[]` = no restriction |
| `dependencies` | `"TC_VEHICLE_001": ["TC_INDENT_001"]` |
| `flows[]` | `sequence`, `name`, `enabled`, `testCases` (IDs in the order to run) |

The order is: enabled flows sorted by `sequence`, then the IDs as listed. File names and Playwright discovery order are never used.
To **disable a flow** set `"enabled": false`. To **reorder**, change `sequence` numbers or the ID order. Command-line flags override `browser`, `headless`, `stopOnFailure`, `suite` and `ids` for that run only.

**Headed Chrome:** `"browser": "chrome", "headless": false` (or `npm run execute:configured`).
**Server / CI:** `"headless": true` (or `npm run execute:configured:headless`). Install the browser on the server: `npx playwright install --with-deps chromium` and use `--browser=chromium`.

## 5. Failure handling

- A failed or login-blocked case is recorded, then the runner either continues or stops according to `stopOnFailure`.
- Skipped cases show `SKIPPED` with `skippedBecauseOfFailure = true` and the case that caused it.
- A crash of the runner itself for one case is recorded as FAILED; it does not abort the run.
- Exit codes: `0` everything selected passed; `1` anything FAILED, BLOCKED, SKIPPED, NOT_APPROVED, NOT_AUTOMATED, REAPPROVAL_REQUIRED, NOT_FOUND, or nothing selected; `2` invalid config, missing credentials or the production guard refused.

## 6. Dependencies between test cases

Declare them in `dependencies`. Two layers protect a dependent case:

1. **Runner:** if a dependency is part of the run and did not PASS, the dependent case is `BLOCKED` and not run (`Dependency did not pass: TC_INDENT_001 (FAILED)`).
2. **The case itself:** a passed earlier test does not prove the data still exists. Override `prerequisites()` and verify in the application,
   throwing `PrerequisiteError` when it is not there (see `TC_VEHICLE_001`: it reads the indent number from `runState`, then calls the application to confirm the indent exists and is `CREATED`). The case is then `BLOCKED` with the reason.

Data handoff uses `this.tc.runState.set('indentId', id)` / `.get('indentId')`; the file is per run (`runs/<runId>/run-state.json`), so data from older runs is never reused.

## 7. Reports and logs

Every run gets its own folder `runs/<runId>/`; earlier runs are never overwritten. `runs/latest.json` points to the newest.

- `report.html` and `execution-summary.json`: sequence, flow, Test Case ID, description, approval status, execution status, login status, start/end, duration, failure details, screenshot/trace/video/log links, and whether it was skipped because of a failure. Results stay in the configured order.
- `execution.log`: runner log (secrets redacted).
- `NN_<TestCaseID>/`: `playwright.log`, `tc-result.json` (login status, steps), `pw-report.json`, `html/index.html` (standard Playwright report), and `artifacts/` with screenshots, `trace.zip` and video on failure. Open traces with `npx playwright show-trace <trace.zip>`.
- `TRACE_MODE` in `.env`: `retain-on-failure` (default), `on`, `off`.

## 8. CI/CD

```yaml
# example (GitHub Actions); adapt to your CI
- run: npm ci
- run: npx playwright install --with-deps chromium
- run: npm run test:unit
- run: npm run validate:execution
- run: npm run execute:configured:headless -- --browser=chromium --suite=smoke
  env:
    APP_ENV: qa
    BASE_URL: ${{ vars.QA_URL }}
    APP_USERNAME: ${{ secrets.QA_USER }}
    APP_PASSWORD: ${{ secrets.QA_PASSWORD }}
- uses: actions/upload-artifact@v4
  if: always()
  with: { name: execution-report, path: runs/ }
```

The step's exit code is the runner's exit code. Production is refused (`src/core/guard.ts`): `APP_ENV` must be one of `mock, dev, qa, staging, uat, test`,
non-local hosts must look non-production (dev/qa/test/stag/uat/sandbox in the host name), and `BLOCKED_HOSTS` can add more. There is no override flag.

## 9. Example: Login -> Create Indent -> Assign Vehicle

Already included and runnable against the mock app:

```
config:   flow 1 Common Login [TC_LOGIN_001] -> flow 2 Create Indent [TC_INDENT_001, TC_INDENT_002] -> flow 3 Assign Vehicle [TC_VEHICLE_001]
          dependencies: TC_VEHICLE_001 needs TC_INDENT_001
run:      npm run execute:configured:headless
```

1. `TC_LOGIN_001`: common login runs, test confirms Dashboard.
2. `TC_INDENT_001`: common login runs again (fresh browser), creates an indent, stores `indentId` in the run state.
3. `TC_INDENT_002`: login, then checks the "Customer is required" validation.
4. `TC_VEHICLE_001`: login, verifies indent `IND-1001` really exists via the application, assigns vehicle `MH12AB1234`.

Files: `tests/TC_*`, pages in `src/pages/`, demo data in `requirements/Indent_Vehicle_Assignment_Flow.json`.

## 10. Pointing the framework at your real application

The mock app is only a stand-in. For the real application you must supply (application-specific, not verifiable here):

- `APP_ENV`, `BASE_URL`, `APP_USERNAME`, `APP_PASSWORD` for a non-production environment.
- Real locators/steps in `src/pages/LoginPage.ts` and `DashboardPage.ts`, and page objects for your screens.
- Class/spec files for your own approved test cases (the demo cases drive the mock app only).
- The prerequisite check in dependent cases (`TC_VEHICLE_001` uses the mock's `/api/indents/<id>`; use your own API or UI lookup).
- Remove or leave unused: `mock-app/`, the demo workbook and the demo approvals (they were recorded by "demo-setup (Claude)", not by a person who reviewed them).

`templates/Company_TestCase_Template.xlsx` still contains the sample T37417 (Void Sticker) cases; they are API/DB/mobile cases with no automation here and are not run.
