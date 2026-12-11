# Run Commands: Dealer Portal Tests

Run every command from the project folder `d:\LF_Tasks_Automation` in PowerShell.

- **Companies:** Inbound (IB), Outbound (OB), MLL
- **Login types:** Customer, Operations Manager (OM)
- **Run one login type:** add `-- -g "Customer -"` or `-- -g "Operations Manager -"` to any `npm run` command below.
- **Run one command at a time.** Parallel runs use the same portal data and clash.

---

## 1. Create Indent till Dispatch

**Flow:** Login, Create Indent, Logout, Login as the assigning role, Search Indent, View LR Details, Assign Driver / BA / GPS / Vehicle, check ULIP, Dispatch Trip, Logout.

### All companies (IB + OB + MLL)

| Command | Description |
|---|---|
| `npm run test:assign:headed` | All companies, both login types |
| `npm run test:assign:headed -- -g "Customer -"` | All companies, Customer login only |
| `npm run test:assign:headed -- -g "Operations Manager -"` | All companies, OM login only |

### One company

| Command | Description |
|---|---|
| `npm run test:assign:ib:headed` | Inbound, both login types |
| `npm run test:assign:ib:headed -- -g "Customer -"` | Inbound, Customer login |
| `npm run test:assign:ib:headed -- -g "Operations Manager -"` | Inbound, OM login |
| `npm run test:assign:ob:headed` | Outbound, both login types |
| `npm run test:assign:ob:headed -- -g "Customer -"` | Outbound, Customer login |
| `npm run test:assign:ob:headed -- -g "Operations Manager -"` | Outbound, OM login |
| `npm run test:assign:mll:headed` | MLL, both login types |
| `npm run test:assign:mll:headed -- -g "Customer -"` | MLL, Customer login |
| `npm run test:assign:mll:headed -- -g "Operations Manager -"` | MLL, OM login |
| `npm run test:i2670:headed` | Test case I2670 for IB, MLL and OB: Create Indent, then assign Driver, Vehicle, BA and GPS |

### Indent already created (assign and dispatch only)

This skips Create Indent and uses the Indent ID you give.

```powershell
$env:INDENT_ID="<indent id>"; npm run test:assign:ib:headed -- -g "Customer -"; Remove-Item Env:INDENT_ID
```

---

## 2. Create Indent with Assign Driver / BA Combinations (Operations Manager only)

**Flow:** One OM login, then for each combination: Create Indent with BA / Driver / GPS / Vehicle, check View LR Details. One logout at the end. These tests don't dispatch.

**Login type:** Operations Manager only. Combination tests don't run with the Customer login.

**Rule checked at Next:** Driver and Vehicle must be given together. If only one is given, the portal refuses the indent and the red message is checked. BA and GPS are optional.

| Command | Company | Description |
|---|---|---|
| `npm run test:combinations:headed` | All (IB + MLL + OB) | All 3 combination specs, one after another |
| `npm run test:combinations:ib:om:headed` | Inbound | 7 major combinations (CMB-01, 22, 24, 08, 15, 07, 02) |
| `npm run test:combinations:mll:om:headed` | MLL | 7 major combinations (CMB-01, 22, 24, 08, 15, 07, 02) |
| `npm run test:combinations:ob:om:headed` | Outbound (Own Power) | 5 combinations; Own Power has no Vehicle field (OPW-04, 06, 08, 11, 12) |

### Selected combinations only

```powershell
$env:COMBOS="CMB-08,CMB-22"; npm run test:combinations:mll:om:headed; Remove-Item Env:COMBOS
```

`Remove-Item` clears the variable so the next run isn't affected. Use `CMB-xx` IDs for IB and MLL, and `OPW-xx` IDs for Outbound.

**Results:** an Excel workbook for each run is saved in `reports/dealer/combinations/`.

---

## 3. I2679: SOW Management (BA and Operations)

**Specs:** `tests/SOW/I2679_SOW_Workflow.spec.ts` (TC01 to TC06, TC14) and `tests/SOW/I2679_SOW_Features.spec.ts` (TC07 to TC13).

**Flow:** Each test case creates its own SOW with the BA login, so every case runs on its own. Operations (OM by default) then edits, approves or rejects it, and the BA checks the result. Each login is logged out at the end of its part, and also when a step fails.

