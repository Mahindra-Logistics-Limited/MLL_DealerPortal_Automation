import { test } from '../../../fixtures/auth.fixture';
import { outboundConfig } from '../../../config/outbound.config';
import { pendingSowData } from '../../../config/sow.config';
import { sowUploadConfig } from '../../../config/sowUpload.config';
import { SowUploadFlow } from '../../../pages/flows/SowUploadFlow';
import { labelAllure } from '../../../utilities/allureLabels';

/**
 * I2679 - BA SOW bulk upload (file upload), run on QA 2026-12-09/10. Captions and expected errors are in
 * config/sowUpload.config.ts.
 *
 * Ticket "Template Changes and LF Master Validations": the Download Template has 7 columns (Trailer Type, Driver Name,
 * Driver Licence No and Driver DOB removed). The upload files are written from the template downloaded in the run.
 * Trailer Type and GPS come from the vehicle in LF masters, the driver details from the driver in LF masters; a
 * 12-digit mobile starting with 91 is the 10-digit mobile.
 *
 * TC22 - BA 1 uploads 3 valid rows (one with the mobile as 91 + 10 digits) mixed with one row per error case (plant,
 *        dates, slots, vehicle not in LF masters / without Trailer Type, lanes, mobile format, driver not in LF
 *        masters / without Licence or DOB, and in-file duplicates of a trailer and of a driver):
 *   - the Download Template has the 7 columns, the 4 removed columns are gone;
 *   - each created SOW shows the Trailer Type, GPS and driver details from LF masters (SOW Preview);
 *   - the valid rows are created (BA SOW List: count + per trailer), the rows with errors are not;
 *   - SOW_Upload_Errors is downloaded at once with ONLY the rows with errors, each with its exact error;
 *   - the same valid rows uploaded again are all refused (overlap with the SOWs just created);
 *   - Operations Manager: the 3 SOWs are listed (Pending), the rows with errors are not; Reject (500 characters),
 *     Approve, Update and Approve; validated again as the Operations Manager and as the BA (SOW List + SOW Preview);
 *   - BA 2: none of BA 1's uploaded SOWs is listed.
 * TC23 - BA 1, file-level negatives: .csv file, changed header, header only, more than 200 rows, every row invalid
 *        (nothing is created), and the Download Template has the 7 columns.
 */
const TICKET = sowUploadConfig.ticket;
test.use({ scenarioConfig: { ...outboundConfig, scenarioId: `${TICKET}_SOW_UPLOAD`, title: `${TICKET} SOW bulk upload` } });

test.describe(`${TICKET} - BA SOW bulk upload`, () => {
  test.setTimeout(Number(process.env.SOW_UPLOAD_TIMEOUT_MIN ?? 45) * 60_000);

  const annotate = async (id: string, who: string) => {
    const info = test.info();
    info.annotations.push({ type: 'company', description: 'SOW' });
    info.annotations.push({ type: 'reportTitle', description: `SOW-${TICKET} - Upload flow` });
    info.annotations.push({ type: 'scenarioId', description: `${TICKET}_${id}` });
    info.annotations.push({ type: 'testCaseId', description: TICKET });
    info.annotations.push({ type: 'loggedInAs', description: who });
    await labelAllure({ company: 'SOW', flow: `${TICKET} SOW bulk upload`, scenarioId: `${TICKET}_${id}`, role: who });
    const missing = pendingSowData();
    test.skip(missing.length > 0, `PENDING TEST DATA: ${missing.join(', ')}`);
  };

  test('TC22 - BA uploads valid rows and rows with errors; Operations Manager rejects, approves, updates and approves', async ({ scenario }) => {
    await annotate('TC22', 'BA 1 + Outbound Operations Manager + BA 2');
    const f = new SowUploadFlow(scenario);
    try {
      await f.login('ba');
      await f.uploadValidAndInvalid();
      await f.logout('ba');

      await f.login('ops');
      await f.opsSeesUpload();
      const finalStatus = await f.opsReview();
      await f.logout('ops');

      // BA: every uploaded SOW with its final status (SOW List + SOW Preview).
      await f.login('ba');
      await f.sow.openSow('ba');
      for (const [id, status] of Object.entries(finalStatus)) await f.validate('ba', id, status);
      await f.logout('ba');

      // BA 2: BA 1's uploaded SOWs must NOT be listed (a BA sees only its own SOWs).
      if (process.env.SOW_BA2_USERNAME?.trim()) {
        await f.sow.login('ba2');
        await f.sow.openSow('ba2');
        const allIds = [...new Set([...f.uploaded.map((v) => v.sowId).filter((x): x is string => !!x), ...Object.keys(finalStatus)])];
        for (const id of allIds) await f.sow.continueAfter('ba2', id, 'Not listed for BA 2', () => f.sow.expectVisibility('ba2', id, '', false, "BA 1's uploaded SOW"));
        await f.sow.logout('ba2');
      }
      f.sow.logResults();
    } finally {
      await f.attach();
    }
  });

  test('TC23 - BA upload: wrong file type, changed header, empty file, more than 200 rows, every row invalid', async ({ scenario }) => {
    await annotate('TC23', 'BA 1');
    const f = new SowUploadFlow(scenario);
    try {
      await f.login('ba');
      await f.fileLevelNegatives();
      await f.logout('ba');
    } finally {
      await f.attach();
    }
  });
});
