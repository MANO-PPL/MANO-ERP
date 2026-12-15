import { EventErrorCodes } from '../eventErrors.js';
import { toMicros, fromMicros } from './stockRule.js';
import { countedLinesQuery } from '../countedLineService.js';
import * as catalogService from '../../catalog/catalogService.js';

/**
 * Delivery rule (DELIVERY_LINE):
 * For the referenced SUPPLY, for each (party_id, resource_id),
 * accepted + rejected quantity across all posted, non-reversed deliveries (including this one)
 * cannot exceed what that supply gave to that party (its inward / receiving lines).
 */
export async function checkDeliveryRule(ctx) {
    const { trx, event, ruleLines, isReversal, addError } = ctx;
    if (isReversal || !event.ref_event_id) return;

    // Supply's receiving lines per (party_id, resource_id).
    // base_qty is always positive, so the receiving side is identified by its line type.
    const supplyRows = await trx('evt_event_line as l')
        .join('evt_line_type as lt', 'lt.id', 'l.line_type_id')
        .where('l.event_id', event.ref_event_id)
        .where('lt.stock_effect', 'inward')
        .select('l.party_id', 'l.resource_id', 'l.base_qty');

    const supplyLimit = new Map();
    for (const s of supplyRows) {
        const key = `${s.party_id}:${s.resource_id}`;
        supplyLimit.set(key, (supplyLimit.get(key) || 0n) + toMicros(s.base_qty));
    }

    // Prior posted, non-reversed deliveries referencing the same supply
    const priorDeliveries = await countedLinesQuery(trx, {
        refEventId: event.ref_event_id,
        excludeEventIds: [event.id],
    })
        .join('evt_event_type as et', 'et.id', 'e.type_id')
        .where('et.code', 'DELIVERY')
        .select('l.party_id', 'l.resource_id', 'l.unit_id', 'l.base_qty', 'l.line_data');

    const deliveredTotal = new Map();
    for (const d of priorDeliveries) {
        const key = `${d.party_id}:${d.resource_id}`;
        let total = toMicros(d.base_qty);
        const ld = typeof d.line_data === 'string' ? JSON.parse(d.line_data || '{}') : (d.line_data || {});
        if (ld.rejected_qty && Number(ld.rejected_qty) > 0) {
            const supplyLine = supplyRows.find(s => Number(s.party_id) === Number(d.party_id) && Number(s.resource_id) === Number(d.resource_id));
            const res = await catalogService.getResource(d.resource_id, trx);
            const rejBase = await catalogService.convertExact(ld.rejected_qty, d.unit_id, res.base_unit_id, d.resource_id, trx);
            total += toMicros(rejBase);
        }
        deliveredTotal.set(key, (deliveredTotal.get(key) || 0n) + total);
    }

    // Add this event's delivery lines
    for (const line of ruleLines) {
        const key = `${line.party_id}:${line.resource_id}`;
        const ld = typeof line.line_data === 'string' ? JSON.parse(line.line_data || '{}') : (line.line_data || {});
        let lineTotal = toMicros(line.base_qty);
        if (ld.rejected_qty && Number(ld.rejected_qty) > 0) {
            try {
                const res = await catalogService.getResource(line.resource_id, trx);
                const rejBase = await catalogService.convertExact(ld.rejected_qty, line.unit_id, res.base_unit_id, line.resource_id, trx);
                lineTotal += toMicros(rejBase);
            } catch (_) {
                addError(line.line_no, EventErrorCodes.EVT_UNIT_INCOMPATIBLE, 'Unable to convert rejected_qty to resource base unit');
                continue;
            }
        }
        const nextTotal = (deliveredTotal.get(key) || 0n) + lineTotal;
        deliveredTotal.set(key, nextTotal);

        const maxAllowed = supplyLimit.get(key) || 0n;
        if (nextTotal > maxAllowed) {
            addError(
                line.line_no,
                EventErrorCodes.EVT_OVER_DELIVERY,
                `Delivery quantity (${fromMicros(nextTotal)}) exceeds supply quantity (${fromMicros(maxAllowed)}) for party #${line.party_id}, resource #${line.resource_id}`
            );
        }
    }
}