**Setup in `.env`:**
- BA logins: `SOW_BA_USERNAME` / `SOW_BA_PASSWORD`, and a second BA, `SOW_BA2_USERNAME` / `SOW_BA2_PASSWORD`, for TC14.
- Test data: `SOW_PLANT`, `SOW_TRAILER_NUMBER`, `SOW_LANE1`, `SOW_LANE2` and `SOW_LANE2_EDIT`. BA 2 uses its own trailer, `SOW_BA2_TRAILER_NUMBER`.
- Optional: `SOW_TRAILER_TYPE` and `SOW_TIME_SLOT`, and `SOW_DRIVER` or `SOW_BA2_DRIVER`.

While a required value is missing, the cases are reported as **skipped**, with the list of missing values.

**How the Create SOW form is filled (rules agreed 2026-12-07):**
- **Operations Manager:** the **Outbound** Operations Manager (`OUTBOUND_OPERATIONS_MANAGER_*`). SOW is Outbound only. TC15 and TC16 check that the Inbound and MLL Operations Managers can't see SOW.
- **Dropdowns:** searched by **name only**. "LUCKNOW (NORTH 1)" is searched as "LUCKNOW": pasted first, then typed letter by letter.
- **Reporting Date and Time Slot:** the date is **today**. The slot is the first one that **starts after the current time**; on an "overlapping slot" message, the next future slot is tried.
- **GPS Device / SIM Tracking:** not touched; the portal fills GPS from the Trailer Number.
- **Driver:** the first driver, if none is configured. QA defect: the portal won't save an SOW without a driver.
- **Stored details:** the SOW ID is read from the top-right message ("SOW ID:-98"). Each SOW's data and BA login are stored as `sow-<id>.json` and attached to the report, then checked column by column in the Outbound Operations Manager's listing.

| Command | Description |
|---|---|
| `npm run test:i2679:headed` | All 14 SOW test cases (TC01 to TC14), browser visible |
| `npm run test:i2679` | All 14 SOW test cases, headless |
| `npm run test:i2679:headed -- -g "TC15\|TC16"` | Inbound and MLL Operations Managers must not see the SOW menu or open the SOW list. Currently **fails**: both see it. |
| `npm run test:i2679:headed -- -g "TC14"` | **Passed on QA.** Each of the two BAs creates an SOW. The Operations Manager sees both, as Pending with the right BA name. Neither BA sees the other's SOW. |
| `npm run test:i2679:om:headed` (headless: `npm run test:i2679:om`) | **TC17.**
- **Create:** BA 1 creates 2 SOWs and BA 2 creates 1, each with a different pickup slot.
- **Trailers:** random numbers from `testData/sow-trailers.txt`, typed into the search (it needs 4+ characters). If none is found, a random 4-character prefix is searched.
- **Operations Manager:** rejects one (500-character reason) and approves one. On the third it changes **every editable field** (Trailer, Lane 1, Lane 2, Reporting Date, Time Slot, Driver; Plant is locked) and updates it.
- **Checks:** the SOW List as the Operations Manager and as each BA, then the SOW Preview of the updated SOW, including its History of old → new values.
- **Report:** `npm run report` shows one tile per SOW (PASS/FAILED), then one section per SOW ID with old vs new data, the action, a donut and what failed.

