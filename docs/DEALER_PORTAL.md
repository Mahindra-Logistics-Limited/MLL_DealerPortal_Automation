# Dealer Portal automation (Inbound / Outbound / MLL)

## 0. Honest status: what is verified and what is not

| Area | Status |
|---|---|
| TypeScript compiles (`npm run lint`), 74 unit tests pass (`npm run test:unit`) | **Verified** |
| Test discovery (`npm run test:list`): 4 tests found | **Verified** |
| SSO login page controls (`#login-username`, `#login-password`, `#login`, hidden OTP fields) | **Verified against the real page** (`npm run test:smoke`, no credentials used) |
| Framework mechanics: login per role, separate browser context per role, one indent verified by 3 roles, configurable sequence, logs, reports, failure evidence | **Verified against a stand-in portal** (`npm run test:standin`). The stand-in's HTML is invented, so this does **not** prove the real portal matches |
| Create Indent form, Preview popup, notification, search, table, View LR Details, menu navigation | **Implemented but UNVERIFIED on the real portal.** No credentials/BASE_URL were available, so the DOM behind login could not be inspected. Locators are built from the captions in the scenario description (role/label/placeholder based). Expect to adjust them on first real run |
| Full Inbound scenario on the real Dealer Portal | **Not run** |
| Outbound, MLL | **Placeholders**: skipped with reason `PENDING REQUIREMENTS`, never reported as passed |
| CI pipeline (`.github/workflows/dealer-portal.yml`) | **Example only, never executed** |

### Verified on the real portal so far (2026-10-29, Customer role)
- Login through SSO, landing on `https://dealerportal.mllqa.com/Indent` (so `BASE_URL` is `https://dealerportal.mllqa.com`, not the login host).
- Indent list page: **Create Indent** button, search form, table with ARIA columns `Indent Id | Indent Type | Created Date | Indent Status | Action`, **View LR Details** button per row, Created Date format `yyyy-MM-dd HH:mm:ss`.
- Create Indent step 1 locators (real): Type = `Consignment`/`Vehicle` buttons; Movement Type, Customer, Service, Vehicle Type = `ng-multiselect-dropdown` inside `.filter-input` blocks found by label; Vehicle Count = placeholder `Number`; Reference = placeholder `Enter Number`; Return = `#return`; One Time Movement = `#movement` (this is the "With OTM" flag, checked by default). Step 1 filled correctly in a real run.
- Cookie consent: several stacked banners must be accepted first (handled).
- Step 2 (still to finish): the customer fieldset is collapsed until its legend is clicked; Pickup Date uses a date-range picker and Pickup Time is a prefilled time box. Consignor 1 / Consignee 1 / Weight controls inside the fieldset have not been inspected yet. Save, Preview, notification, LR details and the other two roles are not yet exercised.
- Not run: Operations / Operations Manager. The indent list is the same `/Indent` page, so their menu path is probably just `Indent` (unconfirmed for those roles).

### Items that need your input before the real run
1. `BASE_URL`, and the three role credentials in `.env`.
2. **Operations / Operations Manager navigation:** `roles.operations.menuPath` and `roles.operationsManager.menuPath` in `config/inbound.config.ts` are `PENDING`. Until set, those two steps fail with a message saying so (they are not skipped).
3. **Business-condition captions** (`lrDetails.conditions`: With OTM, Default Weight, BA, Driver, Vehicle, Delivery Order, Invoice): captions/expected values are `PENDING`. Until set, each is logged as `NOT VALIDATED` (WARN) in the log and result list, never as passed.
4. **Real locators:** run the Inbound test headed (`npm run test:headed`) and fix any caption that differs. Everything lives in `pages/*` and `utilities/ui.ts` (`LOADING_SELECTORS` is a guess too).
5. **OTP:** the SSO page has OTP fields. If a user triggers OTP the test fails with a clear message; OTP is not automated.
6. **Preview time shift:** your example shows 7:04 PM entered and 10:04 PM displayed. If the portal really shifts time, set `schedule.previewTimeOffsetMinutes` in the suite config; otherwise the validation reports the difference.

