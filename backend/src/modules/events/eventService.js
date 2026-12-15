import db from '../../config/database.js';
import { withTransaction } from '../../db/withTransaction.js';
import { EventError, EventErrorCodes } from './eventErrors.js';
import { getPostingRule, validateRegisteredRules, POSTING_RULES } from './rules/index.js';
import { toMicros, fromMicros, toDateOnly } from './rules/stockRule.js';
import { countedLinesQuery, getNegativeRunningStockRows } from './countedLineService.js';
import * as catalogService from '../catalog/catalogService.js';
import * as locationService from '../locations/locationService.js';
import * as partyService from '../parties/partyService.js';

export const MAX_EVENT_LINES = 500;

let rulesValidated = false;
async function ensureRulesRegistered(trx) {
    if (rulesValidated) return;
    await validateRegisteredRules(trx);
    rulesValidated = true;
}

function parseJson(val, fallback = null) {
    if (val === null || val === undefined) return fallback;
    if (typeof val === 'object') return val;
    try {
        return JSON.parse(val);
    } catch (_) {
        return fallback;
    }
}

/**
 * Lightweight JSON-schema validator for header_data and line_data
 * (supports type, required, properties, enum, minimum, minLength).
 */
function validateAgainstSchema(data, schema, label) {
    const errors = [];
    if (!schema || typeof schema !== 'object') return errors;
    const obj = data === null || data === undefined ? {} : data;
    if (typeof obj !== 'object' || Array.isArray(obj)) {
        errors.push(`${label} must be a JSON object`);
        return errors;
    }

    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const key of required) {
        if (obj[key] === undefined || obj[key] === null || obj[key] === '') {
            errors.push(`${label}.${key} is required`);
        }
    }

    const props = schema.properties || {};
    for (const [key, propSchema] of Object.entries(props)) {
        const val = obj[key];
        if (val === undefined || val === null) continue;
        if (propSchema.type === 'string' && typeof val !== 'string') {
            errors.push(`${label}.${key} must be a string`);
        } else if (propSchema.type === 'number' && (typeof val !== 'number' || Number.isNaN(val))) {
            errors.push(`${label}.${key} must be a number`);
        } else if (propSchema.type === 'integer' && (!Number.isInteger(val))) {
            errors.push(`${label}.${key} must be an integer`);
        } else if (propSchema.type === 'boolean' && typeof val !== 'boolean') {
            errors.push(`${label}.${key} must be a boolean`);
        }
        if (Array.isArray(propSchema.enum) && !propSchema.enum.includes(val)) {
            errors.push(`${label}.${key} must be one of: ${propSchema.enum.join(', ')}`);
        }
        if (typeof val === 'number' && propSchema.minimum !== undefined && val < propSchema.minimum) {
            errors.push(`${label}.${key} must be >= ${propSchema.minimum}`);
        }
        if (typeof val === 'string' && propSchema.minLength !== undefined && val.trim().length < propSchema.minLength) {
            errors.push(`${label}.${key} must have length >= ${propSchema.minLength}`);
        }
    }
    return errors;
}

async function assertProjectBelongsToOrg(trx, projectId, orgId) {
    if (!projectId || !orgId) {
        throw new EventError(EventErrorCodes.EVT_NOT_FOUND, 'Project not found');
    }
    const proj = await trx('proj_projects').where({ id: projectId }).select('id', 'org_id').first();
    if (!proj || Number(proj.org_id) !== Number(orgId)) {
        throw new EventError(EventErrorCodes.EVT_NOT_FOUND, 'Project not found');
    }
    return proj;
}

async function getScopedEvent(trx, eventId, orgId, { lock = false } = {}) {
    let q = trx('evt_event as e')
        .join('evt_event_type as et', 'et.id', 'e.type_id')
        .where('e.id', eventId)
        .select('e.*', 'et.code as type_code');
    if (lock) q = q.forUpdate();
    const evt = await q.first();
    if (!evt || (orgId !== null && orgId !== undefined && Number(evt.org_id) !== Number(orgId))) {
        throw new EventError(EventErrorCodes.EVT_NOT_FOUND, 'Event not found');
    }
    return evt;
}

async function fetchEventLines(trx, eventId) {
    return trx('evt_event_line as l')
        .join('evt_line_type as lt', 'lt.id', 'l.line_type_id')
        .where('l.event_id', eventId)
        .orderBy('l.line_no', 'asc')
        .select('l.*', 'lt.code as line_type', 'lt.code as line_type_code', 'lt.stock_effect', 'lt.posting_rule');
}

function normalizeInputLines(lines) {
    if (!Array.isArray(lines)) {
        throw new EventError(EventErrorCodes.EVT_INVALID_DATA, 'lines must be an array');
    }
    return lines.map((l, idx) => ({
        line_no: l.lineNo ?? l.line_no ?? (idx + 1),
        line_type_id: l.lineTypeId ?? l.line_type_id ?? null,
        line_type: l.lineType ?? l.line_type ?? null,
        party_id: (l.partyId ?? l.party_id) || null,
        resource_id: (l.resourceId ?? l.resource_id) || null,
        activity_id: (l.activityId ?? l.activity_id) || null,
        location_id: (l.locationId ?? l.location_id) || null,
        qty: l.qty,
        unit_id: l.unitId ?? l.unit_id,
        line_data: l.lineData ?? l.line_data ?? null,
        notes: l.notes ?? null,
    }));
}

async function insertEventLines(trx, eventId, lines) {
    if (!lines || lines.length === 0) return;
    const codesToResolve = [...new Set(lines.filter(l => !l.line_type_id && l.line_type).map(l => l.line_type))];
    const codeMap = new Map();
    if (codesToResolve.length > 0) {
        const ltRows = await trx('evt_line_type').whereIn('code', codesToResolve).select('id', 'code');
        for (const r of ltRows) codeMap.set(r.code, r.id);
    }

    const rows = lines.map((l, idx) => {
        const lineTypeId = l.line_type_id || codeMap.get(l.line_type);
        if (!lineTypeId) {
            throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Unknown line type "${l.line_type}"`);
        }
        return {
            event_id: eventId,
            line_no: l.line_no ?? (idx + 1),
            line_type_id: lineTypeId,
            party_id: l.party_id || null,
            resource_id: l.resource_id || null,
            activity_id: l.activity_id || null,
            location_id: l.location_id || null,
            qty: l.qty,
            unit_id: l.unit_id,
            base_qty: l.base_qty ?? null,
            line_data: l.line_data ? JSON.stringify(l.line_data) : null,
            notes: l.notes ? String(l.notes).slice(0, 500) : null,
        };
    });
    await trx('evt_event_line').insert(rows);
}

/**
 * Business rule: a Client is never a party in the event kernel.
 * Enforced when a draft is saved (here) and again when it is validated or posted (pipeline step 2).
 */
async function assertNoClientParties(trx, projectId, lines) {
    const partyIds = [...new Set(lines.map(l => l.party_id).filter(Boolean).map(Number))];
    if (partyIds.length === 0) return;
    const clients = await trx('proj_parties as pp')
        .join('crm_contacts as c', 'c.id', 'pp.contact_id')
        .where('pp.project_id', projectId)
        .whereIn('pp.id', partyIds)
        .whereRaw("LOWER(c.category) = 'client'")
        .select('pp.id', 'c.name');
    if (clients.length > 0) {
        const lineNos = lines.filter(l => clients.some(c => Number(c.id) === Number(l.party_id))).map(l => l.line_no);
        throw new EventError(
            EventErrorCodes.EVT_PARTY_NOT_ALLOWED,
            `${clients.map(c => c.name).join(', ')} ${clients.length > 1 ? 'are Clients' : 'is a Client'}; clients cannot be used in events (line ${lineNos.join(', ')})`,
            { lineNos, partyIds: clients.map(c => Number(c.id)) }
        );
    }
}

async function assertDraftZeroSum(trx, eventTypeId, projectId, lines) {
    const allowedRows = await trx('evt_event_type_line_type as m')
        .join('evt_line_type as lt', 'lt.id', 'm.line_type_id')
        .where('m.event_type_id', eventTypeId)
        .select('lt.*');

    const byCode = new Map(allowedRows.map(r => [r.code, r]));
    const byId = new Map(allowedRows.map(r => [Number(r.id), r]));
    const zeroSumLines = [];

    for (const l of lines) {
        const lt = l.line_type_id ? byId.get(Number(l.line_type_id)) : byCode.get(l.line_type);
        if (lt && (lt.zero_sum === 1 || lt.zero_sum === true || lt.posting_rule === 'movement')) {
            zeroSumLines.push({ line: l, lt });
        }
    }

    if (zeroSumLines.length === 0) return;
    if (zeroSumLines.length < 2) {
        throw new EventError(EventErrorCodes.EVT_NOT_ZERO_SUM, 'Movement events require at least two movement lines summing to zero');
    }

    const sumByResource = new Map();
    const skippedResources = new Set();
    for (const { line, lt } of zeroSumLines) {
        if (!line.resource_id || !line.unit_id) continue;
        const resId = Number(line.resource_id);
        let converted;
        try {
            const resRow = await catalogService.assertProjectScoped('resource', resId, projectId, trx);
            converted = await catalogService.convertExact(line.qty, Number(line.unit_id), Number(resRow.base_unit_id), resId, trx);
        } catch (_) {
            // Defer scope/unit conversion errors to validateDraft / postEvent
            skippedResources.add(resId);
            continue;
        }
        const micros = toMicros(converted);
        const signed = lt.stock_effect === 'outward' ? -micros : micros;
        sumByResource.set(resId, (sumByResource.get(resId) || 0n) + signed);
    }

    for (const [resId, sum] of sumByResource.entries()) {
        if (skippedResources.has(resId)) continue;
        if (sum !== 0n) {
            throw new EventError(EventErrorCodes.EVT_NOT_ZERO_SUM, `Movement lines for resource #${resId} do not sum to zero`);
        }
    }
}

// =========================================================================
// 1. Writing: Draft Lifecycle, Validation, Posting, Reversal, Correction
// =========================================================================

/**
 * Transactions that post or reverse events run at READ COMMITTED.
 *
 * Under MySQL's default REPEATABLE READ, every plain SELECT in a transaction reads
 * the snapshot taken at its first plain SELECT. The posting pipeline reads the event,
 * its lines and its types before it takes the evt_lock rows, so a second posting that
 * waited on the lock would run the stock rule against a snapshot that cannot see the
 * first posting's lines, and both could overdraw the same stock. At READ COMMITTED each
 * statement sees all rows committed before it runs, so once evt_lock is held the stock
 * and delivery rules see every earlier posting.
 *
 * When a caller passes its own transaction, that transaction's isolation level applies:
 * callers that post through an external transaction must open it at READ COMMITTED.
 */
/**
 * Posted and reversed events must record who did it (DB checks ck_evt_posted / ck_evt_reversed
 * require posted_by / reversed_by). Fail early with a clear error instead of a constraint error.
 */
function assertUserId(userId, action) {
    if (userId === null || userId === undefined || userId === '' || !Number.isFinite(Number(userId)) || Number(userId) <= 0) {
        throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `A user id is required to ${action} an event`);
    }
}