Known QA issues:
- After the update the status must be "Updated and Approved" (fixed in QA 2026-12-08; before it showed "Approved").
- A driver without a Date of Birth can't be saved (HTTP 500 driverDob).
- The History shows Trailer Type as IDs.
- After a "No trailers found" search the search box disappears until the form is reloaded. |
| `npm run test:i2679:dashboard:headed` (headless: `npm run test:i2679:dashboard`) | **TC18 (Operations Manager) and TC19 (BA 1 and BA 2): SOW Dashboard against the SOW List, read only.** For the current and the previous month, every page of the SOW List is read ("This Month" / "Last Month"). The status and zone counts are compared with the dashboard's cards, donut and zone tiles, and each card's arrow must open the SOW List with the same count. The Operations Manager never counts Expired; BAs do. If something differs, the month is read again once (a SOW can expire mid-check) and any SOWs that changed are named. Files: `tests/SOW/I2679/`. |
| `npm run test:i2679:filters:headed` (headless: `npm run test:i2679:filters`) | **TC20 (Operations Manager) and TC21 (BA 1): SOW List filters, read only.** Every filter on its own (every Status, the 3 most used Plant / Lane / BA / Trailer values: `SOW_FILTER_VALUES_PER_FILTER`), every combination of 2+ of Plant, Lane, BA (Operations Manager only), Status, Trailer Number, Last Month with each filter and with all, Apply is mandatory, and Reset shows the default records. Each result is checked against the full month list (every page); the report shows the test data, every case's values, expected vs shown SOWs and PASS/FAILED. About 50 cases per login (~25-35 min each; time limit `SOW_FILTER_TIMEOUT_MIN`, default 90). Known QA defect: for a BA login the Plant filter is sent but ignored by the server. |
| `npm run test:i2679:upload:headed` (headless: `npm run test:i2679:upload`) | **TC22 / TC23: BA SOW bulk upload (NOT RUN YET - the upload is not live in QA).** TC22: a file generated from `testcases/SOW_Upload_Template.xlsx` with 3 valid rows and one row per error case; valid rows created, rows with errors not created and returned at once in SOW_Upload_Errors with their error; same rows again refused; Operations Manager sees the 3 (not the invalid ones), Rejects / Approves / Updates and Approves, validated again as Operations Manager and BA. TC23: .csv, changed header, empty file, 201 rows, all rows invalid, template download. Captions and expected errors: `config/sowUpload.config.ts`. **Creates 3 SOWs in QA.** |
| `npm run test:i2679:export:headed` (headless: `npm run test:i2679:export`) | **TC24 (Operations Manager) and TC36 (BA 1 + BA 2): SOW > Reports, Export SOW report, read only.** One login only: `-- -g "TC24 -"` or `-- -g "TC36 -"`. For a BA the Excel is compared with the BA's own SOW List (Expired included; another BA's SOW would show as an extra row). Current and previous month: "N SOWs found" = SOW List, Export Excel row per SOW, columns announced, dates, no Expired, newest first (`SOW_EXPORT_NEWEST_BY=sowId|reportingDate`), every common column = SOW List; dates without SOWs. |
| `npm run test:i2679:access:headed` (headless: `npm run test:i2679:access`) | **TC25–TC34: SOW menu access (ticket "SOW Menu Access Issue"), read only.** One test per login. The Outbound Operations Manager, BA 1, BA 2, Admin OB and IT OPS OB see SOW > Dashboard / SOW List / Reports, and /sow/list, /sow/dashboard and /sow/reports open. Admin MLL, IT OPS MLL, IT OPS IB, Operations IB and Operations MLL see no SOW menu, and those addresses are blocked. Logins: `SOW_ACCESS_*` in `.env`. Change one expected result with `SOW_ACCESS_EXPECT_<KEY>=visible|hidden`. |
| `npm run test:i2679:api:headed` (headless: `npm run test:i2679:api`) | **TC35: BA Edit, Edit / Delete icons and the getDetails API.** BA 1 and BA 2 create 2 SOWs each (Edit / Delete enabled while Pending) and edit one each (Lane 1, Lane 2, Reporting Date, Time Slot; created vs modified data in the report). Operations Manager: Update and Approve, Reject, Approve, Update and Approve; afterwards Edit / Delete must be disabled for the Operations Manager and the BA. Then `getDetails` (`SOW_API_URL`, `SOW_API_KEY`) for each plant and date: each SOW found by Vehicle No + Reporting Date + Reporting Time among all records (no SOW ID in the response), every field compared with the latest data, Rejected and old versions not returned, plus plant filter, unknown plant and API-key checks. **Creates 4 SOWs in QA.** Time limit `SOW_API_TIMEOUT_MIN` (default 45). |
| `npm run test:i2679:headed -- -g "TC01"` | BA creates an SOW: Pending, BA Edit/Delete allowed, filters, visible to Operations, Operations cannot create |
| `npm run test:i2679:headed -- -g "TC02"` | Operations edits (Plant locked) and saves: stays Pending, BA sees the change |
| `npm run test:i2679:headed -- -g "TC03"` | Operations edits and approves in one step: Approved, BA cannot edit or delete |
| `npm run test:i2679:headed -- -g "TC04"` | Operations approves from the listing: Approved for both logins |
| `npm run test:i2679:headed -- -g "TC05"` | Operations rejects: reason is mandatory, shown in Operations Remarks, hidden from BA |
| `npm run test:i2679:headed -- -g "TC06"` | BA edits, then deletes, their own Pending SOW |
| `npm run test:i2679:headed -- -g "TC07"` | Status counts (Pending / Approved / Rejected / Expired) match the listing and go up when an SOW is created |
| `npm run test:i2679:headed -- -g "TC08"` | Bulk upload: 1 valid and 1 invalid row; summary shows 2 / 1 / 1; error report holds the invalid row with its reason |
| `npm run test:i2679:headed -- -g "TC09"` | Vehicle tracking: location icon shows Current, Destination and Live GPS location (or a "not available" message) |
| `npm run test:i2679:headed -- -g "TC10"` | Reports: BA and Operations downloads contain the required columns and the new SOW |
| `npm run test:i2679:headed -- -g "TC11"` | Dashboard: overall and zone Planned / Actual / Pending, Pending % colour, month filter, card drill-down |
| `npm run test:i2679:headed -- -g "TC12"` | Audit history: Created, Edited (old and new Lane 2) and Rejected (reason), each with a date and time |
| `npm run test:i2679:headed -- -g "TC13"` | Automatic expiry: a Pending SOW becomes Expired after its reporting time; no action allowed; one audit entry. Takes about 25 minutes. |

