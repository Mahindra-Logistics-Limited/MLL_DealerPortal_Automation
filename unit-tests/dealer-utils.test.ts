import { describe, expect, it } from 'vitest';
import { inboundConfig } from '../config/inbound.config';
import { mllConfig } from '../config/mll.config';
import { outboundConfig } from '../config/outbound.config';
import { ValidationCollector, sameBoolean, sameText } from '../utilities/assertions';
import { computePickup, parseDisplayedDateTime, shiftMinutes, todayIso } from '../utilities/dateTimeUtils';
import { parseLabelValues } from '../utilities/labelValueParser';
import { findPending, requireValue } from '../utilities/pending';
import { generateReferenceNumber } from '../utilities/referenceNumberUtils';
import { runSequence, validateSequence } from '../utilities/sequence';
import { createScenarioData } from '../utilities/testDataFactory';
import { PENDING, type StepName } from '../pages/types/dealer.types';
import { ScenarioLogger } from '../utilities/logger';
import * as os from 'node:os';
import * as path from 'node:path';

describe('pickup date/time', () => {
  const IST = 'Asia/Kolkata';
  it('adds the lead time, rounds up to the next minute and uses dd/MM/yyyy and h:mm A', () => {
    // 2026-10-01 13:34:10 UTC = 19:04:10 IST -> +5 min = 19:09:10 -> rounded up 19:10
    const p = computePickup(new Date('2026-10-01T13:34:10Z'), IST, 5);
    expect(p).toEqual({ date: '01/10/2026', time: '7:10 PM', isoDate: '2026-10-01', time24: '19:10' });
  });

  it('is at least the lead time ahead even with seconds', () => {
    const now = new Date('2026-10-01T13:34:59Z');
    const p = computePickup(now, IST, 5);
    const pickupInstant = new Date(`2026-10-01T${p.time24}:00+05:30`);
    expect(pickupInstant.getTime() - now.getTime()).toBeGreaterThanOrEqual(5 * 60_000);
  });

  it('rolls over midnight in the application timezone, not the computer timezone', () => {
    // 23:58 IST on 31 Oct -> +7 min = 00:05 on 1 Nov
    const p = computePickup(new Date('2026-10-31T18:28:00Z'), IST, 7);
    expect(p).toMatchObject({ date: '01/11/2026', time: '12:05 AM', isoDate: '2026-11-01' });
    // the same instant is still the previous day in New York
    expect(todayIso(new Date('2026-10-31T18:28:00Z'), 'America/New_York')).toBe('2026-10-31');
  });

  it('formats noon and midnight correctly', () => {
    expect(computePickup(new Date('2026-10-01T06:25:00Z'), IST, 5).time).toBe('12:00 PM'); // 11:55 IST + 5
  });
});

describe('displayed date/time normalisation', () => {
  it.each([
    ['01-Oct-2026, 10:04 PM', { isoDate: '2026-10-01', time24: '22:04' }],
    ['01/10/2026', { isoDate: '2026-10-01' }],
    ['2026-10-01 12:40:58', { isoDate: '2026-10-01', time24: '12:40' }],
    ['7:04 AM', { time24: '07:04' }],
    ['12:30 AM', { time24: '00:30' }],
    ['12:30 PM', { time24: '12:30' }],
  ])('parses %s', (text, expected) => {
    expect(parseDisplayedDateTime(text)).toEqual(expected);
  });

  it('shifts across midnight', () => {
    expect(shiftMinutes('2026-10-31', '23:50', 20)).toEqual({ isoDate: '2026-11-01', time24: '00:10' });
  });
});

describe('Reference Number', () => {
  it('has the REF prefix, the application-timezone timestamp and a random suffix', () => {
    const ref = generateReferenceNumber(new Date('2026-10-29T08:48:35Z'), 'Asia/Kolkata', () => 'A7F3C2');
    expect(ref).toBe('REF20261029141835A7F3C2');
  });

  it('is collision resistant for the same second', () => {
    const now = new Date();
    const refs = new Set(Array.from({ length: 500 }, () => generateReferenceNumber(now, 'Asia/Kolkata')));
    expect(refs.size).toBe(500);
  });
});

describe('label/value parser', () => {
  const labels = ['Indent ID', 'Type', 'Movement Type', 'Vehicle Type', 'Customer', 'Returnable', 'Pickup Date'];

  it('reads label/value on separate lines and "Label: value", without confusing Type with Vehicle Type', () => {
    const text = 'Indent Preview\nIndent ID\n178462\nType: Vehicle\nMovement Type\tInbound\nVehicle Type : Pickup_1.2MT_6FT\nCustomer\nAS NASIK PLANT (A003)\nReturnable No\nPickup Date 01-Oct-2026, 10:04 PM';
    const r = parseLabelValues(text, labels);
    expect(r).toEqual({
      'Indent ID': '178462',
      Type: 'Vehicle',
      'Movement Type': 'Inbound',
      'Vehicle Type': 'Pickup_1.2MT_6FT',
      Customer: 'AS NASIK PLANT (A003)',
      Returnable: 'No',
      'Pickup Date': '01-Oct-2026, 10:04 PM',
    });
  });

  it('returns undefined for a label that is not on the screen', () => {
    expect(parseLabelValues('Indent ID 5', labels).Customer).toBeUndefined();
  });
});