function withPostingTransaction(externalTrx, callback) {
    if (externalTrx) {
        return callback(externalTrx);
    }
    return db.transaction(callback, { isolationLevel: 'read committed' });
}

export async function createDraft(input, externalTrx = null) {
    const {
        orgId,
        projectId,
        typeCode,
        eventDate,
        header = null,
        headerData = null,
        remarks = null,
        refEventId = null,
        lines = [],
        userId = null,
    } = input || {};

    return withTransaction(externalTrx, async (trx) => {
        await ensureRulesRegistered(trx);
        await assertProjectBelongsToOrg(trx, projectId, orgId);

        const eventType = await trx('evt_event_type').where({ code: typeCode }).first();
        if (!eventType) {
            throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Unknown event type "${typeCode}"`);
        }

        const rawHeader = headerData ?? header;
        if (rawHeader !== null && (typeof rawHeader !== 'object' || Array.isArray(rawHeader))) {
            throw new EventError(EventErrorCodes.EVT_INVALID_DATA, 'headerData must be a JSON object');
        }

        const normalizedLines = normalizeInputLines(lines);
        if (normalizedLines.length > MAX_EVENT_LINES) {
            throw new EventError(EventErrorCodes.EVT_TOO_MANY_LINES, `Event cannot exceed ${MAX_EVENT_LINES} lines`);
        }
        for (const l of normalizedLines) {
            if (l.qty === undefined || l.qty === null || Number(l.qty) <= 0 || Number.isNaN(Number(l.qty))) {
                throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line ${l.line_no}: qty must be a positive number`);
            }
            if ((!l.line_type && !l.line_type_id) || !l.unit_id) {
                throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line ${l.line_no}: lineType and unitId are required`);
            }
        }
        await assertNoClientParties(trx, projectId, normalizedLines);
        await assertDraftZeroSum(trx, eventType.id, projectId, normalizedLines);

        const [newId] = await trx('evt_event').insert({
            org_id: orgId,
            project_id: projectId,
            type_id: eventType.id,
            event_date: toDateOnly(eventDate),
            status: 'draft',
            ref_event_id: refEventId || null,
            header_data: rawHeader ? JSON.stringify(rawHeader) : null,
            remarks: remarks ? String(remarks).slice(0, 500) : null,
            created_by: userId || null,
        });

        await insertEventLines(trx, newId, normalizedLines);
        return getEvent(newId, orgId, trx);
    });
}

export async function updateDraft(eventId, patch, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        await ensureRulesRegistered(trx);
        const evt = await getScopedEvent(trx, eventId, orgId, { lock: true });
        if (evt.status !== 'draft') {
            throw new EventError(EventErrorCodes.EVT_INVALID_STATUS, 'Only draft events can be updated');
        }

        if (patch.expectedUpdatedAt) {
            const expected = new Date(patch.expectedUpdatedAt).getTime();
            const actual = new Date(evt.updated_at).getTime();
            if (expected !== actual) {
                throw new EventError(EventErrorCodes.EVT_CONCURRENT_EDIT, 'Draft was modified by another user');
            }
        }

        const updateData = {};
        if (patch.eventDate !== undefined) updateData.event_date = toDateOnly(patch.eventDate);
        if (patch.remarks !== undefined) updateData.remarks = patch.remarks ? String(patch.remarks).slice(0, 500) : null;
        if (patch.refEventId !== undefined) updateData.ref_event_id = patch.refEventId || null;
        if (patch.headerData !== undefined || patch.header !== undefined) {
            const h = patch.headerData ?? patch.header;
            updateData.header_data = h ? JSON.stringify(h) : null;
        }

        if (Object.keys(updateData).length > 0) {
            await trx('evt_event').where({ id: eventId }).update(updateData);
        }

        if (patch.lines !== undefined) {
            const normalizedLines = normalizeInputLines(patch.lines);
            if (normalizedLines.length > MAX_EVENT_LINES) {
                throw new EventError(EventErrorCodes.EVT_TOO_MANY_LINES, `Event cannot exceed ${MAX_EVENT_LINES} lines`);
            }
            for (const l of normalizedLines) {
                if (l.qty === undefined || l.qty === null || Number(l.qty) <= 0 || Number.isNaN(Number(l.qty))) {
                    throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line ${l.line_no}: qty must be a positive number`);
                }
                if ((!l.line_type && !l.line_type_id) || !l.unit_id) {
                    throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line ${l.line_no}: lineType and unitId are required`);
                }
            }
            await assertNoClientParties(trx, evt.project_id, normalizedLines);
            await assertDraftZeroSum(trx, evt.type_id, evt.project_id, normalizedLines);
            await trx('evt_event_line').where({ event_id: eventId }).delete();
            await insertEventLines(trx, eventId, normalizedLines);
        }

        return getEvent(eventId, evt.org_id, trx);
    });
}

export async function deleteDraft(eventId, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        const evt = await getScopedEvent(trx, eventId, orgId, { lock: true });
        if (evt.status !== 'draft') {
            throw new EventError(EventErrorCodes.EVT_INVALID_STATUS, 'Only draft events can be deleted');
        }
        await trx('evt_event_line').where({ event_id: eventId }).delete();
        await trx('evt_event').where({ id: eventId }).delete();
        return { deleted: true, id: Number(eventId) };
    });
}

/**
 * Core 6-step posting pipeline (dry-run when commit = false).
 */
async function runPostingPipeline(trx, evt, rawLines, { commit = false, userId = null } = {}) {
    await ensureRulesRegistered(trx);
    const errors = [];
    const warnings = [];
    const addError = (lineNo, code, message, details = {}) => errors.push({ lineNo, code, message, details });

    const isReversal = Boolean(evt.reverses_event_id);
    const eventType = await trx('evt_event_type').where({ id: evt.type_id }).first();
    if (!eventType) {
        addError(null, EventErrorCodes.EVT_INVALID_DATA, `Unknown event type "${evt.type_code || evt.type_id}"`);
        return { ok: false, errors, warnings, computedLines: [] };
    }

    const allowedRows = await trx('evt_event_type_line_type as m')
        .join('evt_line_type as lt', 'lt.id', 'm.line_type_id')
        .where('m.event_type_id', evt.type_id)
        .select('lt.*');
    const allowedLineTypes = new Map(allowedRows.map(r => [r.code, r]));

    // ── STEP 1: Fields ──────────────────────────────────────────────────────
    if (rawLines.length === 0) {
        addError(null, EventErrorCodes.EVT_INVALID_DATA, 'Event must contain at least one line');
    }
    if (rawLines.length > MAX_EVENT_LINES) {
        addError(null, EventErrorCodes.EVT_TOO_MANY_LINES, `Event exceeds maximum of ${MAX_EVENT_LINES} lines`);
    }
    const now = new Date();
    const todayLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (toDateOnly(evt.event_date) > todayLocal) {
        addError(null, EventErrorCodes.EVT_DATE_IN_FUTURE, `Event date ${toDateOnly(evt.event_date)} cannot be after today (${todayLocal})`);
    }
    const headerSchema = parseJson(eventType.header_schema);
    if (headerSchema) {
        const hErrors = validateAgainstSchema(parseJson(evt.header_data, {}), headerSchema, 'header');
        for (const msg of hErrors) addError(null, EventErrorCodes.EVT_INVALID_DATA, msg);
    }

    const lineMeta = new Map();
    for (const l of rawLines) {
        const lt = allowedLineTypes.get(l.line_type);
        if (!lt) {
            addError(l.line_no, EventErrorCodes.EVT_LINE_TYPE_NOT_ALLOWED, `Line type "${l.line_type}" is not allowed for event type "${evt.type_code}"`);
            continue;
        }
        lineMeta.set(l.line_no, lt);

        const checkRule = (rule, val, fieldName) => {
            if (rule === 'required' && (val === null || val === undefined || val === '')) {
                addError(l.line_no, EventErrorCodes.EVT_FIELD_REQUIRED, `${fieldName} is required for ${l.line_type}`);
            } else if (rule === 'forbidden' && val !== null && val !== undefined && val !== '') {
                addError(l.line_no, EventErrorCodes.EVT_FIELD_FORBIDDEN, `${fieldName} is forbidden for ${l.line_type}`);
            }
        };
        checkRule(lt.party_rule, l.party_id, 'party_id');
        checkRule(lt.resource_rule, l.resource_id, 'resource_id');
        checkRule(lt.activity_rule, l.activity_id, 'activity_id');
        checkRule(lt.location_rule, l.location_id, 'location_id');

        const qtyNum = Number(l.qty);
        if (Number.isNaN(qtyNum) || qtyNum <= 0) {
            addError(l.line_no, EventErrorCodes.EVT_INVALID_DATA, `qty must be positive for ${l.line_type}`);
        }

        const dataSchema = parseJson(lt.data_schema);
        if (dataSchema && !isReversal) {
            const dErrors = validateAgainstSchema(parseJson(l.line_data, {}), dataSchema, `line_data`);
            for (const msg of dErrors) addError(l.line_no, EventErrorCodes.EVT_INVALID_DATA, msg);
        }
    }

    // ── STEP 2: Scope ───────────────────────────────────────────────────────
    if (eventType.ref_required && !evt.ref_event_id) {
        addError(null, EventErrorCodes.EVT_REF_INVALID, `${evt.type_code} requires a referenced event`);
    }
    if (evt.ref_event_id) {
        const refEvt = await trx('evt_event').where({ id: evt.ref_event_id }).first();
        if (
            !refEvt ||
            Number(refEvt.project_id) !== Number(evt.project_id) ||
            refEvt.status !== 'posted' ||
            (eventType.ref_type_id && Number(refEvt.type_id) !== Number(eventType.ref_type_id))
        ) {
            addError(null, EventErrorCodes.EVT_REF_INVALID, `Referenced event must be a posted event in the same project`);
        }
    }

    const supplierSet = new Set();
    const partyCache = new Map();
    const resourceCache = new Map();
    const activityCache = new Map();

    // Check parties
    const uniquePartyIds = [...new Set(rawLines.map(l => l.party_id).filter(Boolean).map(Number))];
    for (const pid of uniquePartyIds) {
        try {
            const partyRow = await partyService.assertProjectParty(pid, evt.project_id, trx, { orgId: evt.org_id });
            partyCache.set(pid, partyRow);
            if (!isReversal && partyRow.status === 'archived') {
                addError(null, EventErrorCodes.EVT_ARCHIVED_REF, `Party #${pid} is archived`);
            }
            // Business rule: a Client is never a party on event lines (reversals of old data still allowed)
            if (!isReversal && String(partyRow.category || '').toLowerCase() === 'client') {
                for (const l of rawLines.filter(x => Number(x.party_id) === pid)) {
                    addError(l.line_no, EventErrorCodes.EVT_PARTY_NOT_ALLOWED, `${partyRow.name || `Party #${pid}`} is a Client; clients cannot be used in events`);
                }
            }
            const sup = await partyService.isSupplier(pid, evt.project_id, trx, { orgId: evt.org_id });
            if (sup) supplierSet.add(pid);
        } catch (err) {
            addError(null, EventErrorCodes.EVT_SCOPE_MISMATCH, err.message, { partyId: pid, sourceError: err.message });
        }
    }

    // Check resources, activities, locations per line
    for (const l of rawLines) {
        const lt = lineMeta.get(l.line_no);
        if (l.resource_id) {
            try {
                let resRow = resourceCache.get(Number(l.resource_id));
                if (!resRow) {
                    resRow = await catalogService.assertProjectScoped('resource', Number(l.resource_id), evt.project_id, trx);
                    resourceCache.set(Number(l.resource_id), resRow);
                }
                if (!isReversal && resRow.status === 'archived') {
                    addError(l.line_no, EventErrorCodes.EVT_ARCHIVED_REF, `Resource #${l.resource_id} is archived`);
                }
                if (lt?.resource_kinds) {
                    const allowedKinds = String(lt.resource_kinds).split(',').map(s => s.trim());
                    if (!allowedKinds.includes(resRow.kind)) {
                        addError(l.line_no, EventErrorCodes.EVT_KIND_MISMATCH, `Resource kind "${resRow.kind}" is not allowed for ${l.line_type}`);
                    }
                }
            } catch (err) {
                addError(l.line_no, EventErrorCodes.EVT_SCOPE_MISMATCH, err.message);
            }
        }

        if (l.activity_id) {
            try {
                let actRow = activityCache.get(Number(l.activity_id));
                if (!actRow) {
                    actRow = await catalogService.assertProjectScoped('activity', Number(l.activity_id), evt.project_id, trx);
                    activityCache.set(Number(l.activity_id), actRow);
                }
                if (!isReversal && actRow.status === 'archived') {
                    addError(l.line_no, EventErrorCodes.EVT_ARCHIVED_REF, `Activity #${l.activity_id} is archived`);
                }
            } catch (err) {
                addError(l.line_no, EventErrorCodes.EVT_SCOPE_MISMATCH, err.message);
            }
        }

        if (l.location_id) {
            try {
                const locRow = await locationService.assertProjectScoped(Number(l.location_id), evt.project_id, trx, { orgId: evt.org_id });
                if (!isReversal && locRow.status !== 'active') {
                    addError(l.line_no, EventErrorCodes.EVT_ARCHIVED_REF, `Location #${l.location_id} is archived`);
                }
            } catch (err) {
                addError(l.line_no, EventErrorCodes.EVT_SCOPE_MISMATCH, err.message);
            }
        }
    }

    // ── STEP 3: Units ───────────────────────────────────────────────────────
    const computedLines = [];
    for (const l of rawLines) {
        const lt = lineMeta.get(l.line_no);
        let baseQty = l.base_qty ?? null;

        if (!isReversal && lt && errors.every(e => e.lineNo !== l.line_no || e.code !== EventErrorCodes.EVT_SCOPE_MISMATCH)) {
            let converted = null;
            if (l.resource_id && resourceCache.has(Number(l.resource_id))) {
                const resRow = resourceCache.get(Number(l.resource_id));
                try {
                    converted = await catalogService.convertExact(l.qty, Number(l.unit_id), Number(resRow.base_unit_id), Number(l.resource_id), trx);
                } catch (err) {
                    addError(l.line_no, EventErrorCodes.EVT_UNIT_INCOMPATIBLE, err.message);
                }
            } else if (l.activity_id && activityCache.has(Number(l.activity_id))) {
                const actRow = activityCache.get(Number(l.activity_id));
                try {
                    converted = await catalogService.convertExact(l.qty, Number(l.unit_id), Number(actRow.output_unit_id), null, trx);
                } catch (err) {
                    addError(l.line_no, EventErrorCodes.EVT_UNIT_INCOMPATIBLE, err.message);
                }
            }
            if (converted !== null) {
                baseQty = fromMicros(toMicros(converted));
            }
        }

        computedLines.push({
            ...l,
            base_qty: baseQty,
            stock_effect: lt?.stock_effect ?? l.stock_effect ?? 'no_effect',
        });
    }

    if (errors.length > 0 && commit) {
        const first = errors[0];
        throw new EventError(first.code, first.message, { errors });
    }

    // ── STEP 4: Lock (ascending resource_id order) ──────────────────────────
    const lockResourceIds = [...new Set(computedLines.map(l => l.resource_id).filter(Boolean).map(Number))].sort((a, b) => a - b);
    if (commit && lockResourceIds.length > 0) {
        for (const resId of lockResourceIds) {
            await trx.raw('INSERT IGNORE INTO evt_lock (project_id, resource_id) VALUES (?, ?)', [evt.project_id, resId]);
        }
        await trx('evt_lock')
            .where('project_id', evt.project_id)
            .whereIn('resource_id', lockResourceIds)
            .orderBy('resource_id', 'asc')
            .forUpdate()
            .select('resource_id');
    }

    // ── STEP 5: Rules ───────────────────────────────────────────────────────
    if (errors.length === 0) {
        const linesByRule = new Map();
        for (const l of computedLines) {
            const lt = lineMeta.get(l.line_no);
            if (!lt) continue;
            if (!linesByRule.has(lt.posting_rule)) linesByRule.set(lt.posting_rule, []);
            linesByRule.get(lt.posting_rule).push(l);
        }

        for (const [ruleName, ruleLines] of linesByRule.entries()) {
            const ruleFn = getPostingRule(ruleName);
            await ruleFn({
                trx,
                event: evt,
                lines: computedLines,
                ruleLines,
                supplierSet,
                isReversal,
                addError,
                addWarning: (lineNo, code, message) => warnings.push({ lineNo, code, message }),
            });
        }
    }

    if (errors.length > 0) {
        if (commit) {
            const first = errors[0];
            throw new EventError(first.code, first.message, { errors });
        }
        return { ok: false, errors, warnings, computedLines };
    }

    // ── STEP 6: Commit ──────────────────────────────────────────────────────
    if (commit) {
        await trx.raw(
            'INSERT INTO evt_sequence (project_id, event_type_id, last_no) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE last_no = last_no + 1',
            [evt.project_id, evt.type_id]
        );
        // Read last_no back from the row instead of LAST_INSERT_ID(): when the upsert inserts a NEW
        // row, MySQL returns that row's AUTO_INCREMENT id, not the LAST_INSERT_ID(1) value, so the
        // first document of each type got a wrong number. The upsert holds the row lock until commit.
        const seqRow = await trx('evt_sequence')
            .where({ project_id: evt.project_id, event_type_id: evt.type_id })
            .first('last_no');
        const docNo = Number(seqRow.last_no);

        for (const l of computedLines) {
            await trx('evt_event_line').where({ id: l.id }).update({
                base_qty: l.base_qty,
            });
        }

        await trx('evt_event').where({ id: evt.id }).update({
            status: 'posted',
            doc_no: docNo,
            posted_by: userId,
            posted_at: trx.fn.now(),
        });
    }

    return { ok: true, errors: [], warnings, computedLines };
}