**Optional settings in `.env`:**
- `SOW_UPLOAD_TRAILER_NUMBER`: trailer used for the upload test. Defaults to `SOW_TRAILER_NUMBER`.
- `SOW_UPLOAD_TRAILER_NO_TYPE`: a vehicle in LF masters with no Trailer Type configured. TC22 checks that the upload rejects it. If empty, the case is listed as not run.
- `SOW_UPLOAD_DRIVER_NO_LICENCE`: the mobile of a driver in LF masters with no Licence No or DOB. TC22 checks that the upload rejects it. If empty, the case is listed as not run.
- `SOW_EXPIRY_LEAD_MINUTES`: minutes until the expiry test's reporting time (default 5).
- `SOW_EXPIRY_WAIT_MINUTES`: how long the expiry test waits for Expired (default 20).
- `SOW_REPORTS_MENU_PATH` and `SOW_DASHBOARD_MENU_PATH`: menu captions, separated by `>`.

**Not automated yet:**
- An Operations login without the plant, to check the unauthorised-plant rule.
- The monthly BA Planning upload, because its template hasn't been supplied.
- The VAHAN call, which happens in the backend.

To use the Operations login instead of OM: `$env:SOW_OPS_ROLE="operations"; npm run test:i2679:headed; Remove-Item Env:SOW_OPS_ROLE`

---

## 4. Create Indent only (no assignment)

| Command | Description |
|---|---|
| `npm run test:inbound:headed` | Inbound, Customer + OM |
| `npm run test:outbound:headed` | Outbound, Customer + OM |
| `npm run test:mll:headed` | MLL, Customer + OM |
| `npm run test:headed` | All companies, Customer + OM |
| `npm run test:all` | All companies, headless (no browser window) |

---

## 5. Other useful commands

| Command | Description |
|---|---|
| `npm run test:smoke` | Login and logout tests |
| `npm run test:list` | Lists every test without running any |
| `npm run test:debug` | Inbound Create Indent in the Playwright debugger |
| `npx playwright test --config=playwright.dealer.config.ts <spec path> --headed` | Runs one spec file |
| `npx playwright test --config=playwright.dealer.config.ts -g "<part of test title>" --headed` | Runs tests whose title matches |

---

## 6. Reports

| Command | Description |
|---|---|
| `npm run report` | Builds and opens the summary report |
| `npm run report:detail` | Opens the Playwright HTML report |
| `npm run allure:clean` | Deletes old Allure results (run before a fresh run) |
| `npm run allure:serve` | Builds and opens the Allure report |

**ULIP checks in the report:** in `npm run report`, click **View ULIP checks** (next to each Trip in the combinations table, or under *ULIP Validation* for Assign Driver & BA). A popup opens in the portal's layout: a green tick or red cross for every check, with its text. If the portal showed its own ULIP popup, a screenshot of it appears underneath. The same view is attached to each test as **ULIP checks** in the Playwright and Allure reports.
