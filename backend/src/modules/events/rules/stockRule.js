import { EventErrorCodes } from '../eventErrors.js';
import { getCountedStockPrior, getCountedStockDaily } from '../countedLineService.js';

const SCALE = 1000000n;

export function toMicros(val) {
    const str = String(val ?? '0').trim();
    const neg = str.startsWith('-');
    const clean = neg ? str.slice(1) : str;
    const [whole = '0', frac = ''] = clean.split('.');
    const padded = (frac + '000000').slice(0, 6);
    const num = BigInt(whole || '0') * SCALE + BigInt(padded);
    return neg ? -num : num;
}

export function fromMicros(micros) {
    const neg = micros < 0n;
    const abs = neg ? -micros : micros;
    const whole = abs / SCALE;
    const frac = String(abs % SCALE).padStart(6, '0');
    return `${neg ? '-' : ''}${whole}.${frac}`;
}

export function toDateOnly(val) {
    if (val instanceof Date) return val.toISOString().slice(0, 10);
    return String(val).slice(0, 10);
}

/**
 * Stock rule: for every (party_id, resource_id) pair where party is not a supplier
 * and this event (or a reversal) has lines with stock_effect !== 'neutral',
 * walk forward from the earliest event_date this event touches and verify
 * end-of-day running balance never drops below zero.
 */
export async function checkStockRule(ctx) {
    const { trx, event, lines, supplierSet, isReversal, addError } = ctx;
    const eventDate = toDateOnly(event.event_date);

    // Collect non-supplier (party_id, resource_id) pairs touched by non-neutral stock lines.
    // On a reversal, we simulate excluding the original event (negating its base_qty).
    const pairs = new Map();
    for (const line of lines) {
        if (!line.party_id || !line.resource_id || !line.stock_effect || line.stock_effect === 'no_effect') continue;
        if (supplierSet.has(Number(line.party_id))) continue;
        const baseMicros = toMicros(line.base_qty);
        const signedMicros = line.stock_effect === 'outward' ? -baseMicros : baseMicros;
        const deltaMicros = isReversal ? -signedMicros : signedMicros;
        if (deltaMicros === 0n) continue;
        if (deltaMicros < 0n) {
            const key = `${line.party_id}:${line.resource_id}`;
            if (!pairs.has(key)) {
                pairs.set(key, {
                    partyId: Number(line.party_id),
                    resourceId: Number(line.resource_id),
                    eventDeltaMicros: 0n,
                    firstLineNo: line.line_no,
                });
            }
            pairs.get(key).eventDeltaMicros += deltaMicros;
        }
    }

    const excludeEventIds = [event.id];

    for (const pair of pairs.values()) {
        // Prior net balance strictly before eventDate from counted lines
        const priorRow = await getCountedStockPrior(trx, {
            projectId: event.project_id,
            partyId: pair.partyId,
            resourceId: pair.resourceId,
            beforeDate: eventDate,
            excludeEventIds,
        });

        let running = toMicros(priorRow?.total ?? '0');

        // Daily deltas from eventDate onward from counted lines
        const dailyRows = await getCountedStockDaily(trx, {
            projectId: event.project_id,
            partyId: pair.partyId,
            resourceId: pair.resourceId,
            fromDate: eventDate,
            excludeEventIds,
        });

        const dailyMap = new Map();
        for (const r of dailyRows) {
            const d = toDateOnly(r.event_date);
            dailyMap.set(d, (dailyMap.get(d) || 0n) + toMicros(r.delta));
        }
        dailyMap.set(eventDate, (dailyMap.get(eventDate) || 0n) + pair.eventDeltaMicros);

        const sortedDates = Array.from(dailyMap.keys()).sort();
        for (const d of sortedDates) {
            const dayDelta = dailyMap.get(d);
            const balanceBefore = running;
            running += dayDelta;
            if (running < 0n) {
                const availableOnDay = d === eventDate && pair.eventDeltaMicros < 0n
                    ? balanceBefore + (dayDelta - pair.eventDeltaMicros)
                    : balanceBefore;
                const requested = pair.eventDeltaMicros < 0n ? fromMicros(-pair.eventDeltaMicros) : fromMicros(-running);
                addError(
                    pair.firstLineNo,
                    EventErrorCodes.EVT_INSUFFICIENT_STOCK,
                    `Insufficient stock for party #${pair.partyId}, resource #${pair.resourceId} on ${d}: available ${fromMicros(availableOnDay)}, requested ${requested}`,
                    {
                        partyId: pair.partyId,
                        resourceId: pair.resourceId,
                        date: d,
                        available: fromMicros(availableOnDay),
                        requested,
                    }
                );
                break;
            }
        }
    }
}
