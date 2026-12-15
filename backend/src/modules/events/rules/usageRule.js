/**
 * Usage rule (USAGE_LABOUR, USAGE_EQUIPMENT):
 * Unit conversion to resource base_unit_id (hours) is verified in Step 3 (Units).
 * Labour and equipment usage have stock_effect = 'no_effect' (no stock check).
 */
export async function checkUsageRule(_ctx) {
    // Validated in Fields & Units steps
}