export async function validateDraft(eventId, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        const evt = await getScopedEvent(trx, eventId, orgId);
        if (evt.status !== 'draft') {
            throw new EventError(EventErrorCodes.EVT_INVALID_STATUS, 'Only draft events can be validated');
        }
        const rawLines = await fetchEventLines(trx, eventId);
        const result = await runPostingPipeline(trx, evt, rawLines, { commit: false });
        return { ok: result.ok, errors: result.errors, warnings: result.warnings };
    });
}

export async function postEvent(eventId, { userId = null, orgId = null } = {}, externalTrx = null) {
    assertUserId(userId, 'post');
    return withPostingTransaction(externalTrx, async (trx) => {
        const evt = await getScopedEvent(trx, eventId, orgId, { lock: true });
        if (evt.status !== 'draft') {
            throw new EventError(EventErrorCodes.EVT_INVALID_STATUS, `Cannot post event with status "${evt.status}"`);
        }
        const rawLines = await fetchEventLines(trx, eventId);
        await runPostingPipeline(trx, evt, rawLines, { commit: true, userId });
        return getEvent(eventId, evt.org_id, trx);
    });
}

export async function reverseEvent(eventId, { reason, userId = null, orgId = null } = {}, externalTrx = null) {
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
        throw new EventError(EventErrorCodes.EVT_INVALID_DATA, 'A reason is required to reverse an event');
    }
    assertUserId(userId, 'reverse');

    return withPostingTransaction(externalTrx, async (trx) => {
        const orig = await getScopedEvent(trx, eventId, orgId, { lock: true });

        if (orig.status === 'draft' || orig.reverses_event_id) {
            throw new EventError(EventErrorCodes.EVT_NOT_REVERSIBLE, 'Draft events and reversal events cannot be reversed');
        }
        if (orig.status === 'reversed') {
            throw new EventError(EventErrorCodes.EVT_ALREADY_REVERSED, 'Event has already been reversed');
        }

        const existingReversal = await trx('evt_event').where({ reverses_event_id: orig.id }).first();
        if (existingReversal) {
            throw new EventError(EventErrorCodes.EVT_ALREADY_REVERSED, 'Event has already been reversed');
        }

        // Check for posted, non-reversed dependents (e.g. DELIVERY referencing a SUPPLY)
        const dependents = await trx('evt_event as d')
            .join('evt_event_type as dt', 'dt.id', 'd.type_id')
            .leftJoin('evt_event as rev', 'rev.reverses_event_id', 'd.id')
            .where('d.ref_event_id', orig.id)
            .where('d.status', 'posted')
            .whereNull('rev.id')
            .select('d.id', 'dt.code as type_code', 'd.doc_no');

        if (dependents.length > 0) {
            const docList = dependents.map(d => `${d.type_code} #${d.doc_no}`).join(', ');
            throw new EventError(
                EventErrorCodes.EVT_HAS_DEPENDENTS,
                `Cannot reverse event while dependent documents exist: ${docList}. Reverse them first.`,
                { dependents }
            );
        }

        const origLines = await fetchEventLines(trx, orig.id);

        let revId;
        try {
            [revId] = await trx('evt_event').insert({
                org_id: orig.org_id,
                project_id: orig.project_id,
                type_id: orig.type_id,
                event_date: toDateOnly(orig.event_date),
                status: 'draft',
                ref_event_id: orig.ref_event_id,
                reverses_event_id: orig.id,
                header_data: orig.header_data ? (typeof orig.header_data === 'string' ? orig.header_data : JSON.stringify(orig.header_data)) : null,
                remarks: orig.doc_no ? `Reversal of ${orig.type_code} #${orig.doc_no}` : null,
                reason: reason.trim().slice(0, 255),
                created_by: userId || null,
            });
        } catch (err) {
            if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062) {
                throw new EventError(EventErrorCodes.EVT_ALREADY_REVERSED, 'Event has already been reversed');
            }
            throw err;
        }

        const copiedLines = origLines.map(l => ({
            line_no: l.line_no,
            line_type_id: l.line_type_id,
            line_type: l.line_type,
            party_id: l.party_id,
            resource_id: l.resource_id,
            activity_id: l.activity_id,
            location_id: l.location_id,
            qty: l.qty,
            unit_id: l.unit_id,
            base_qty: l.base_qty,
            line_data: parseJson(l.line_data),
            notes: l.notes,
        }));
        await insertEventLines(trx, revId, copiedLines);

        const revEvt = await getScopedEvent(trx, revId, orig.org_id);
        const revLines = await fetchEventLines(trx, revId);
        await runPostingPipeline(trx, revEvt, revLines, { commit: true, userId });

        await trx('evt_event').where({ id: orig.id }).update({
            status: 'reversed',
            reversed_by: userId,
            reversed_at: trx.fn.now(),
        });

        return getEvent(revId, orig.org_id, trx);
    });
}

