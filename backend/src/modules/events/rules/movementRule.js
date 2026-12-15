import { EventErrorCodes } from '../eventErrors.js';
import { checkStockRule, toMicros } from './stockRule.js';

/**
 * Movement rule (*_GIVE and *_RECEIVE):
 * - At least 2 lines, and for each resource signed base_qty (outward = -, inward = +) sums to 0
 * - A party cannot give to itself for the same resource
 * - Enforces supplier checks on outward lines (SUPPLY requires supplier, TRANSFER forbids supplier)
 * - Delegates giving-side non-supplier stock sufficiency to stockRule
 */
export async function checkMovementRule(ctx) {
    const { event, lines, ruleLines, supplierSet, isReversal, addError } = ctx;

    if (ruleLines.length < 2) {
        addError(
            ruleLines[0]?.line_no ?? null,
            EventErrorCodes.EVT_NOT_ZERO_SUM,
            'Movement events require at least two movement lines'
        );
        return;
    }

    const byResource = new Map();
    const partyResourceSigns = new Map();

    for (const line of ruleLines) {
        const resId = Number(line.resource_id);
        const partyId = Number(line.party_id);
        const absMicros = toMicros(line.base_qty);
        const qtyMicros = line.stock_effect === 'outward' ? -absMicros : absMicros;

        if (!byResource.has(resId)) {
            byResource.set(resId, { sum: 0n, firstLineNo: line.line_no });
        }
        byResource.get(resId).sum += qtyMicros;

        const prKey = `${partyId}:${resId}`;
        if (!partyResourceSigns.has(prKey)) {
            partyResourceSigns.set(prKey, { hasNeg: false, hasPos: false, lineNo: line.line_no });
        }
        const signs = partyResourceSigns.get(prKey);
        if (qtyMicros < 0n) signs.hasNeg = true;
        if (qtyMicros > 0n) signs.hasPos = true;

        // Supplier rule enforcement for SUPPLY (must be supplier) and TRANSFER (must not be supplier)
        if (!isReversal && partyId && line.stock_effect === 'outward') {
            const isSup = supplierSet.has(partyId);
            if (event?.type_code === 'SUPPLY' && !isSup) {
                addError(
                    line.line_no,
                    EventErrorCodes.EVT_SOURCE_NOT_SUPPLIER,
                    `${line.line_type || 'Giving'} line must belong to a supplier (party #${partyId} is not a supplier)`
                );
            } else if (event?.type_code === 'TRANSFER' && isSup) {
                addError(
                    line.line_no,
                    EventErrorCodes.EVT_SOURCE_IS_SUPPLIER,
                    `${line.line_type || 'Giving'} line cannot belong to a supplier (party #${partyId} is a supplier)`
                );
            }
        }
    }

    for (const [resId, entry] of byResource.entries()) {
        if (entry.sum !== 0n) {
            addError(
                entry.firstLineNo,
                EventErrorCodes.EVT_NOT_ZERO_SUM,
                `Movement lines for resource #${resId} do not sum to zero`
            );
        }
    }

    for (const entry of partyResourceSigns.values()) {
        if (entry.hasNeg && entry.hasPos) {
            addError(
                entry.lineNo,
                EventErrorCodes.EVT_INVALID_DATA,
                'A party cannot give and receive the same resource in one movement event'
            );
        }
    }

    await checkStockRule({ ...ctx, lines });
}