## 1. Objectives
Data-driven, maintainable Playwright + TypeScript automation of Dealer Portal consignment flows, starting with Inbound Vehicle. Each suite has its own configuration; flows are step-based and the order is configuration.

## 2. Architecture and folders

```
config/inbound|outbound|mll.config.ts                           independent suite settings (data, expected values, sequence, captions)
config/assignment.config.ts                                      Assign Driver & BA data per company (BA, driver, GPS/SIM, vehicle, who assigns)
config/env.ts                                                    reads BASE_URL/LOGIN_URL and the USERNAME/PASSWORD of every role from .env / environment variables
.env  (git-ignored)  |  .env.example (template)                  the real usernames and passwords live in .env
fixtures/auth.fixture.ts, fixtures/roleSessions.ts               `scenario` fixture (per-test data, logger, evidence) + one isolated browser session per role
pages/*.ts                                                       page objects: Login, Header, Dashboard, Indent, CreateIndent, IndentPreview, IndentSearch, ViewLRDetails, AssignDriverBA
pages/flows/*.ts                                                 business flows: IndentFlow, AssignDriverBA (+ defineIndentSuite / defineAssignSuite)
pages/types/dealer.types.ts                                      data shapes: ScenarioConfig, ScenarioData, PENDING marker
utilities/*.ts                                                   dateTime, referenceNumber, logger, assertions, testDataFactory, sequence, ui (dropdowns/loading), dropdownSelect, allureLabels ...
utilities/report/                                                timestamped HTML run reports + the summary reporter
tests/Login/                                                     login page check, logout
tests/Indent/Inbound | MLL | Outbound                            Create Indent suites (one spec per company)
tests/Indent/AssignDriverBA                                      Create Indent + Assign Driver & BA + Dispatch (IB, MLL, OB)
testData/ , playwright/.auth/                                    placeholders (Excel data + images, saved sessions)
reports/allure-results -> reports/allure-report                  Allure (npm run allure:generate, allure:open)
playwright.dealer.config.ts                                      browser, headed/headless, timeouts, reporters (list, run report, html, json, junit, Allure)
mock-app/dealer-portal.ts, scripts/run-standin.ts                stand-in portal + runner for the self-test
```

Page objects hold locators and interactions; assertions live in `IndentFlow` and `utils/assertions.ts`; configuration and data generation are separate.
The earlier Excel-driven framework (`src/core`, `tests/TC_*`, `npm run execute:configured`) is unchanged; its settings moved to `.env.demo` (see README) and its report command is now `npm run report:configured`.

Naming: `IB` Inbound, `OB` Outbound, `MLL`, `V` Vehicle, `1Shpr` single shipper, `1LR` one LR, `1TRP` one trip, `Veh1` vehicle count 1.

## 3. Setup
Node.js 18+ (20 recommended).
```
npm install
npx playwright install chromium        # only if you use BROWSER=chromium or Chrome is not installed (default BROWSER=chrome uses installed Google Chrome)
copy .env.example .env                 # then edit; .env is git-ignored
```
Variables (see `.env.example`): `BASE_URL`, `LOGIN_URL`, `CUSTOMER_USERNAME/PASSWORD`, `OPERATIONS_MANAGER_USERNAME/PASSWORD`, optional `APP_TIMEZONE`, `BROWSER`, `HEADLESS`, `TRACE_MODE`, `RETRIES`, `WORKERS`, `BLOCKED_HOSTS`.
`BASE_URL` and `LOGIN_URL` must look non-production (`dev`, `qa`, `test`, `stag`, `uat`, `sandbox` in the host name); there is no override.

## 4. Commands