export async function correctEvent(eventId, { reason, userId = null, orgId = null } = {}, externalTrx = null) {
    assertUserId(userId, 'correct');
    return withPostingTransaction(externalTrx, async (trx) => {
        const orig = await getScopedEvent(trx, eventId, orgId);
        const origLines = await fetchEventLines(trx, orig.id);
        const reversal = await reverseEvent(eventId, { reason, userId, orgId }, trx);

        const draft = await createDraft({
            orgId: orig.org_id,
            projectId: orig.project_id,
            typeCode: orig.type_code,
            eventDate: toDateOnly(orig.event_date),
            headerData: parseJson(orig.header_data),
            remarks: `Correction of ${orig.type_code} #${orig.doc_no}`,
            refEventId: orig.ref_event_id,
            lines: origLines.map(l => ({
                line_no: l.line_no,
                line_type_id: l.line_type_id,
                line_type: l.line_type,
                party_id: l.party_id,
                resource_id: l.resource_id,
                activity_id: l.activity_id,
                location_id: l.location_id,
                qty: l.qty,
                unit_id: l.unit_id,
                line_data: parseJson(l.line_data),
                notes: l.notes,
            })),
            userId,
        }, trx);

        return { reversal, draft };
    });
}

// =========================================================================
// 2. Reading & Aggregation Queries
// =========================================================================

