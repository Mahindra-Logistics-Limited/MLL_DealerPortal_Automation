import { request, type APIRequestContext } from '@playwright/test';
import { registerSecret } from '../src/core/logger';

/** One SOW record of the getDetails response (QA, 2026-12-10). The response has no SOW ID and no status. */
export interface SowApiRecord {
  plant?: { id?: number | string; name?: string; code?: string };
  vehicleNo?: string;
  vehicleCarrierType?: string;
  lane1?: { zone?: string; ro?: string };
  lane2?: { zone?: string; ro?: string };
  /** yyyy-mm-dd */
  reportingDate?: string;
  /** "12:45 to 13:15" */
  reportingTime?: string;
  baName?: string;
  baCode?: string;
  driverName?: string;
  /** "91XXXXXXXXXX" */
  driverContact?: string;
  gpsDeviceId?: number | string;
  isSimTracking?: boolean;
}

export interface SowApiResult {
  date: string;
  plant: string;
  /** How the call was made: "valid key" / "no key" / "wrong key". */
  auth: string;
  httpStatus: number;
  status: string;
  message: string;
  code?: string;
  data: SowApiRecord[];
  /** Raw body (for the report attachment). */
  body: unknown;
  ms: number;
}

/**
 * I2679 - public SOW getDetails API: POST {date, plant_id} with the API-KEY header. URL and key come from .env
 * (SOW_API_URL, SOW_API_KEY); the key is registered as a secret so it never shows in a log or report.
 */
export class SowApi {
  private ctx?: APIRequestContext;
  readonly url: string;
  private readonly key: string;

  constructor() {
    this.url = process.env.SOW_API_URL?.trim() || `${(process.env.SOW_PORTAL_URL || 'https://dealerportal.mllqa.com').replace(/\/+$/, '')}/api/public/sow/getDetails`;
    this.key = process.env.SOW_API_KEY?.trim() ?? '';
    registerSecret(this.key);
  }

  get configured(): boolean {
    return Boolean(this.key);
  }

  /** QA uses a corporate certificate chain: HTTPS errors are ignored for this QA API only. */
  private async context(): Promise<APIRequestContext> {
    this.ctx ??= await request.newContext({ ignoreHTTPSErrors: true });
    return this.ctx;
  }

  async getDetails(date: string, plant: string, auth: 'valid key' | 'no key' | 'wrong key' = 'valid key'): Promise<SowApiResult> {
    const ctx = await this.context();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (auth === 'valid key') headers['API-KEY'] = this.key;
    if (auth === 'wrong key') headers['API-KEY'] = 'automation-wrong-key-0000';
    const t0 = Date.now();
    const r = await ctx.post(this.url, { headers, data: { date, plant_id: plant }, timeout: 60_000, failOnStatusCode: false });
    const ms = Date.now() - t0;
    const text = await r.text().catch(() => '');
    let body: any = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    const obj = typeof body === 'object' && body ? body : {};
    return {
      date,
      plant,
      auth,
      httpStatus: r.status(),
      status: String(obj.status ?? ''),
      message: String(obj.message ?? (typeof body === 'string' ? body.slice(0, 200) : '')),
      code: obj.code ?? obj.errorCode,
      data: Array.isArray(obj.data) ? obj.data : [],
      body,
      ms,
    };
  }

  async dispose(): Promise<void> {
    await this.ctx?.dispose().catch(() => undefined);
    this.ctx = undefined;
  }
}