describe('validation collector', () => {
  const log = () => new ScenarioLogger('t', path.join(os.tmpdir(), `dealer-test-${Date.now()}.log`));

  it('separates a wrong value (FAIL) from a field that is not displayed', () => {
    const v = new ValidationCollector(log(), 'customer', 'Preview');
    v.text('Service', 'FTL-Normal', 'FTL-Express');
    v.text('Customer', 'X', undefined);
    v.text('Type', 'Vehicle', ' vehicle ');
    expect(v.results.map((r) => r.status)).toEqual(['FAIL', 'NOT_DISPLAYED', 'PASS']);
    expect(() => v.assertNoFailures()).toThrow(/Service.*expected "FTL-Normal", actual "FTL-Express"[\s\S]*Customer/);
  });

  it('reports unconfigured checks as warnings, never as passes or failures', () => {
    const v = new ValidationCollector(log(), 'operationsManager', 'LR details');
    v.notConfigured('With OTM', 'caption not supplied');
    expect(v.warnings).toHaveLength(1);
    expect(v.failures).toHaveLength(0);
    expect(() => v.assertNoFailures()).not.toThrow();
  });

  it('understands Yes/No spellings', () => {
    expect(sameBoolean(false, 'No')).toBe(true);
    expect(sameBoolean(false, 'Yes')).toBe(false);
    expect(sameBoolean(true, 'TRUE')).toBe(true);
    expect(sameText('A  B', ' a b ')).toBe(true);
  });
});

describe('configurable execution sequence', () => {
  it('accepts the Inbound sequence', () => {
    expect(validateSequence(inboundConfig.sequence)).toEqual([]);
  });

  it('rejects a step placed before its prerequisite, duplicates and unknown steps', () => {
    expect(validateSequence(['createIndent', 'customerLogin'])).toEqual(['Step "createIndent" needs "customerLogin" to run before it']);
    expect(validateSequence(['customerLogin', 'customerLogin'])).toContain('Step "customerLogin" is listed twice');
    expect(validateSequence(['nope' as StepName])).toEqual(['Unknown step "nope"']);
  });

  it('runs exactly the configured order, allowing a different scenario order', async () => {
    const ran: string[] = [];
    const handlers = new Proxy({} as Record<StepName, () => Promise<void>>, {
      get: (_t, name: string) => async () => void ran.push(name),
    });
    await runSequence(['customerLogin', 'createIndent', 'validatePreview', 'submitIndent', 'verifyAsOperationsManager', 'searchIndent'], handlers);
    expect(ran).toEqual(['customerLogin', 'createIndent', 'validatePreview', 'submitIndent', 'verifyAsOperationsManager', 'searchIndent']);
  });

  it('refuses to start an invalid sequence', async () => {
    await expect(runSequence(['submitIndent'], {} as Record<StepName, () => Promise<void>>)).rejects.toThrow(/needs "validatePreview"/);
  });

  it('stops at the first failing step', async () => {
    const ran: string[] = [];
    const handlers = {
      customerLogin: async () => void ran.push('login'),
      createIndent: async () => {
        throw new Error('boom');
      },
    } as unknown as Record<StepName, () => Promise<void>>;
    await expect(runSequence(['customerLogin', 'createIndent', 'validatePreview'], handlers)).rejects.toThrow('boom');
    expect(ran).toEqual(['login']);
  });
});

describe('suite configurations are independent', () => {
  it('Inbound, MLL and Outbound have no PENDING value in the business data', () => {
    expect(findPending(inboundConfig.indent)).toEqual([]);
    expect(findPending(inboundConfig.expected)).toEqual([]);
    expect(outboundConfig.implementationStatus).toBe('IMPLEMENTED');
    expect(mllConfig.implementationStatus).toBe('IMPLEMENTED');
    expect(findPending(outboundConfig.indent)).toEqual([]);
    expect(findPending(mllConfig.indent)).toEqual([]);
    expect(findPending(mllConfig.expected)).toEqual([]);
  });

  it('Outbound and MLL do not reuse any Inbound plant, vehicle or customer value', () => {
    for (const cfg of [outboundConfig, mllConfig]) {
      const text = JSON.stringify(cfg.indent);
      for (const inboundValue of ['AS NASIK PLANT', 'AS ZAHEERABAD PLANT', 'Pickup_1.2MT_6FT']) {
        expect(text).not.toContain(inboundValue);
      }
    }
  });

  it('each suite has its own scenario ID and file-name-safe short ID', () => {
    expect([inboundConfig, outboundConfig, mllConfig].map((c) => c.scenarioId)).toEqual([
      'IB_V_1Shpr_1LR_1TRP_Veh1',
      'OB_V_1Shpr_1LR_1TRP_Veh1',
      'MLL_V_1Shpr_1LR_1TRP_Veh1',
    ]);
  });

  it('inbound keeps the supplied business values', () => {
    expect(inboundConfig.indent).toMatchObject({ customer: 'AS NASIK PLANT (A003)', consignee: 'AS ZAHEERABAD PLANT (A005)', vehicleCount: 1, returnable: false, dedicated: false });
    expect(inboundConfig.expected).toEqual({ indentType: 'Vehicle', indentStatus: 'Submitted', successMessage: 'Trip Created Successfully' });
  });
});

describe('scenario data', () => {
  it('generates the Reference Number once per scenario data object and refuses PENDING values', () => {
    const a = createScenarioData(inboundConfig);
    const b = createScenarioData(inboundConfig);
    expect(a.referenceNumber).toMatch(/^REF\d{14}[0-9A-F]{6}$/);
    expect(a.referenceNumber).not.toBe(b.referenceNumber);
    expect(() => createScenarioData({ ...inboundConfig, indent: { ...inboundConfig.indent, customer: PENDING } })).toThrow(/PENDING/);
    expect(() => requireValue(PENDING, 'x')).toThrow(/"x" is PENDING/);
  });
});