export async function getEvent(eventId, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        const evt = await getScopedEvent(trx, eventId, orgId);
        const lines = await fetchEventLines(trx, eventId);

        const [reversedBy, reverses, refersTo] = await Promise.all([
            trx('evt_event as e').join('evt_event_type as et', 'et.id', 'e.type_id')
                .where('e.reverses_event_id', evt.id).select('e.id', 'et.code as type_code', 'e.doc_no', 'e.status', 'e.event_date').first(),
            evt.reverses_event_id
                ? trx('evt_event as e').join('evt_event_type as et', 'et.id', 'e.type_id')
                    .where('e.id', evt.reverses_event_id).select('e.id', 'et.code as type_code', 'e.doc_no', 'e.status', 'e.event_date').first()
                : null,
            evt.ref_event_id
                ? trx('evt_event as e').join('evt_event_type as et', 'et.id', 'e.type_id')
                    .where('e.id', evt.ref_event_id).select('e.id', 'et.code as type_code', 'e.doc_no', 'e.status', 'e.event_date').first()
                : null,
        ]);

        // Batch resolve labels through each module's service / read contract
        const partyMap = new Map();
        const resourceMap = new Map();
        const activityMap = new Map();
        const locationMap = new Map();
        const unitMap = new Map();

        if (lines.length > 0) {
            const [{ parties }, unitsList] = await Promise.all([
                partyService.getProjectParties(evt.project_id, undefined, evt.org_id),
                catalogService.listUnits(evt.org_id, trx),
            ]);
            for (const p of parties) partyMap.set(Number(p.id), p.name);
            for (const u of unitsList) unitMap.set(Number(u.id), { code: u.code, name: u.name });

            const uniqueRes = [...new Set(lines.map(l => l.resource_id).filter(Boolean).map(Number))];
            const uniqueAct = [...new Set(lines.map(l => l.activity_id).filter(Boolean).map(Number))];
            const uniqueLoc = [...new Set(lines.map(l => l.location_id).filter(Boolean).map(Number))];

            await Promise.all([
                ...uniqueRes.map(async id => {
                    const r = await catalogService.getResource(id, trx);
                    if (r) resourceMap.set(id, { code: r.code, name: r.name, kind: r.kind, base_unit_code: r.base_unit_code });
                }),
                ...uniqueAct.map(async id => {
                    const a = await catalogService.getActivity(id, trx);
                    if (a) activityMap.set(id, { code: a.code, name: a.name, output_unit_code: a.output_unit_code });
                }),
                ...uniqueLoc.map(async id => {
                    const loc = await locationService.getLocation(id, trx);
                    if (loc) locationMap.set(id, { name: loc.name, code: loc.code, path: loc.path });
                }),
            ]);
        }

        return {
            ...evt,
            event_date: toDateOnly(evt.event_date),
            header_data: parseJson(evt.header_data),
            reversed_by: reversedBy || null,
            reverses: reverses || null,
            refers_to: refersTo || null,
            lines: lines.map(l => ({
                ...l,
                line_data: parseJson(l.line_data),
                party_name: l.party_id ? (partyMap.get(Number(l.party_id)) || null) : null,
                resource: l.resource_id ? (resourceMap.get(Number(l.resource_id)) || null) : null,
                activity: l.activity_id ? (activityMap.get(Number(l.activity_id)) || null) : null,
                location: l.location_id ? (locationMap.get(Number(l.location_id)) || null) : null,
                unit: l.unit_id ? (unitMap.get(Number(l.unit_id)) || null) : null,
            })),
        };
    });
}

export async function listEvents(projectId, filter = {}, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        await assertProjectBelongsToOrg(trx, projectId, orgId);

        const page = Math.max(1, Number(filter.page) || 1);
        const limit = Math.min(100, Math.max(1, Number(filter.limit) || 25));
        const offset = (page - 1) * limit;

        let locationIds = null;
        if (filter.locationId) {
            locationIds = await locationService.getDescendantIds(Number(filter.locationId), trx);
            if (!locationIds || locationIds.length === 0) return { items: [], total: 0, page, limit };
        }

        let q = trx('evt_event as e')
            .join('evt_event_type as et', 'et.id', 'e.type_id')
            .where('e.project_id', projectId);
        if (filter.typeCode) q = q.where('et.code', filter.typeCode);
        if (filter.status) q = q.where('e.status', filter.status);
        if (filter.docNo) q = q.where('e.doc_no', Number(filter.docNo));
        if (filter.dateFrom) q = q.where('e.event_date', '>=', toDateOnly(filter.dateFrom));
        if (filter.dateTo) q = q.where('e.event_date', '<=', toDateOnly(filter.dateTo));

        if (filter.partyId || filter.resourceId || filter.activityId || locationIds) {
            q = q.whereExists(function () {
                const sub = this.select(1).from('evt_event_line as l').whereRaw('l.event_id = e.id');
                if (filter.partyId) sub.where('l.party_id', Number(filter.partyId));
                if (filter.resourceId) sub.where('l.resource_id', Number(filter.resourceId));
                if (filter.activityId) sub.where('l.activity_id', Number(filter.activityId));
                if (locationIds) sub.whereIn('l.location_id', locationIds);
            });
        }

        const [{ total }] = await q.clone().count('e.id as total');
        const rows = await q.orderBy('e.event_date', 'desc').orderBy('e.id', 'desc').limit(limit).offset(offset).select('e.*', 'et.code as type_code');

        return {
            items: rows.map(r => ({
                ...r,
                event_date: toDateOnly(r.event_date),
                header_data: parseJson(r.header_data),
            })),
            total: Number(total),
            page,
            limit,
        };
    });
}

export async function getEventTypes(externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        const [eventTypes, lineTypes, links] = await Promise.all([
            trx('evt_event_type').orderBy('id', 'asc'),
            trx('evt_line_type'),
            trx('evt_event_type_line_type'),
        ]);

        const ltMap = new Map(
            lineTypes.map(lt => [
                Number(lt.id),
                {
                    ...lt,
                    resource_kinds: lt.resource_kinds ? String(lt.resource_kinds).split(',').map(s => s.trim()) : null,
                    data_schema: parseJson(lt.data_schema),
                },
            ])
        );

        return eventTypes.map(et => ({
            ...et,
            header_schema: parseJson(et.header_schema),
            line_types: links
                .filter(lnk => Number(lnk.event_type_id) === Number(et.id))
                .map(lnk => ltMap.get(Number(lnk.line_type_id)))
                .filter(Boolean),
        }));
    });
}

/**
 * Business rule: a Supplier has no stock account. Their lines (e.g. SUPPLY_GIVE) stay recorded,
 * but they are left out of stock position and passbook; see getSupplierTotals for what they supplied.
 */
function supplierPartyIdsSubquery(trx, projectId) {
    return trx('proj_parties as sp')
        .join('crm_contacts as sc', 'sc.id', 'sp.contact_id')
        .where('sp.project_id', projectId)
        .whereRaw("LOWER(sc.category) = 'supplier'")
        .select('sp.id');
}