| Command | Purpose |
|---|---|
| `npm run test:inbound` / `test:outbound` / `test:mll` | one suite |
| `npm run test:all` | the three suites |
| `npm run test:headed` | all three, visible browser (maximized) |
| `npm run test:debug` | Inbound with the Playwright Inspector |
| `npm run test:smoke` | login-page check, no credentials |
| `npm run test:standin` | framework self-test (stand-in portal) |
| `npm run test:list` | list discovered tests |
| `npm run report` | open the HTML report (`reports/dealer/html`) |
| `npm run lint` | TypeScript check (no ESLint is configured) |

Single file: `npx playwright test --config=playwright.dealer.config.ts tests/inbound/IB_V_1Shpr_1LR_1TRP_Veh1.spec.ts`
Single test by title: `npx playwright test --config=playwright.dealer.config.ts -g "Happy Flow"`
Headed: add `--headed` or `HEADLESS=false`. Browser: `BROWSER=chromium`.

## 5. How the Inbound scenario works
`IB_V_1Shpr_1LR_1TRP_Veh1.spec.ts` calls `runSequence(inboundConfig.sequence, flow.handlers(), test.step)`. The steps are:
`customerLogin, createIndent, validatePreview, submitIndent, validateNotification, searchIndent, validateIndentTable, openViewLrDetails, validateLrDetails`. The Inbound spec performs this whole sequence twice: first as the Customer, then as the Operations Manager with an indent of its own. There is no Operations login in any suite. (`verifyAsOperationsManager` still exists as an optional step that only verifies an indent created by the Customer.)

**Configurable order:** edit `sequence` in the suite config. `utilities/sequence.ts` (`STEP_REQUIRES`) refuses an order where a step comes before what it needs (for example Preview before Create).

**Data:** `createScenarioData()` makes the Reference Number once (`REF` + application-timezone timestamp + 6 random hex chars). The Indent ID is read once from the Preview and stored in `scenario.data`. Data is created per test inside the fixture (no globals), and written to `scenario-data.json` (attached to the report; contains no credentials).

**Roles:** every role has its own browser context (separate cookies). The Customer context is closed before Operations logs in, then Operations is closed before Operations Manager. Both verify the stored Indent ID; no second indent is created. A role that cannot reach the screen fails the step with a clear message.

**Pickup date/time:** `computePickup(now, timezone, leadMinutes)` = now + lead (default 7 min; the application minimum is 5) rounded up to the next full minute, in `APP_TIMEZONE`, formatted `dd/MM/yyyy` and `h:mm A`; midnight rollover is handled. Display strings (for example `01-Oct-2026, 10:04 PM`) are normalized with `parseDisplayedDateTime` before comparison. "Created Date" is compared by date only.

**Validation results:** `ValidationCollector` records each field as `PASS`, `FAIL` (wrong value), `NOT_DISPLAYED` (field absent: fails) or `NOT_CONFIGURED` (caption not supplied: warning). A step reports all differences at once.

**Search safety:** the row is matched by an exact Indent ID cell and the test requires exactly one such row.

## 6. Suites
**Inbound:** `config/inbound.config.ts` holds your supplied values (customer, consignor, consignee, service, vehicle type, flags, expected type/status/message).
Flags such as `withOTM`, `assignBA` are *business conditions*, not assumed UI fields; they are validated through `lrDetails.conditions` once the real captions are supplied.
**Outbound / MLL:** `config/outbound.config.ts`, `config/mll.config.ts` contain `PENDING` for every business value and an empty `sequence`. Nothing is copied from Inbound (a unit test enforces that). To implement a suite: fill the config, set `implementationStatus: 'IMPLEMENTED'`, add a flow in `pages/flows`, and replace the `test.skip` in its spec with `runSequence(...)`.

