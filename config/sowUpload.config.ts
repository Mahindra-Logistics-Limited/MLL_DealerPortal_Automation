/**
 * I2679 - SOW bulk upload (BA login) and SOW Reports export (Operations Manager login).
 *
 * Verified against QA 2026-12-09/10: upload message, SOW_Upload_Errors texts, the 7-column template (ticket "Template
 * Changes and LF Master Validations": Trailer Type / GPS / driver details come from LF masters) and the Reports export.
 * Error texts not seen yet (driver not in LF masters, vehicle without Trailer Type) are keyword regexes.
 */
/** "a|b|c;d|e|f" -> [[a,b,c],[d,e,f]] (empty when the variable is not set). */
const list = (name: string): string[][] =>
  (process.env[name] ?? '')
    .split(';')
    .map((x) => x.split('|').map((y) => y.trim()))
    .filter((x) => x[0]);

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

/** One negative row of the upload file: what is wrong and the error the SOW_Upload_Errors file must give it. */
export interface UploadErrorCase {
  key: string;
  /** Shown in the report: what is wrong with the row. */
  what: string;
  /** The error text of the row in SOW_Upload_Errors must match this (keywords; the exact text is shown in the report). */
  error: RegExp;
}

export const sowUploadConfig = {
  ticket: 'I2679',
  template: 'testcases/SOW_Upload_Template.xlsx',
  sheet: 'SOW Upload',
  masterSheet: 'Master Data',

  /** Columns of the "SOW Upload" sheet (header row 1), in order. */
  columns: {
    plant: 'Plant Code',
    date: 'Reported Date (DD-MM-YYYY)',
    slot: 'Reporting Slot',
    trailer: 'Trailer Number',
    trailerType: 'Trailer Type',
    lane1: 'Lane 1',
    lane2: 'Lane 2',
    driverName: 'Driver Name',
    mobile: 'Driver Mobile',
    licence: 'Driver Licence No',
    dob: 'Driver DOB (DD-MM-YYYY)',
  },
  /**
   * Columns REMOVED from the Download Template (ticket "Template Changes and LF Master Validations", QA 2026-12-10):
   * Trailer Type and GPS come from the vehicle in LF masters, the driver details from the driver in LF masters.
   * The downloaded template must not have them.
   */
  ignoredColumns: ['Trailer Type', 'Driver Name', 'Driver Licence No', 'Driver DOB (DD-MM-YYYY)'],
  /** The columns the Download Template must have, in this order (QA 2026-12-10). */
  templateColumns: ['Plant Code', 'Reported Date (DD-MM-YYYY)', 'Reporting Slot', 'Trailer Number', 'Lane 1', 'Lane 2', 'Driver Mobile'],
  /**
   * The upload files are written from the template downloaded from the portal in each run (so they always have the
   * live columns); this file is only the fallback when the screen offers no template download.
   */
  /** Errors column added to SOW_Upload_Errors (only the rows with errors). */
  errorsColumn: /^\s*errors?\s*$/i,
  errorsFileName: /SOW_Upload_Errors/i,
  maxRows: 200,

  /** Test data. Valid rows use the user's trailers (testData/sow-trailers.txt) and driver mobiles (sow-drivers.txt). */
  data: {
    plant: process.env.SOW_UPLOAD_PLANT?.trim() || process.env.SOW_PLANT?.trim() || 'A002',
    lane1: process.env.SOW_UPLOAD_LANE1?.trim() || (process.env.SOW_LANE1?.trim() || 'LUCKNOW').replace(/\s*\(.*\)\s*$/, ''),
    lane2: process.env.SOW_UPLOAD_LANE2?.trim() || (process.env.SOW_LANE2?.trim() || 'PUNE').replace(/\s*\(.*\)\s*$/, ''),
    /** Valid rows: 3 (Reject, Approve, Update and Approve by the Operations Manager). */
    validRows: 3,
    /** A valid row refused by the portal (e.g. its trailer already has a SOW in that slot) is fixed and uploaded again. */
    retries: num('SOW_UPLOAD_RETRIES', 2),
    /**
     * QA still REQUIRES Trailer Type, Driver Name, Driver Licence No and Driver DOB (2026-12-09), so they are filled for
     * the VALID rows until the portal drops them (user 2026-12-09: "fill them for now"). SOW_UPLOAD_FILL_REQUIRED=false
     * leaves them empty again. Trailer Type = the type the trailer already has in the SOW List (allowed at the plant);
     * the driver = a NEW test driver per row (new licence number, so no existing driver is updated).
     */
    fillRequired: process.env.SOW_UPLOAD_FILL_REQUIRED?.trim().toLowerCase() === 'true',
    /** Valid row whose Driver Mobile is written as 12 digits: "91" + the 10-digit mobile (ticket: the 91 is ignored). */
    mobile91ValidRow: 3,
    /** A vehicle that IS in LF masters but has NO Trailer Type set (optional: the case is listed as not run without it). */
    trailerNoType: process.env.SOW_UPLOAD_TRAILER_NO_TYPE?.trim().toUpperCase() || '',
    /**
     * Drivers that ARE in LF masters but have no Licence No and/or DOB: "mobile|what is missing", separated by ";".
     * Each is one row that must be rejected (SOW_UPLOAD_DRIVER_NO_LICENCE in .env).
     */
    driversIncomplete: list('SOW_UPLOAD_DRIVER_NO_LICENCE').map(([m, what]) => ({ mobile: m.replace(/\D/g, ''), what: what || 'no Licence No / DOB' })),
    /**
     * Vehicles of LF masters uploaded as rows that should be created: "number|Trailer Type|GPS|note", separated by ";"
     * (GPS "none" = no GPS device). The SOW must show that Trailer Type and GPS. When the Trailer Type is not serviced
     * at the plant (Plant Trailer Types sheet) the row must be rejected instead (SOW_UPLOAD_VEHICLES in .env).
     */
    extraVehicles: list('SOW_UPLOAD_VEHICLES').map(([no, type, gps, note]) => ({ trailer: no.toUpperCase(), type: type ?? '', gps: gps ?? '', note: note ?? '' })),
    /** Letters, spaces and dots only (QA: "Driver Name: only letters, spaces and dots are allowed (2 to 100 characters)"). */
    driverNamePrefix: process.env.SOW_UPLOAD_DRIVER_NAME?.trim() || 'AUTOMATION DRIVER',
    driverDob: process.env.SOW_UPLOAD_DRIVER_DOB?.trim() || '01-01-1990',
    /** Today's slots must start at least this many minutes from now. */
    leadMinutes: num('SOW_UPLOAD_LEAD_MIN', 90),
  },

  /**
   * Negative rows of the main upload (TC22). Every row has exactly ONE problem; the rest of the row is valid.
   * `error` = the portal's message for that problem, as seen in SOW_Upload_Errors on QA 2026-12-09 (one line per
   * problem, "<Column>: <message>"). trailerUnknown and dupDriver were not seen yet (hidden behind the required columns).
   */
  errorCases: [
    { key: 'plantMissing', what: 'Plant Code empty', error: /Plant Code:\s*is required/i },
    { key: 'plantUnknown', what: 'Plant Code not in the Master Data (ZZ99)', error: /Plant Code:.*is not a valid SOW plant/i },
    { key: 'datePast', what: 'Reported Date in the past (yesterday)', error: /Reported Date:.*is a past date/i },
    { key: 'dateFormat', what: 'Reported Date not DD-MM-YYYY (YYYY/MM/DD)', error: /Reported Date:.*is not a valid date, use DD-MM-YYYY/i },
    { key: 'dateInvalid', what: 'Reported Date that does not exist (31-02-YYYY)', error: /Reported Date:.*is not a valid date/i },
    { key: 'dateMissing', what: 'Reported Date empty', error: /Reported Date:\s*is required/i },
    { key: 'slotStarted', what: "Today with a Reporting Slot that has already started", error: /Reporting Slot:.*is in the past/i },
    { key: 'slotMissing', what: 'Reporting Slot empty', error: /Reporting Slot:\s*is required/i },
    { key: 'slotUnknown', what: 'Reporting Slot not in the Master Data (25:00 to 25:30)', error: /Reporting Slot:.*is not a valid reporting slot/i },
    { key: 'trailerMissing', what: 'Trailer Number empty', error: /Trailer Number:\s*is required/i },
    { key: 'trailerChars', what: 'Trailer Number with special characters', error: /Trailer Number:.*is not valid, use letters and digits only/i },
    { key: 'trailerLong', what: 'Trailer Number longer than 15 characters', error: /Trailer Number:.*is not valid.*15 characters/i },
    { key: 'trailerUnknown', what: 'Vehicle Number not in LF masters (valid format)', error: /Trailer Number:.*not in LF masters/i },
    { key: 'trailerNoType', what: 'Vehicle Number in LF masters, but its Trailer Type is not configured (SOW_UPLOAD_TRAILER_NO_TYPE)', error: /Trailer Number:.*trailer type.*(not (set|configured|mapped|available)|missing|empty|no trailer type)|Trailer Number:.*no trailer type/i },
    { key: 'lane1Missing', what: 'Lane 1 empty', error: /Lane 1:\s*is required/i },
    { key: 'laneUnknown', what: 'Lane 1 not in the Master Data (ATLANTIS)', error: /Lane 1:.*is not a valid lane/i },
    { key: 'lane2Missing', what: 'Lane 2 empty', error: /Lane 2:\s*is required/i },
    { key: 'sameLanes', what: 'Lane 1 and Lane 2 the same', error: /Lane 1 and Lane 2 cannot be same/i },
    { key: 'mobileShort', what: 'Driver Mobile with 9 digits', error: /Driver Mobile:.*is not valid, use a 10 digit mobile number or 12 digits starting with 91/i },
    { key: 'mobileLetters', what: 'Driver Mobile with letters', error: /Driver Mobile:.*is not valid, use a 10 digit mobile number or 12 digits starting with 91/i },
    { key: 'mobile11', what: 'Driver Mobile with 11 digits', error: /Driver Mobile:.*is not valid, use a 10 digit mobile number or 12 digits starting with 91/i },
    { key: 'mobile12Not91', what: 'Driver Mobile with 12 digits NOT starting with 91', error: /Driver Mobile:.*is not valid, use a 10 digit mobile number or 12 digits starting with 91/i },
    { key: 'driverUnknown', what: 'Driver Mobile (10 digits) of no driver in LF masters', error: /Driver Mobile:.*(not in LF masters|not found|does not exist|no driver)/i },
    { key: 'driverUnknown91', what: 'Driver Mobile 91 + 10 digits of no driver in LF masters', error: /Driver Mobile:.*(not in LF masters|not found|does not exist|no driver)/i },
    { key: 'driverNoLicence', what: 'Driver in LF masters without Licence No / DOB (SOW_UPLOAD_DRIVER_NO_LICENCE)', error: /Driver Mobile:.*(licen[cs]e|DOB|date of birth)/i },
    { key: 'dupTrailer', what: 'Same trailer as valid row 1, same date, overlapping slot (in the file)', error: /trailer .* already has a SOW in an overlapping slot/i },
    { key: 'dupDriver', what: 'Same driver mobile as valid row 2, same date, overlapping slot, another trailer (in the file)', error: /driver.*(overlapping|already)|already.*driver/i },
  ] as UploadErrorCase[],
  /** Uploading the same valid rows again: every row overlaps the SOW just created. */
  /** "trailer X already has a SOW in an overlapping slot" / "trailer X already has SOW ID 130 in slot 04:00 to 08:00". */
  existingOverlapError: /overlapping|already has (a )?SOW/i,
  /** Error cases that need test data from .env; without it they are listed in the report as not run. */
  optionalCases: { trailerNoType: 'SOW_UPLOAD_TRAILER_NO_TYPE', driverNoLicence: 'SOW_UPLOAD_DRIVER_NO_LICENCE' } as Record<string, string>,
  /**
   * "<Column>: is required" for the columns the generated files leave empty (still required by QA on 2026-12-09).
   * Removed from an error before it is compared, so each row is judged on its own problem only.
   */
  ignoredRequired: /(Trailer Type|Driver Name|Driver Licence No|Driver DOB(\s*\(DD-MM-YYYY\))?)\s*:\s*is required\.?/gi,

  /** File-level negatives (TC23): the whole file is refused (or every row is in the errors file), nothing is created. */
  fileErrors: {
    wrongType: /xlsx|excel|file|format|type|invalid/i,
    wrongHeader: /header|column|template|invalid|format/i,
    empty: /no (data|rows?|records?)|empty|at least/i,
    tooMany: /200|maximum|max|limit|exceed/i,
  },

  /** Upload screen (BA). The flow looks for the upload control on each path in turn. */
  upload: {
    paths: (process.env.SOW_UPLOAD_PATHS?.trim() || '/sow/reports,/sow/list').split(',').map((p) => p.trim()).filter(Boolean),
    openButton: /^\s*(bulk\s*)?upload(\s*sows?)?(\s*file)?\s*$|^\s*import\b/i,
    submitButton: /^\s*(upload|submit|import)(\s*file)?\s*$/i,
    templateButton: /template/i,
    /** On-screen result after the upload (toast, alert or dialog). */
    resultText: /upload|created|success|error|row|invalid|failed|file/i,
    /** The errors file is downloaded at once: wait at most this long for it. */
    downloadWaitMs: num('SOW_UPLOAD_DOWNLOAD_WAIT_SEC', 60) * 1000,
  },

  /** SOW Reports (Operations Manager): Export SOW report. */
  reports: {
    path: '/sow/reports',
    dateInput: /reporting dates/i,
    foundText: /(\d+)\s*SOWs?\s*found/i,
    exportButton: /export\s*excel/i,
    /** ".xlsx · 17 columns · newest first" */
    columnsText: /(\d+)\s*columns/i,
    /** "Newest first" is checked on this column of the export. */
    newestFirstBy: (process.env.SOW_EXPORT_NEWEST_BY?.trim() || 'sowId') as 'sowId' | 'reportingDate',
    /** Columns of the export compared with the SOW List (matched by header text). */
    match: {
      sowId: /^\s*sow\s*id\s*$/i,
      plant: /plant/i,
      lane1: /lane\s*1/i,
      zone1: /zone\s*1/i,
      lane2: /lane\s*2/i,
      zone2: /zone\s*2/i,
      reportingDate: /report(ing|ed)?\s*date/i,
      slot: /slot/i,
      trailerType: /trailer\s*type/i,
      trailerNumber: /trailer\s*(number|no)/i,
      baName: /^\s*ba\s*name|business\s*associate/i,
      status: /status/i,
      remarks: /remark|reason/i,
    },
  },
};

export type SowUploadConfig = typeof sowUploadConfig;