export async function getStockPosition(projectId, { partyId = null, resourceId = null, asOf = null } = {}, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        await assertProjectBelongsToOrg(trx, projectId, orgId);

        const rows = await countedLinesQuery(trx, {
            projectId,
            partyId,
            resourceId,
            dateTo: asOf ? toDateOnly(asOf) : null,
            nonNeutralStock: true,
        })
            .whereNotIn('l.party_id', supplierPartyIdsSubquery(trx, projectId))
            .groupBy('l.party_id', 'l.resource_id')
            .select(
                'l.party_id',
                'l.resource_id',
                trx.raw("SUM(CASE WHEN lt.stock_effect = 'outward' THEN -l.base_qty ELSE l.base_qty END) as balance")
            );

        return rows.map(r => ({
            party_id: Number(r.party_id),
            resource_id: Number(r.resource_id),
            balance: fromMicros(toMicros(r.balance)),
        }));
    });
}

/**
 * Quantity each supplier has supplied, per resource (counted lines only, so reversed supplies drop out).
 * Supplier lines are their outward (giving) lines; quantities are in the resource's base unit.
 */
export async function getSupplierTotals(projectId, { partyId = null, resourceId = null, asOf = null } = {}, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        await assertProjectBelongsToOrg(trx, projectId, orgId);

        const rows = await countedLinesQuery(trx, {
            projectId,
            partyId,
            resourceId,
            dateTo: asOf ? toDateOnly(asOf) : null,
        })
            .whereIn('l.party_id', supplierPartyIdsSubquery(trx, projectId))
            .where('lt.stock_effect', 'outward')
            .groupBy('l.party_id', 'l.resource_id')
            .select(
                'l.party_id',
                'l.resource_id',
                trx.raw('SUM(l.base_qty) as supplied_qty'),
                trx.raw('COUNT(DISTINCT l.event_id) as event_count')
            );

        return rows.map(r => ({
            party_id: Number(r.party_id),
            resource_id: Number(r.resource_id),
            supplied_qty: fromMicros(toMicros(r.supplied_qty)),
            event_count: Number(r.event_count),
        }));
    });
}

export async function getPartyPassbook(projectId, partyId = null, resourceId = null, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        await assertProjectBelongsToOrg(trx, projectId, orgId);

        const rows = await countedLinesQuery(trx, {
            projectId,
            partyId: partyId || null,
            resourceId: resourceId || null,
        })
            .leftJoin('proj_parties as pp', 'pp.id', 'l.party_id')
            .leftJoin('crm_contacts as pc', 'pc.id', 'pp.contact_id')
            .join('evt_event_type as et', 'et.id', 'e.type_id')
            .orderBy('e.event_date', 'asc')
            .orderBy('l.event_id', 'asc')
            .orderBy('l.line_no', 'asc')
            .select(
                'l.event_id',
                'et.code as type_code',
                'e.doc_no',
                'e.status',
                'e.event_date',
                'e.remarks',
                'e.reverses_event_id',
                'l.line_no',
                'lt.code as line_type',
                'l.party_id',
                'l.resource_id',
                'l.activity_id',
                'l.location_id',
                'l.qty',
                'l.unit_id',
                'l.base_qty',
                'l.notes',
                'lt.stock_effect',
                trx.raw("CASE WHEN LOWER(pc.category) = 'supplier' THEN 1 ELSE 0 END as is_supplier")
            );

        const runningByPair = new Map();
        return rows.map(r => {
            const isSupplier = Number(r.is_supplier) === 1;
            const resKey = r.resource_id ? Number(r.resource_id) : null;
            const pairKey = resKey !== null ? `${r.party_id || 0}:${resKey}` : null;
            const rawMicros = toMicros(r.base_qty);
            let effectMicros = 0n;
            if (r.stock_effect === 'inward') effectMicros = rawMicros;
            else if (r.stock_effect === 'outward') effectMicros = -rawMicros;

            let runningBalance = null;
            if (!isSupplier) {
                if (pairKey !== null && r.stock_effect !== 'no_effect') {
                    const nextRunning = (runningByPair.get(pairKey) || 0n) + effectMicros;
                    runningByPair.set(pairKey, nextRunning);
                    runningBalance = fromMicros(nextRunning);
                } else if (pairKey !== null && runningByPair.has(pairKey)) {
                    runningBalance = fromMicros(runningByPair.get(pairKey));
                }
            }
            return {
                ...r,
                is_supplier: isSupplier,
                event_date: toDateOnly(r.event_date),
                effect: fromMicros(effectMicros),
                running_balance: runningBalance,
            };
        });
    });
}

export async function getProgressTotals(projectId, { activityId = null, locationId = null, dateFrom = null, dateTo = null } = {}, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        await assertProjectBelongsToOrg(trx, projectId, orgId);

        let locationIds = null;
        if (locationId) {
            locationIds = await locationService.getDescendantIds(Number(locationId), trx);
            if (!locationIds || locationIds.length === 0) return [];
        }

        const rows = await countedLinesQuery(trx, {
            projectId,
            activityId,
            locationIds,
            dateFrom: dateFrom ? toDateOnly(dateFrom) : null,
            dateTo: dateTo ? toDateOnly(dateTo) : null,
            postingRule: 'progress',
        })
            .groupBy('l.activity_id', 'l.location_id')
            .select(
                'l.activity_id',
                'l.location_id',
                trx.raw('SUM(l.base_qty) as total_qty')
            );

        return rows.map(r => ({
            activity_id: Number(r.activity_id),
            location_id: Number(r.location_id),
            total_qty: fromMicros(toMicros(r.total_qty)),
        }));
    });
}

export async function getUsageTotals(projectId, { resourceId = null, activityId = null, locationId = null, dateFrom = null, dateTo = null } = {}, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        await assertProjectBelongsToOrg(trx, projectId, orgId);

        let locationIds = null;
        if (locationId) {
            locationIds = await locationService.getDescendantIds(Number(locationId), trx);
            if (!locationIds || locationIds.length === 0) return [];
        }

        const rows = await countedLinesQuery(trx, {
            projectId,
            resourceId,
            activityId,
            locationIds,
            dateFrom: dateFrom ? toDateOnly(dateFrom) : null,
            dateTo: dateTo ? toDateOnly(dateTo) : null,
            lineTypeCodes: ['USAGE_MATERIAL', 'USAGE_LABOUR', 'USAGE_EQUIPMENT'],
        })
            .groupBy('l.resource_id')
            .select(
                'l.resource_id',
                trx.raw('SUM(l.base_qty) as total_qty')
            );

        return rows.map(r => ({
            resource_id: Number(r.resource_id),
            total_qty: fromMicros(toMicros(r.total_qty)),
        }));
    });
}

// =========================================================================
// 3. Housekeeping: Integrity Check & Usage Hook Registration
// =========================================================================

