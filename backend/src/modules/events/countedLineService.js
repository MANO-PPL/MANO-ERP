/**
 * Counted Line Service
 *
 * Replaces the `evt_counted_line` SQL view with a single shared query builder
 * and helper queries so all Event Kernel reads, rules, and integrity checks
 * share the exact same counted-line definition:
 *   e.status = 'posted' AND e.reverses_event_id IS NULL
 */

export function countedLinesQuery(trx, filters = {}) {
    let q = trx('evt_event_line as l')
        .join('evt_event as e', 'e.id', 'l.event_id')
        .join('evt_line_type as lt', 'lt.id', 'l.line_type_id')
        .where('e.status', 'posted')
        .whereNull('e.reverses_event_id');

    if (filters.projectId !== undefined && filters.projectId !== null) {
        q = q.where('e.project_id', filters.projectId);
    }
    if (filters.partyId) {
        q = q.where('l.party_id', Number(filters.partyId));
    }
    if (filters.resourceId) {
        q = q.where('l.resource_id', Number(filters.resourceId));
    }
    if (filters.activityId) {
        q = q.where('l.activity_id', Number(filters.activityId));
    }
    if (Array.isArray(filters.locationIds) && filters.locationIds.length > 0) {
        q = q.whereIn('l.location_id', filters.locationIds);
    }
    if (filters.dateFrom) {
        q = q.where('e.event_date', '>=', filters.dateFrom);
    }
    if (filters.dateTo) {
        q = q.where('e.event_date', '<=', filters.dateTo);
    }
    if (filters.dateBefore) {
        q = q.where('e.event_date', '<', filters.dateBefore);
    }
    if (Array.isArray(filters.excludeEventIds) && filters.excludeEventIds.length > 0) {
        q = q.whereNotIn('l.event_id', filters.excludeEventIds);
    }
    if (filters.nonNeutralStock) {
        q = q.where('lt.stock_effect', '<>', 'no_effect');
    }
    if (filters.postingRule) {
        q = q.where('lt.posting_rule', filters.postingRule);
    }
    if (Array.isArray(filters.lineTypeCodes) && filters.lineTypeCodes.length > 0) {
        q = q.whereIn('lt.code', filters.lineTypeCodes);
    }
    if (filters.refEventId) {
        q = q.where('e.ref_event_id', filters.refEventId);
    }

    return q;
}

export async function getCountedStockPrior(trx, { projectId, partyId, resourceId, beforeDate, excludeEventIds = [] }) {
    return countedLinesQuery(trx, {
        projectId,
        partyId,
        resourceId,
        dateBefore: beforeDate,
        excludeEventIds,
        nonNeutralStock: true,
    })
        .select(trx.raw("COALESCE(SUM(CASE WHEN lt.stock_effect = 'outward' THEN -l.base_qty ELSE l.base_qty END), 0) as total"))
        .first();
}

export async function getCountedStockDaily(trx, { projectId, partyId, resourceId, fromDate, excludeEventIds = [] }) {
    return countedLinesQuery(trx, {
        projectId,
        partyId,
        resourceId,
        dateFrom: fromDate,
        excludeEventIds,
        nonNeutralStock: true,
    })
        .groupBy('e.event_date')
        .orderBy('e.event_date', 'asc')
        .select('e.event_date', trx.raw("SUM(CASE WHEN lt.stock_effect = 'outward' THEN -l.base_qty ELSE l.base_qty END) as delta"));
}

export async function getNegativeRunningStockRows(trx, projectId) {
    const [rows] = await trx.raw(`
        SELECT party_id, resource_id, event_date, running FROM (
            SELECT d.*, SUM(d.delta) OVER (PARTITION BY d.party_id, d.resource_id ORDER BY d.event_date) AS running
            FROM (
                SELECT l.party_id, l.resource_id, e.event_date,
                       SUM(CASE WHEN lt.stock_effect = 'outward' THEN -l.base_qty ELSE l.base_qty END) AS delta
                FROM evt_event_line l
                JOIN evt_event e ON e.id = l.event_id
                JOIN evt_line_type lt ON lt.id = l.line_type_id
                WHERE e.project_id = ?
                  AND e.status = 'posted'
                  AND e.reverses_event_id IS NULL
                  AND lt.stock_effect <> 'no_effect'
                GROUP BY l.party_id, l.resource_id, e.event_date
            ) d
        ) x WHERE running < 0
    `, [projectId]);
    return rows;
}