## 7. Logging and reports
Console and `execution.log` lines look like `timestamp [PASS] [scenario] [role] message | expected="..." actual="..."`. Passwords are registered as secrets and replaced by `***`.
Outputs: `reports/dealer/html` (HTML), `reports/dealer/results.json`, `reports/dealer/junit.xml`; per-test files in `test-results/dealer/`.
Each report carries: file, full business title, status, duration, failure message, step tree (`test.step`), annotations `scenarioId`, `referenceNumber`, `indentId`, and attachments.
On failure, per open role: full-page screenshot, trace (`trace-<role>.zip`, open with `npx playwright show-trace`), browser diagnostics (console errors, failed requests and HTTP errors with query strings removed), execution log. Traces start **after** login so typed credentials are never recorded; session cookies can appear in traces, so treat traces as internal. `TRACE_MODE=on` keeps traces for passing runs too.
Retries are off by default (a retry would create a second indent); `RETRIES=1` keeps every attempt visible in the reports.

## 8. Git practice
Branch per change (`feature/dealer-outbound-flow`), small commits (`dealer: add LR details validation`), pull request with: what changed, which suites were run, `npm run lint` and `npm run test:unit` output, and any locator changes. `.env`, `.env.demo`, `reports/`, `test-results/` are git-ignored. Never commit credentials, traces or screenshots from real data.

## 9. CI/CD
Recommended stages: checkout; install Node; `npm ci`; `npx playwright install --with-deps chromium`; load secrets as environment variables (names above); `npm run test:<suite>`; publish `reports/dealer` and `test-results/dealer`; send notifications (attach `junit.xml`); the job fails when the suite exits non-zero (Playwright already returns a non-zero exit code on failure). `.github/workflows/dealer-portal.yml` is an unexecuted example. In CI set `BROWSER=chromium` and `HEADLESS=true`.
Email notification is not implemented in the framework; use the CI platform's notification step and keep SMTP credentials in its secret store.

## 10. Troubleshooting
- `Environment variable X is not set`: fill `.env` or provide the CI secret.
- `Host ... does not look like a non-production host`: the production guard; use the QA host.
- `Login asks for a One Time Password`: the user needs OTP; use a test user without it.
- `... menuPath is PENDING`: supply the Operations/Operations Manager menu captions in `config/inbound.config.ts`.
- A locator times out: run `npm run test:headed`, compare the caption with the screen and fix it in the page object.
- `NOT VALIDATED` warnings: the business-condition captions are still `PENDING`.

## 11. Adding a scenario
1. Add `requirements/<Task>.json` and run `npm run generate:testcases -- requirements/<Task>.json` (new workbook, old ones untouched).
2. Add `config/<name>.config.ts` (copy a placeholder config; it must not reuse another suite's values).
3. Add `tests/<area>/<SHORT_ID>.spec.ts` (copy the Inbound spec).
4. New screens: add page objects in `pages`; new steps: add to `StepName`, `STEP_REQUIRES`, `STEP_TITLES` and a flow method.

## Report

Every execution writes a NEW timestamped folder, `reports/dealer/runs/<yyyy-MM-dd HH-mm-ss>/`, and never overwrites an earlier run. Inside it: one report per test case, e.g. `Inbound - Create Indent_Customer Login - 2026-10-30 16-25-10.html` and `Inbound - Create Indent_Operations Manager Login - 2026-10-30 16-25-10.html`, plus `Dealer Portal - Execution Summary - <timestamp>.html`. The newest run is also copied to `reports/dealer/summary.html`: per test case it shows who logged in, Indent ID, LR Number, Trip Number, Customer, Consignor, Consignee, Service, Pickup Date & Time, Vehicle Type and Vehicle Count, with a pass/fail chart per company and a step timeline. Customer login and Operations Manager login are one test case each per company. `npm run report` rebuilds and opens it from the last run; `npm run report:detail` opens the full Playwright report (traces, screenshots). Companies without test data yet appear as "Pending data".

## Allure report

Every dealer run also writes raw Allure results to `reports/allure-results` (grouped Epic = Dealer Portal, Feature = company, Story = flow).

```
npm run allure:clean       # optional: delete old results before a fresh run
npm run test:assign:ib:headed   # (or any suite)
npm run allure:generate    # builds reports/allure-report
npm run allure:open        # opens it in the browser   (allure:serve = build + open in one step)
```

Needs Java 8+ on the PC (Java 17 is installed here).