export async function checkIntegrity(projectId, orgId = null, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        if (orgId) {
            await assertProjectBelongsToOrg(trx, projectId, orgId);
        }
        const violations = [];
        const add = (type, rows) => {
            for (const row of rows) violations.push({ type, ...row });
        };

        // 1. Posted lines missing base_qty
        const [missingBase] = await trx.raw(`
            SELECT l.id as line_id FROM evt_event_line l
            JOIN evt_event e ON e.id = l.event_id
            WHERE e.project_id = ? AND e.status <> 'draft'
              AND l.base_qty IS NULL
        `, [projectId]);
        add('MISSING_BASE_QTY', missingBase);

        // 2. Line type not allowed for event type
        const [badLineType] = await trx.raw(`
            SELECT l.id as line_id FROM evt_event_line l
            JOIN evt_event e ON e.id = l.event_id
            LEFT JOIN evt_event_type_line_type m ON m.event_type_id = e.type_id AND m.line_type_id = l.line_type_id
            WHERE e.project_id = ? AND m.event_type_id IS NULL
        `, [projectId]);
        add('LINE_TYPE_NOT_ALLOWED', badLineType);

        // 3. Required or forbidden field violations
        const [fieldViolations] = await trx.raw(`
            SELECT l.id as line_id FROM evt_event_line l
            JOIN evt_event e ON e.id = l.event_id
            JOIN evt_line_type t ON t.id = l.line_type_id
            WHERE e.project_id = ? AND e.status <> 'draft' AND (
                (t.party_rule = 'required' AND l.party_id IS NULL) OR (t.party_rule = 'forbidden' AND l.party_id IS NOT NULL) OR
                (t.resource_rule = 'required' AND l.resource_id IS NULL) OR (t.resource_rule = 'forbidden' AND l.resource_id IS NOT NULL) OR
                (t.activity_rule = 'required' AND l.activity_id IS NULL) OR (t.activity_rule = 'forbidden' AND l.activity_id IS NOT NULL) OR
                (t.location_rule = 'required' AND l.location_id IS NULL) OR (t.location_rule = 'forbidden' AND l.location_id IS NOT NULL)
            )
        `, [projectId]);
        add('FIELD_RULE_VIOLATION', fieldViolations);

        // 4. Cross-project resource, activity, location, party
        const [badRes] = await trx.raw(`
            SELECT l.id as line_id FROM evt_event_line l
            JOIN evt_event e ON e.id = l.event_id
            JOIN cat_resource r ON r.id = l.resource_id
            WHERE e.project_id = ? AND (r.project_id IS NULL OR r.project_id <> e.project_id)
        `, [projectId]);
        add('CROSS_PROJECT_RESOURCE', badRes);

        const [badAct] = await trx.raw(`
            SELECT l.id as line_id FROM evt_event_line l
            JOIN evt_event e ON e.id = l.event_id
            JOIN cat_activity a ON a.id = l.activity_id
            WHERE e.project_id = ? AND (a.project_id IS NULL OR a.project_id <> e.project_id)
        `, [projectId]);
        add('CROSS_PROJECT_ACTIVITY', badAct);

        const [badLoc] = await trx.raw(`
            SELECT l.id as line_id FROM evt_event_line l
            JOIN evt_event e ON e.id = l.event_id
            JOIN loc_location x ON x.id = l.location_id
            WHERE e.project_id = ? AND x.project_id <> e.project_id
        `, [projectId]);
        add('CROSS_PROJECT_LOCATION', badLoc);

        const [badParty] = await trx.raw(`
            SELECT l.id as line_id FROM evt_event_line l
            JOIN evt_event e ON e.id = l.event_id
            JOIN proj_parties pp ON pp.id = l.party_id
            WHERE e.project_id = ? AND pp.project_id <> e.project_id
        `, [projectId]);
        add('CROSS_PROJECT_PARTY', badParty);

        // 5. Movement events not summing to zero
        const [nonZeroMov] = await trx.raw(`
            SELECT e.id as event_id, l.resource_id FROM evt_event e
            JOIN evt_event_line l ON l.event_id = e.id
            JOIN evt_line_type t ON t.id = l.line_type_id
            WHERE e.project_id = ? AND e.status <> 'draft' AND t.zero_sum = 1
            GROUP BY e.id, l.resource_id
            HAVING ABS(SUM(CASE WHEN t.stock_effect = 'outward' THEN -l.base_qty ELSE l.base_qty END)) > 0.000001 * COUNT(*)
        `, [projectId]);
        add('NON_ZERO_SUM_MOVEMENT', nonZeroMov);

        // 6. Negative running stock (excluding suppliers)
        const negStock = await getNegativeRunningStockRows(trx, projectId);
        for (const row of negStock) {
            const isSup = await partyService.isSupplier(row.party_id, projectId, trx);
            if (!isSup) {
                violations.push({ type: 'NEGATIVE_RUNNING_STOCK', ...row });
            }
        }

        // 7. Reversal pairing
        const [badRevPair] = await trx.raw(`
            SELECT r.id as event_id FROM evt_event r
            JOIN evt_event o ON o.id = r.reverses_event_id
            WHERE r.project_id = ?
              AND (o.status <> 'reversed' OR r.status <> 'posted' OR o.type_id <> r.type_id
                   OR o.project_id <> r.project_id OR o.event_date <> r.event_date)
        `, [projectId]);
        add('BAD_REVERSAL_PAIR', badRevPair);

        const [orphanReversed] = await trx.raw(`
            SELECT o.id as event_id FROM evt_event o
            LEFT JOIN evt_event r ON r.reverses_event_id = o.id
            WHERE o.project_id = ? AND o.status = 'reversed' AND r.id IS NULL
        `, [projectId]);
        add('ORPHAN_REVERSED_EVENT', orphanReversed);

        const [revOfRev] = await trx.raw(`
            SELECT r2.id as event_id FROM evt_event r2
            JOIN evt_event r1 ON r1.id = r2.reverses_event_id
            WHERE r2.project_id = ? AND r1.reverses_event_id IS NOT NULL
        `, [projectId]);
        add('REVERSAL_OF_REVERSAL', revOfRev);

        // 8. Reversal lines exact copies (positive qty and signed base_qty)
        const [badRevLines] = await trx.raw(`
            SELECT o.id as event_id FROM evt_event o
            JOIN evt_event r ON r.reverses_event_id = o.id
            JOIN evt_event_line lo ON lo.event_id = o.id
            LEFT JOIN evt_event_line lr ON lr.event_id = r.id AND lr.line_no = lo.line_no
            WHERE o.project_id = ? AND (
                lr.id IS NULL OR lr.base_qty <> lo.base_qty OR lr.qty <> lo.qty
                OR NOT (lr.party_id <=> lo.party_id) OR NOT (lr.resource_id <=> lo.resource_id)
                OR NOT (lr.activity_id <=> lo.activity_id) OR NOT (lr.location_id <=> lo.location_id)
            )
        `, [projectId]);
        add('REVERSAL_LINE_MISMATCH', badRevLines);

        // 9. Document number gaps
        const [docGaps] = await trx.raw(`
            SELECT type_id, MAX(doc_no) AS highest, COUNT(*) AS used FROM evt_event
            WHERE project_id = ? AND status <> 'draft'
            GROUP BY type_id HAVING MAX(doc_no) <> COUNT(*)
        `, [projectId]);
        add('DOC_NO_GAP', docGaps);

        // 10. Delivery pointing at non-supply or wrong project
        const [badDeliveryRef] = await trx.raw(`
            SELECT d.id as event_id FROM evt_event d
            JOIN evt_event_type dt ON dt.id = d.type_id
            LEFT JOIN evt_event s ON s.id = d.ref_event_id
            LEFT JOIN evt_event_type st ON st.id = s.type_id
            WHERE d.project_id = ? AND dt.code = 'DELIVERY' AND d.status <> 'draft'
              AND (s.id IS NULL OR st.code <> 'SUPPLY' OR s.project_id <> d.project_id)
        `, [projectId]);
        add('BAD_DELIVERY_REF', badDeliveryRef);

        return violations;
    });
}

let usageRegistered = false;
export function registerWithOtherModules() {
    if (usageRegistered) return;
    catalogService.registerUsageCheck('resource', async (ids) => {
        if (!ids || ids.length === 0) return [];
        const rows = await db('evt_event_line').whereIn('resource_id', ids).distinct('resource_id');
        return rows.map(r => Number(r.resource_id));
    });
    catalogService.registerUsageCheck('activity', async (ids) => {
        if (!ids || ids.length === 0) return [];
        const rows = await db('evt_event_line').whereIn('activity_id', ids).distinct('activity_id');
        return rows.map(r => Number(r.activity_id));
    });
    locationService.registerUsageCheck(async (ids) => {
        if (!ids || ids.length === 0) return [];
        const rows = await db('evt_event_line').whereIn('location_id', ids).distinct('location_id');
        return rows.map(r => Number(r.location_id));
    });
    partyService.registerProjectPartyUsageCheck(async (projPartyIds) => {
        if (!projPartyIds || projPartyIds.length === 0) return [];
        const rows = await db('evt_event_line').whereIn('party_id', projPartyIds).distinct('party_id');
        return rows.map(r => Number(r.party_id));
    });
    usageRegistered = true;
}

// =========================================================================
// 4. Custom Event Type & Line Type Configurator
// =========================================================================

const FIELD_RULES = new Set(['required', 'optional', 'forbidden']);
const STOCK_EFFECTS = new Set(['inward', 'outward', 'no_effect']);
const RESOURCE_KINDS = new Set(['material', 'labour', 'equipment']);

function normalizeCode(raw, label = 'code') {
    const code = String(raw || '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,29}$/.test(code)) {
        throw new EventError(
            EventErrorCodes.EVT_INVALID_DATA,
            `${label} must be 2-30 uppercase letters, digits, or underscores starting with a letter`
        );
    }
    return code;
}

