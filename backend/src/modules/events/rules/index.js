import { checkMovementRule } from './movementRule.js';
import { checkStockRule } from './stockRule.js';
import { checkDeliveryRule } from './deliveryRule.js';
import { checkProgressRule } from './progressRule.js';
import { checkUsageRule } from './usageRule.js';

export const POSTING_RULES = Object.freeze({
    movement: checkMovementRule,
    stock: checkStockRule,
    delivery: checkDeliveryRule,
    progress: checkProgressRule,
    usage: checkUsageRule,
});

export function getPostingRule(name) {
    const fn = POSTING_RULES[name];
    if (!fn) {
        throw new Error(`Unknown Event Kernel posting_rule "${name}"`);
    }
    return fn;
}

/**
 * Verifies at startup / service initialization that every posting_rule
 * configured in evt_line_type is registered.
 */
export async function validateRegisteredRules(trx) {
    const rows = await trx('evt_line_type').select('code', 'posting_rule');
    for (const row of rows) {
        getPostingRule(row.posting_rule);
    }
}
