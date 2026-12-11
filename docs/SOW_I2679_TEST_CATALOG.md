# SOW (Ticket I2679) - all test cases, logins, commands and status

Run from `d:\LF_Tasks_Automation`, **one command at a time**. Add `:headed` to an npm script to watch the browser.
One test case only: add `-- -g "TCxx -"` after the npm script. Open the latest report: `npm run report`.
Reports: `reports\dealer\runs\<date time>\`.

## 0. Command by command - what each one does

| # | Command | Runs | Logins used | What happens, step by step | What is validated | Creates data in QA? | Approx. time | Report title |
|---|---|---|---|---|---|---|---|---|
| 1 | `npm run test:i2679:om:headed` | TC17 | BA 1, BA 2, Operations Manager | 1. BA 1 logs in, creates 2 SOWs, logs out. 2. BA 2 logs in, creates 1 SOW, logs out. 3. Operations Manager logs in: checks all 3 Pending, **Rejects** SOW 1 (500-character reason), **Approves** SOW 2, **Updates and Approves** SOW 3 (every editable field changed). 4. BA 1 and BA 2 log in again and check their own SOWs. | Every field in SOW List and SOW Preview, status and colour, rejection reason in full, History old -> new, each BA sees only its own SOWs | Yes - 3 SOWs | 15-20 min | SOW-I2679 - SOW Creation, Approval, Rejection, Update and Approval |
| 2 | `npm run test:i2679:api:headed` | TC35 | BA 1, BA 2, Operations Manager, getDetails API | 1. BA 1 creates 2 SOWs, **edits one** (Lane 1, Lane 2, Date, Slot). 2. BA 2 creates 2 SOWs (first one with a **changed Trailer Type**), edits one. 3. Operations Manager: Reject **negative cases** (empty, spaces, over 500), then Update and Approve / Reject / Approve / Update and Approve. 4. Opens Edit address of closed SOWs (negative). 5. Calls **getDetails API** per plant and date. 6. BAs check their SOWs again. | Created vs BA-modified vs Operations Manager-updated data; Edit/Delete icons enabled while Pending and disabled after; API record of each SOW field by field (latest data), Rejected and old versions not returned; plant filter and API key checks; negative cases | Yes - 4 SOWs | 8-10 min | SOW-I2679 - SOW Creation, BA Edit, Approval, Rejection, Update and Approval, getDetails API |
| 3 | `npm run test:i2679:upload:headed` | TC22 + TC23 | BA 1, Operations Manager | Runs rows 4 and 5 below one after the other. | See rows 4 and 5 | Yes - valid upload rows | 20-30 min | SOW-I2679 - Upload flow |
| 4 | `npm run test:i2679:upload:headed -- -g "TC22 -"` | TC22 | BA 1, Operations Manager | 1. BA downloads the live template. 2. Builds a file with valid rows + one row per error case (vehicle not in LF masters, trailer type not serviced, bad mobile, driver not in masters, driver without licence/DOB...). 3. Uploads it. 4. Reads the downloaded error file. 5. Uploads the same rows again (must be refused). 6. Operations Manager Rejects / Approves / Updates and Approves the uploaded SOWs. 7. Checked again as Operations Manager and BA. | Template has the 7 columns; valid rows created (SOW IDs listed); each error row refused with the exact error; Trailer Type, GPS and driver taken from LF masters; Operations Manager actions and statuses | Yes - valid rows | 15-25 min | SOW-I2679 - Upload flow |
| 5 | `npm run test:i2679:upload:headed -- -g "TC23 -"` | TC23 | BA 1 | Uploads: a .csv file, a file with a changed header, an empty file, more than 200 rows, a file where every row is invalid; downloads the template. | Each bad file is refused with a clear message; nothing is created | No | 3-5 min | SOW-I2679 - Upload flow |
| 6 | `npm run test:i2679:dashboard:headed` | TC18 + TC19 | Operations Manager, BA 1, BA 2 | Runs rows 7 and 8 below. | See rows 7 and 8 | No (read only) | 15-25 min | SOW-I2679 - Dashboard |
| 7 | `npm run test:i2679:dashboard:headed -- -g "TC18 -"` | TC18 | Operations Manager | 1. Reads the SOW List, every page, current month and previous month. 2. Opens the Dashboard for each month. | Cards (Total / Approved / Pending / Rejected), zone-wise counts and %, donut, zone label (On track / At risk / Behind), Expired NOT counted, "Updated and Approved" counted as Approved | No | 8-12 min | SOW-I2679 - Dashboard |
| 8 | `npm run test:i2679:dashboard:headed -- -g "TC19 -"` | TC19 | BA 1, BA 2 | Same as TC18 for each BA's own SOWs. | Same checks; Expired IS counted for a BA | No | 8-12 min | SOW-I2679 - Dashboard |
| 9 | `npm run test:i2679:filters:headed` | TC20 + TC21 | Operations Manager, BA 1, BA 2 | Runs rows 10 and 11 below. | See rows 10 and 11 | No (read only) | 60-100 min | SOW-I2679 - Filters |
| 10 | `npm run test:i2679:filters:headed -- -g "TC20 -"` | TC20 | Operations Manager | 1. Reads the full month SOW List (reference). 2. Applies every filter alone (Plant, Lane, BA, Status, Trailer), every combination of 2+, Last Month alone and combined. 3. Filters chosen without Apply. 4. Reset. | Each result count and every row = reference SOWs matching ALL filters; BA filter offers every BA of the BA Name column; Apply is mandatory; Reset restores the default list | No | 25-35 min | SOW-I2679 - Filters |
| 11 | `npm run test:i2679:filters:headed -- -g "TC21 -"` | TC21 | BA 1, BA 2 | Same as TC20 without the BA filter. | Same checks; Status includes Expired | No | 25-35 min per BA | SOW-I2679 - Filters |
| 12 | `npm run test:i2679:export:headed` | TC24 + TC36 | Operations Manager, BA 1, BA 2 | Runs rows 13 and 14 below. | See rows 13 and 14 | No (read only) | 15-25 min | SOW-I2679 - Reports Export |
| 13 | `npm run test:i2679:export:headed -- -g "TC24 -"` | TC24 | Operations Manager | 1. Reads the SOW List for the month. 2. SOW > Reports: sets the month dates, Export Excel. 3. Same for the previous month. 4. Dates with no SOWs. | "N SOWs found" = SOW List; Excel: one row per SOW, no missing / extra / duplicate, same values as SOW List, no Expired, newest first, column count as announced; empty dates give 0 / no rows | No | 5-10 min | SOW-I2679 - Reports Export |
| 14 | `npm run test:i2679:export:headed -- -g "TC36 -"` | TC36 | BA 1, BA 2 | Same as TC24 for each BA. | Same checks against the BA's own SOW List; Expired included; only the BA's own SOWs | No | 5-10 min per BA | SOW-I2679 - Reports Export (BA) |
| 15 | `npm run test:i2679:access:headed` | TC25-TC34 | 10 logins (OM OB, BA 1, BA 2, Admin OB, Admin MLL, IT OPS OB / MLL / IB, Operations IB / MLL) | For each login: log in, look for the SOW menu, then open /sow/list, /sow/dashboard, /sow/reports by address, log out. | Outbound logins and BAs: menu shown and the 3 pages open. MLL / Inbound logins: menu hidden and the 3 addresses blocked | No | 5-10 min | SOW-I2679 - Menu Access |
| 16 | `npm run test:i2679:access:headed -- -g "TC29 -"` | One login (TC25..TC34) | That login only | Same as row 15 for one login (change the TC number). | Same | No | 1 min | SOW-I2679 - Menu Access |
| 17 | `npx playwright test --config=playwright.dealer.config.ts tests/SOW -g "TC14 -" --headed` | TC14 | BA 1, BA 2, Operations Manager | Each BA creates 1 SOW; Operations Manager checks both; each BA checks the other's is not listed. | Every column of both SOWs; BA isolation | Yes - 2 SOWs | 5-8 min | SOW-I2679 - Workflow |
| 18 | `npx playwright test --config=playwright.dealer.config.ts tests/SOW -g "TC15 -" --headed` (or TC16) | TC15 / TC16 | Operations Manager Inbound / MLL | Logs in, looks for the SOW menu and opens the SOW List address. | No SOW menu, no SOW List | No | 1-2 min | SOW-I2679 - Access |
| 19 | `npx playwright test --config=playwright.dealer.config.ts tests/SOW -g "TC01 -" --headed` (TC01..TC13) | One old BRD test | BA, Operations | Old BRD flows (create, edit, approve, reject, delete, counts, tracking, audit, expiry). Superseded by TC17 / TC22 / TC24 / TC35 / TC18. | As per the BRD | Some | varies | SOW-I2679 - Workflow / Features |
| 20 | `npm run test:i2679` | Every SOW test | All | Runs everything above in one go. | Everything | Yes - many SOWs | several hours | (one report per test) |
| 21 | `npm run report` | - | - | Opens the latest Execution Summary in the browser. | - | No | seconds | Dealer Portal - Execution Summary |

Without `:headed` (e.g. `npm run test:i2679:om`) the same test runs without showing the browser.

## 1. Every test case in one table

| TC | Report title | Feature | Logins | What is checked | Command | Creates data in QA? | Last result (2026-12-10) |
|---|---|---|---|---|---|---|---|
| TC17 | SOW-I2679 - SOW Creation, Approval, Rejection, Update and Approval | SOW Creation + Operations Manager actions | BA 1, BA 2, Operations Manager | BA 1 creates 2, BA 2 creates 1; Operations Manager Rejects one (500-character reason), Approves one, Updates and Approves one; each checked as Operations Manager and as the BA (SOW List, Preview, History old -> new) | `npm run test:i2679:om:headed` | Yes - 3 SOWs | PASS (275 checks, SOWs 208-210) |
| TC35 | SOW-I2679 - SOW Creation, BA Edit, Approval, Rejection, Update and Approval, getDetails API | BA Edit + Operations Manager actions + icons + API + negative cases | BA 1, BA 2, Operations Manager, getDetails API | 2 SOWs per BA, each BA edits one; one SOW with a changed Trailer Type; Operations Manager: Update and Approve / Reject / Approve / Update and Approve; Edit/Delete disabled afterwards; getDetails API returns the latest data (Rejected and old versions not returned); negative cases | `npm run test:i2679:api:headed` | Yes - 4 SOWs | PASS (SOWs 219-222) |
| TC22 | SOW-I2679 - Upload flow | BA bulk upload + Operations Manager actions | BA 1, Operations Manager | Live 7-column template; valid rows created, error rows refused with the error file (vehicle / trailer type / GPS / driver checked against LF masters); Operations Manager Rejects, Approves, Updates and Approves the uploaded SOWs; checked as Operations Manager and BA | `npm run test:i2679:upload:headed -- -g "TC22 -"` | Yes - valid rows | PASS (100 checks) |
| TC23 | SOW-I2679 - Upload flow | BA upload file checks | BA 1 | Wrong file type, changed header, empty file, more than 200 rows, all rows invalid, template download | `npm run test:i2679:upload:headed -- -g "TC23 -"` | No | PASS |
| TC18 | SOW-I2679 - Dashboard | Dashboard | Operations Manager | Cards, zones, donut = SOW List (Expired NOT counted), current and previous month | `npm run test:i2679:dashboard:headed -- -g "TC18 -"` | No (read only) | PASS |
| TC19 | SOW-I2679 - Dashboard | Dashboard | BA 1, BA 2 | Same as TC18 for the BA's own SOWs (Expired counted) | `npm run test:i2679:dashboard:headed -- -g "TC19 -"` | No (read only) | PASS |
| TC20 | SOW-I2679 - Filters | SOW List filters | Operations Manager | Plant, Lane, BA, Status, Trailer, Last Month - every filter alone and every combination; Apply mandatory; Reset | `npm run test:i2679:filters:headed -- -g "TC20 -"` | No (read only) | Some cases failed: SOWs expired during the run (not a filter defect); BA filter missing SHRI BALAJI ROADWAYS (defect) |
| TC21 | SOW-I2679 - Filters | SOW List filters | BA 1, BA 2 | Same as TC20 without the BA filter; Status includes Expired | `npm run test:i2679:filters:headed -- -g "TC21 -"` | No (read only) | PASS (BA 1) |
| TC24 | SOW-I2679 - Reports Export | Reports Export | Operations Manager | "N SOWs found" = SOW List; Excel one row per SOW, same values, no Expired; current, previous month and dates without SOWs | `npm run test:i2679:export:headed -- -g "TC24 -"` | No (read only) | FAIL - only on the column count (screen says 17, Excel has 29) |
| TC36 | SOW-I2679 - Reports Export (BA) | Reports Export | BA 1, BA 2 | Same as TC24 against the BA's own SOW List; Expired included; only the BA's own SOWs | `npm run test:i2679:export:headed -- -g "TC36 -"` | No (read only) | NOT RUN YET (new) |
| TC25 | SOW-I2679 - Menu Access | Menu access | Operations Manager Outbound | SOW menu shown, SOW pages open | `npm run test:i2679:access:headed -- -g "TC25 -"` | No | NOT RUN YET after the login fix |
| TC26 | SOW-I2679 - Menu Access | Menu access | BA 1 | SOW menu shown, SOW pages open | `npm run test:i2679:access:headed -- -g "TC26 -"` | No | NOT RUN YET |
| TC27 | SOW-I2679 - Menu Access | Menu access | BA 2 | SOW menu shown, SOW pages open | `npm run test:i2679:access:headed -- -g "TC27 -"` | No | NOT RUN YET |
| TC28 | SOW-I2679 - Menu Access | Menu access | Admin Outbound | SOW menu shown, SOW pages open | `npm run test:i2679:access:headed -- -g "TC28 -"` | No | NOT RUN YET |
| TC29 | SOW-I2679 - Menu Access | Menu access | Admin MLL | SOW menu hidden, SOW addresses blocked | `npm run test:i2679:access:headed -- -g "TC29 -"` | No | NOT RUN YET |
| TC30 | SOW-I2679 - Menu Access | Menu access | IT OPS Outbound | SOW menu shown, SOW pages open | `npm run test:i2679:access:headed -- -g "TC30 -"` | No | NOT RUN YET |
| TC31 | SOW-I2679 - Menu Access | Menu access | IT OPS MLL | SOW menu hidden, SOW addresses blocked | `npm run test:i2679:access:headed -- -g "TC31 -"` | No | NOT RUN YET |
| TC32 | SOW-I2679 - Menu Access | Menu access | IT OPS Inbound | SOW menu hidden, SOW addresses blocked | `npm run test:i2679:access:headed -- -g "TC32 -"` | No | NOT RUN YET |
| TC33 | SOW-I2679 - Menu Access | Menu access | Operations Inbound | SOW menu hidden, SOW addresses blocked | `npm run test:i2679:access:headed -- -g "TC33 -"` | No | PASS 11-Dec-2026 - menu hidden, 3 addresses blocked (lands on /misReports, not checked) |
| TC34 | SOW-I2679 - Menu Access | Menu access | Operations MLL | SOW menu hidden, SOW addresses blocked | `npm run test:i2679:access:headed -- -g "TC34 -"` | No | PASS 11-Dec-2026 - menu hidden, 3 addresses blocked (lands on /misReports, not checked) |
| TC14 | SOW-I2679 - Workflow | Visibility between BAs | BA 1, BA 2, Operations Manager | Each BA sees only its own SOW; Operations Manager sees both with every detail | `npx playwright test --config=playwright.dealer.config.ts tests/SOW -g "TC14 -" --headed` | Yes - 2 SOWs | PASS |
| TC15 | SOW-I2679 - Access | Access (old) | Operations Manager Inbound | No SOW menu, no SOW List | `npx playwright test --config=playwright.dealer.config.ts tests/SOW -g "TC15 -" --headed` | No | FAIL - Inbound sees the SOW menu (defect) |
| TC16 | SOW-I2679 - Access | Access (old) | Operations Manager MLL | No SOW menu, no SOW List | `npx playwright test --config=playwright.dealer.config.ts tests/SOW -g "TC16 -" --headed` | No | FAIL - MLL sees the SOW menu (defect) |
| TC01-TC06 | SOW-I2679 - Workflow | Old BRD flows (create, edit, approve, reject, delete) | BA, Operations | Written from the BRD before QA went live; replaced by TC17 / TC35 | `npx playwright test --config=playwright.dealer.config.ts tests/SOW -g "TC01 -" --headed` (TC01..TC06) | Yes | NOT RERUN after the portal changes |
| TC07-TC13 | SOW-I2679 - Features | Old BRD features (counts, upload, tracking, reports, dashboard, audit, expiry) | BA, Operations | Written from the BRD; TC07 obsolete (counts moved to the Dashboard), TC08/10/11 replaced by TC22/TC24/TC18 | `npx playwright test --config=playwright.dealer.config.ts tests/SOW -g "TC09 -" --headed` (TC07..TC13) | Some | NOT RERUN |
| ALL | - | Everything above | All | All SOW tests (several hours, many SOWs created) | `npm run test:i2679` | Yes | - |

## 2. Negative cases (inside TC35) - what we got

| Area | Case | Expected | What the portal / API did | Result |
|---|---|---|---|---|
| Reject popup | Reason empty | Not rejected | "Please enter the reason for rejecting this SOW", popup stays open | PASS |
| Reject popup | Reason only spaces | Not rejected | Same message | PASS |
| Reject popup | Typing past 500 characters (507) | Max 500 kept | 500 kept, counter "500 / 500" | PASS |
| Reject popup | Pasting 600 characters | Max 500 kept | 500 kept, counter "500 / 500" | PASS |
| Reject popup | Closed without rejecting | Still Pending | Pending | PASS |
| Edit by address | Operations Manager / BA opens /sow/list/edit/<id> of an Approved, Rejected or Updated and Approved SOW | Blocked | Redirected to SOW List, "Only a pending SOW can be edited" | PASS |

The getDetails API is called only with the documented request (yyyy-mm-dd date, plant code, valid API-KEY). It is checked only for the Approved and Updated and Approved SOWs: the SOW must be returned with the latest data. No changed formats or negative API requests.

## 3. Defects and open points found

| # | Area | Finding | Found in |
|---|---|---|---|
| 1 | Access | Inbound and MLL Operations Manager see the SOW menu | TC15 / TC16 |
| 2 | Filters | Operations Manager BA filter has no SHRI BALAJI ROADWAYS (it is in the BA Name column) | TC20 |
| 3 | Filters | BA login: Plant filter sent to the server but ignored | TC21 |
| 4 | Filters | Next page applies a filter chosen without Apply | TC20 |
| 5 | Reports Export | Screen says 17 columns, Excel has 29 | TC24 |
| 6 | Reports Export | Date filter sends only today's date (earlier finding) | TC24 |
| 7 | Upload | Driver overlap message names a slot that does not overlap (SOW 191 20:30-21:00 vs 07:00-07:30) | TC22 |
| 8 | Upload | Driver Prashant (has a licence) gets "no licence number and DOB" | TC22 |
| 9 | Upload | ZZ test vehicles in LF masters (probably added by the earlier upload bug) | TC22 |
| 10 | getDetails API | Invalid date returns HTTP 500 with database error text | TC35 |
| 11 | getDetails API | Asking for date D also returns SOWs of D+1 - confirm the rule | TC35 |
| 12 | getDetails API | Empty plant_id returns data | TC35 |
| 13 | Coverage | Opening another BA's PENDING SOW by its Edit address is not tested yet (only closed SOWs) | TC35 |

## 4. Suggested order for a full regression

| Step | Command | Why this order |
|---|---|---|
| 1 | `npm run test:i2679:access` | Quick, read only |
| 2 | `npm run test:i2679:om` | TC17 - creates SOWs |
| 3 | `npm run test:i2679:api` | TC35 - creates SOWs |
| 4 | `npm run test:i2679:upload` | TC22 / TC23 - creates SOWs |
| 5 | `npm run test:i2679:dashboard` | Checks the counts including the new SOWs |
| 6 | `npm run test:i2679:filters` | Long (25-35 min per login) |
| 7 | `npm run test:i2679:export` | TC24 + TC36 |
| 8 | `npm run report` | Opens the latest summary |

## 5. Settings in .env (no passwords shown)

| Setting | Used by | Meaning |
|---|---|---|
| SOW_BA_USERNAME / SOW_BA2_USERNAME (+ passwords) | All BA tests | BA 1 = DURGA LOGISTICS, BA 2 = SHRI BALAJI ROADWAYS |
| SOW_ACCESS_* | TC25-TC34 | Admin / IT OPS / Operations logins |
| SOW_API_URL, SOW_API_KEY | TC35 | getDetails API (key never shown in reports) |
| SOW_UPLOAD_DRIVER_NO_LICENCE, SOW_UPLOAD_VEHICLES, SOW_UPLOAD_TRAILER_NO_TYPE | TC22 | Upload test data (drivers / vehicles) |
| SOW_STATUS_WAIT_SEC (120) | TC17, TC22, TC35 | Wait for a status change |
| SOW_TIMEOUT_MIN / SOW_API_TIMEOUT_MIN (45) / SOW_FILTER_TIMEOUT_MIN (90) / SOW_DASH_TIMEOUT_MIN (30) | Each test | Time limits |
| SOW_FILTER_VALUES_PER_FILTER (3) | TC20 / TC21 | Values tried per filter |
