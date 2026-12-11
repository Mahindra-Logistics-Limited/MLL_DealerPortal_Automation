/**
 * I2679 - SOW Dashboard and SOW List filters (TC18-TC21). Texts and rules as seen on QA 2026-12-08
 * (https://dealerportal.mllqa.com/sow/dashboard and /sow/list), checked against the portal's own data:
 *
 *  - The dashboard month and the SOW List date range use the REPORTING DATE of the SOW.
 *  - Operations Manager (and IT / Operations) logins never see Expired SOWs: no Expired card, no Expired in the donut,
 *    no Expired option in the Status filter. BA logins see and count Expired SOWs.
 *  - "Updated and Approved" (approved after the Operations Manager's edit) counts as Approved.
 *  - Percentages: round(count / total x 100). Zone ring: round(zone approved / zone SOWs x 100).
 *  - Zones: a SOW counts once in every distinct zone of its Lane 1 and Lane 2 (LUCKNOW (NORTH 1) -> PUNE (WEST) counts in
 *    North 1 and in West; NOIDA (NORTH 1) -> DELHI (NORTH 1) counts once in North 1). The zone totals therefore add up to
 *    more than the month's total.
 *  - Zone label (portal code, SowDashboardComponent.zoneTone): "No SOWs" when the zone has none; otherwise on the
 *    UNROUNDED approved % - "On track" from 90 %, "At risk" from 75 %, "Behind" below 75 %
 *    (SOW_DASH_ON_TRACK_FROM / SOW_DASH_BEHIND_BELOW to change them).
 *  - A card opens the SOW List only when it has SOWs (a 0 card is not clickable).
 */
export type DashBucket = 'pending' | 'approved' | 'rejected' | 'expired';
export type DashWho = 'ops' | 'ba' | 'ba2';

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name]?.trim() ? v : fallback;
};

export const sowDashConfig = {
  ticket: 'I2679',
  dashboardPath: '/sow/dashboard',
  listPath: '/sow/list',

  /** The buckets each login sees, in the dashboard's order. */
  buckets: {
    ops: ['pending', 'approved', 'rejected'] as DashBucket[],
    ba: ['pending', 'approved', 'rejected', 'expired'] as DashBucket[],
  },

  /** KPI card captions (class sow-kpi-total / -pending / -approved / -rejected / -expired). */
  cardLabels: {
    ops: { total: 'Total SOWs', pending: 'Waiting approval', approved: 'Approved', rejected: 'Rejected', expired: 'Expired' },
    ba: { total: 'My SOWs', pending: 'Waiting for Ops', approved: 'Approved', rejected: 'Rejected', expired: 'Expired' },
  },
  /** Zone section caption. */
  zoneTitle: { ops: 'Zone-wise SOWs', ba: 'My SOWs by zone' },
  /** Captions of the "Approval status" donut legend and of the zone tile counts. */
  donutLabels: { pending: 'Waiting approval', approved: 'Approved', rejected: 'Rejected', expired: 'Expired' } as Record<DashBucket, string>,
  zoneCountLabels: { pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', expired: 'Expired' } as Record<DashBucket, string>,
  /** Colours used by the donut segments and zone bars (rgb of the legend swatches). */
  colours: { approved: '#2e7d32', pending: '#f57c00', rejected: '#c62828', expired: '#1565c0' } as Record<DashBucket, string>,

  zonePills: { onTrack: 'On track', atRisk: 'At risk', behind: 'Behind', none: 'No SOWs' },
  onTrackFrom: num('SOW_DASH_ON_TRACK_FROM', 90),
  behindBelow: num('SOW_DASH_BEHIND_BELOW', 75),

  /** SOW Status shown in the list -> dashboard bucket. */
  listStatus: { pending: 'pending', approved: 'approved', 'updated and approved': 'approved', rejected: 'rejected', expired: 'expired' } as Record<string, DashBucket>,
  /** Status filter options each login must offer (QA: Operations Manager has no Expired). */
  statusOptions: { ops: ['Pending', 'Approved', 'Rejected'], ba: ['Pending', 'Approved', 'Rejected', 'Expired'] },
  /** Status filter option -> bucket. */
  statusOptionBucket: { Pending: 'pending', Approved: 'approved', Rejected: 'rejected', Expired: 'expired' } as Record<string, DashBucket>,

  /** SOW List: multiselect filters (ng-multiselect-dropdown name) and their captions. BA logins have no BA filter. */
  listFilters: { plant: 'plantSelect', lane: 'laneSelect', ba: 'baSelect', status: 'statusSelect' },
  dateRanges: { current: 'This Month', previous: 'Last Month' },

  /** Rows per page while reading the SOW List (the portal offers 10, 50, 100, 200, 250). Every page is read. */
  pageSize: num('SOW_DASH_PAGE_SIZE', 10),
  /** Tolerance for drawn sizes (bar widths, donut arcs) in percentage points. */
  drawTolerance: num('SOW_DASH_DRAW_TOLERANCE', 1.5),
  /** Open the SOW List from each dashboard card (arrow) and compare its count with the card. */
  drillDown: process.env.SOW_DASH_DRILL_DOWN !== 'false',
  timezone: process.env.APP_TIMEZONE || 'Asia/Kolkata',
};

export type SowDashConfig = typeof sowDashConfig;