function validateAndBuildLineTypeRow(ltInput) {
    const code = normalizeCode(ltInput.code, 'Line type code');

    const party_rule = ltInput.party_rule || 'optional';
    const resource_rule = ltInput.resource_rule || 'optional';
    const activity_rule = ltInput.activity_rule || 'forbidden';
    const location_rule = ltInput.location_rule || 'optional';
    const stock_effect = ltInput.stock_effect || 'no_effect';
    const posting_rule = ltInput.posting_rule || 'usage';
    const zero_sum = ltInput.zero_sum ? 1 : 0;

    if (!FIELD_RULES.has(party_rule) || !FIELD_RULES.has(resource_rule) || !FIELD_RULES.has(activity_rule) || !FIELD_RULES.has(location_rule)) {
        throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line type "${code}": invalid field rule`);
    }
    if (!STOCK_EFFECTS.has(stock_effect)) {
        throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line type "${code}": invalid stock_effect`);
    }
    if (!Object.prototype.hasOwnProperty.call(POSTING_RULES, posting_rule)) {
        throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line type "${code}": unknown posting_rule "${posting_rule}"`);
    }

    let resource_kinds = null;
    if (Array.isArray(ltInput.resource_kinds) && ltInput.resource_kinds.length > 0) {
        const cleaned = ltInput.resource_kinds.map(k => String(k).trim().toLowerCase()).filter(Boolean);
        for (const k of cleaned) {
            if (!RESOURCE_KINDS.has(k)) {
                throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line type "${code}": invalid resource kind "${k}"`);
            }
        }
        resource_kinds = [...new Set(cleaned)].join(',');
    } else if (typeof ltInput.resource_kinds === 'string' && ltInput.resource_kinds.trim()) {
        const cleaned = ltInput.resource_kinds.split(',').map(k => k.trim().toLowerCase()).filter(Boolean);
        for (const k of cleaned) {
            if (!RESOURCE_KINDS.has(k)) {
                throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line type "${code}": invalid resource kind "${k}"`);
            }
        }
        resource_kinds = [...new Set(cleaned)].join(',');
    }

    let data_schema = null;
    if (ltInput.data_schema) {
        data_schema = typeof ltInput.data_schema === 'string'
            ? ltInput.data_schema
            : JSON.stringify(ltInput.data_schema);
    }

    return {
        code,
        party_rule,
        resource_rule,
        activity_rule,
        location_rule,
        resource_kinds,
        stock_effect,
        zero_sum,
        posting_rule,
        data_schema,
    };
}

export async function listAllLineTypes(externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        const rows = await trx('evt_line_type').orderBy('id', 'asc');
        return rows.map(lt => ({
            ...lt,
            resource_kinds: lt.resource_kinds ? String(lt.resource_kinds).split(',').map(s => s.trim()) : null,
            data_schema: parseJson(lt.data_schema),
        }));
    });
}

export async function createCustomLineType(input, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        const row = validateAndBuildLineTypeRow(input || {});
        try {
            const [id] = await trx('evt_line_type').insert(row);
            const created = await trx('evt_line_type').where({ id }).first();
            return {
                ...created,
                resource_kinds: created.resource_kinds ? String(created.resource_kinds).split(',').map(s => s.trim()) : null,
                data_schema: parseJson(created.data_schema),
            };
        } catch (err) {
            if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062) {
                throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line type code "${row.code}" already exists`);
            }
            throw err;
        }
    });
}

export async function createCustomEventType(input, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        const code = normalizeCode(input?.code, 'Event type code');
        const lineTypesInput = Array.isArray(input?.lineTypes) ? input.lineTypes : [];
        if (lineTypesInput.length === 0) {
            throw new EventError(EventErrorCodes.EVT_INVALID_DATA, 'At least one line type is required');
        }

        const refTypeId = input?.refTypeId ? Number(input.refTypeId) : null;
        if (refTypeId) {
            const refRow = await trx('evt_event_type').where({ id: refTypeId }).first();
            if (!refRow) {
                throw new EventError(EventErrorCodes.EVT_REF_INVALID, 'Referenced event type not found');
            }
        }

        const headerSchema = input?.headerSchema
            ? (typeof input.headerSchema === 'string' ? input.headerSchema : JSON.stringify(input.headerSchema))
            : null;

        let eventTypeId;
        try {
            [eventTypeId] = await trx('evt_event_type').insert({
                code,
                ref_type_id: refTypeId,
                ref_required: input?.refRequired ? 1 : 0,
                header_schema: headerSchema,
            });
        } catch (err) {
            if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062) {
                throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Event type code "${code}" already exists`);
            }
            throw err;
        }

        const linkedIds = new Set();
        for (const item of lineTypesInput) {
            let lineTypeId = item?.lineTypeId ? Number(item.lineTypeId) : null;
            if (lineTypeId) {
                const existing = await trx('evt_line_type').where({ id: lineTypeId }).first();
                if (!existing) {
                    throw new EventError(EventErrorCodes.EVT_NOT_FOUND, `Line type #${lineTypeId} not found`);
                }
            } else {
                const row = validateAndBuildLineTypeRow(item || {});
                try {
                    const [newLtId] = await trx('evt_line_type').insert(row);
                    lineTypeId = newLtId;
                } catch (err) {
                    if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062) {
                        throw new EventError(EventErrorCodes.EVT_INVALID_DATA, `Line type code "${row.code}" already exists`);
                    }
                    throw err;
                }
            }
            if (!linkedIds.has(lineTypeId)) {
                linkedIds.add(lineTypeId);
                await trx('evt_event_type_line_type').insert({
                    event_type_id: eventTypeId,
                    line_type_id: lineTypeId,
                });
            }
        }

        const allTypes = await getEventTypes(trx);
        return allTypes.find(t => Number(t.id) === Number(eventTypeId));
    });
}

export async function attachLineTypeToEventType(eventTypeId, lineTypeId, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        const [et, lt] = await Promise.all([
            trx('evt_event_type').where({ id: eventTypeId }).first(),
            trx('evt_line_type').where({ id: lineTypeId }).first(),
        ]);
        if (!et) throw new EventError(EventErrorCodes.EVT_NOT_FOUND, 'Event type not found');
        if (!lt) throw new EventError(EventErrorCodes.EVT_NOT_FOUND, 'Line type not found');

        const existing = await trx('evt_event_type_line_type')
            .where({ event_type_id: eventTypeId, line_type_id: lineTypeId })
            .first();
        if (!existing) {
            await trx('evt_event_type_line_type').insert({ event_type_id: eventTypeId, line_type_id: lineTypeId });
        }
        const allTypes = await getEventTypes(trx);
        return allTypes.find(t => Number(t.id) === Number(eventTypeId));
    });
}

export async function detachLineTypeFromEventType(eventTypeId, lineTypeId, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        const inUse = await trx('evt_event_line as l')
            .join('evt_event as e', 'e.id', 'l.event_id')
            .where('e.type_id', eventTypeId)
            .where('l.line_type_id', lineTypeId)
            .first();
        if (inUse) {
            throw new EventError(
                EventErrorCodes.EVT_CONFIG_IN_USE,
                'Cannot detach a line type that is already referenced by existing events'
            );
        }
        await trx('evt_event_type_line_type')
            .where({ event_type_id: eventTypeId, line_type_id: lineTypeId })
            .delete();
        return { detached: true };
    });
}

export async function deleteCustomEventType(eventTypeId, externalTrx = null) {
    return withTransaction(externalTrx, async (trx) => {
        const et = await trx('evt_event_type').where({ id: eventTypeId }).first();
        if (!et) throw new EventError(EventErrorCodes.EVT_NOT_FOUND, 'Event type not found');

        const inUse = await trx('evt_event').where({ type_id: eventTypeId }).first();
        if (inUse) {
            throw new EventError(
                EventErrorCodes.EVT_CONFIG_IN_USE,
                `Cannot delete event type "${et.code}" because events already reference it`
            );
        }

        const linkedRows = await trx('evt_event_type_line_type')
            .where({ event_type_id: eventTypeId })
            .select('line_type_id');
        const linkedIds = linkedRows.map(r => Number(r.line_type_id));

        await trx('evt_event_type_line_type').where({ event_type_id: eventTypeId }).delete();
        await trx('evt_event_type').where({ id: eventTypeId }).delete();

        // Clean up line types that were only used by this deleted event type
        for (const ltId of linkedIds) {
            const [otherLink, lineRef] = await Promise.all([
                trx('evt_event_type_line_type').where({ line_type_id: ltId }).first(),
                trx('evt_event_line').where({ line_type_id: ltId }).first(),
            ]);
            if (!otherLink && !lineRef) {
                await trx('evt_line_type').where({ id: ltId }).delete();
            }
        }

        return { deleted: true, id: Number(eventTypeId) };
    });
}
