import { db } from '../../config/database.js';
import AppError from '../../utils/AppError.js';

let statusColumnPromise = null;
async function ensureInteractionStatusColumn() {
    if (!statusColumnPromise) {
        statusColumnPromise = (async () => {
            const hasCol = await db.schema.hasColumn('crm_interactions', 'status');
            if (!hasCol) {
                await db.raw(
                    "ALTER TABLE crm_interactions ADD COLUMN status ENUM('active', 'archived') NOT NULL DEFAULT 'active' AFTER remarks"
                );
            }
        })().catch((err) => {
            statusColumnPromise = null;
            throw err;
        });
    }
    return statusColumnPromise;
}

const applyInteractionStatusFilter = (qb, rawStatus = 'active', alias = 'i') => {
    const col = alias ? `${alias}.status` : 'status';
    const status = String(rawStatus || 'active').toLowerCase();
    if (status === 'archived') {
        qb.where(col, 'archived');
    } else if (status === 'active') {
        qb.where(function () {
            this.where(col, 'active').orWhereNull(col);
        });
    }
    return qb;
};

async function assertScopedInteraction(connection, orgId, scope, interactionId) {
    const { contactId = null, cpId = null, contactPersonId = null } =
        typeof scope === 'object' && scope !== null ? scope : { contactId: scope };
    const targetCpId = cpId || contactPersonId;

    const existing = await connection('crm_interactions as i')
        .join('crm_contact_persons as cp', 'i.cp_id', 'cp.id')
        .join('crm_contacts as c', 'cp.cp_id', 'c.id')
        .where({ 'i.id': interactionId, 'c.org_id': orgId })
        .modify((qb) => {
            if (targetCpId) qb.andWhere('i.cp_id', targetCpId);
            if (contactId) qb.andWhere('cp.cp_id', contactId);
        })
        .first('i.id');

    if (!existing) {
        throw new AppError('Interaction not found or unauthorized', 404);
    }
    return existing;
}

async function assertScopedContactPerson(connection, cpId, orgId) {
    const person = await connection('crm_contact_persons as cp')
        .join('crm_contacts as c', 'cp.cp_id', 'c.id')
        .where({ 'cp.id': cpId, 'c.org_id': orgId })
        .first('cp.id', 'cp.cp_id as contact_id', 'cp.name');
    if (!person) throw new AppError('Contact person not found', 404);
    return person;
}

async function resolveCpId(connection, orgId, { cp_id, contact_person_id, contact_id }) {
    const requestedCpId = cp_id || contact_person_id;
    if (requestedCpId) {
        const person = await assertScopedContactPerson(connection, requestedCpId, orgId);
        if (contact_id && Number(person.contact_id) !== Number(contact_id)) {
            throw new AppError('Contact person does not belong to the specified party', 400);
        }
        return person.id;
    }

    if (contact_id) {
        const party = await connection('crm_contacts').where({ id: contact_id, org_id: orgId }).first('id');
        if (!party) throw new AppError('Contact not found', 404);

        const primary = await connection('crm_contact_persons')
            .where({ cp_id: contact_id })
            .orderByRaw("CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC")
            .orderBy('is_primary', 'desc')
            .orderBy('id', 'asc')
            .first('id');
        if (!primary) {
            throw new AppError('No contact person found for this party; add a contact person first', 400);
        }
        return primary.id;
    }

    throw new AppError('cp_id is required', 400);
}

/**
 * List interactions for an organization, optionally filtered by cp_id, contact_id (party), or type.
 */
export async function listInteractions(orgId, query = {}) {
    await ensureInteractionStatusColumn();
    const page = parseInt(query.page, 10) || 1;
    const limit = Math.min(parseInt(query.limit, 10) || 50, 200);
    const offset = (page - 1) * limit;

    const baseQuery = db('crm_interactions as i')
        .join('crm_contact_persons as cp', 'i.cp_id', 'cp.id')
        .join('crm_contacts as c', 'cp.cp_id', 'c.id')
        .leftJoin('iam_users as u', 'i.interacted_by', 'u.id')
        .where('c.org_id', orgId);

    applyInteractionStatusFilter(baseQuery, query.status || 'active', 'i');

    const filterCpId = query.cp_id || query.contact_person_id;
    if (filterCpId) baseQuery.where('i.cp_id', Number(filterCpId));
    if (query.contact_id) baseQuery.where('cp.cp_id', Number(query.contact_id));
    if (query.type) baseQuery.where('i.type', query.type);

    const countRow = await baseQuery.clone().count('i.id as total').first();
    const total = parseInt(countRow?.total || 0, 10);

    const interactions = await baseQuery
        .select(
            'i.*',
            'cp.cp_id as contact_id',
            'cp.name as contact_person_name',
            'cp.designation as contact_person_designation',
            'c.name as contact_name',
            'c.category as contact_category',
            'u.user_name as interacted_by_name'
        )
        .orderBy('i.interaction_date', 'desc')
        .orderBy('i.id', 'desc')
        .limit(limit)
        .offset(offset);

    return { interactions, total, page, limit };
}

/**
 * Fetch all interactions for a single party (across its contact persons), ordered newest first.
 */
export async function getInteractionsForContact(contactId, connection = db) {
    await ensureInteractionStatusColumn();
    const q = connection('crm_interactions as i')
        .join('crm_contact_persons as cp', 'i.cp_id', 'cp.id')
        .leftJoin('iam_users as u', 'i.interacted_by', 'u.id')
        .where({ 'cp.cp_id': contactId })
        .select(
            'i.*',
            'cp.cp_id as contact_id',
            'cp.name as contact_person_name',
            'cp.designation as contact_person_designation',
            'u.user_name as interacted_by_name'
        )
        .orderBy('i.interaction_date', 'desc')
        .orderBy('i.id', 'desc');
    return applyInteractionStatusFilter(q, 'active', 'i');
}

/**
 * Fetch interactions grouped by parent party contact_id for bulk list enrichment.
 */
export async function getInteractionsByContactIds(contactIds, options = {}, connection = db) {
    if (!Array.isArray(contactIds) || contactIds.length === 0) return {};
    await ensureInteractionStatusColumn();
    const q = connection('crm_interactions as i')
        .join('crm_contact_persons as cp', 'i.cp_id', 'cp.id')
        .whereIn('cp.cp_id', contactIds)
        .select('i.*', 'cp.cp_id as contact_id', 'cp.name as contact_person_name');
    applyInteractionStatusFilter(q, options.status || 'active', 'i');
    if (options.unassignedOnly) q.whereNull('i.interacted_by');
    const rows = await q;

    return rows.reduce((acc, row) => {
        if (!acc[row.contact_id]) acc[row.contact_id] = [];
        acc[row.contact_id].push(row);
        return acc;
    }, {});
}

/**
 * Aggregate latest Call, Site Visit, follow-up date, and remark per parent party contact_id.
 */
export async function getLatestSummaryByContactIds(contactIds, connection = db) {
    if (!Array.isArray(contactIds) || contactIds.length === 0) return {};
    await ensureInteractionStatusColumn();

    const aggregated = await connection('crm_interactions as i')
        .join('crm_contact_persons as cp', 'i.cp_id', 'cp.id')
        .whereIn('cp.cp_id', contactIds)
        .whereIn('i.type', ['Call', 'Site Visit'])
        .modify((qb) => applyInteractionStatusFilter(qb, 'active', 'i'))
        .groupBy('cp.cp_id', 'i.type')
        .select('cp.cp_id as contact_id', 'i.type')
        .max('i.interaction_date as latest_date')
        .max('i.follow_up_date as latest_follow_up');

    const latestByContact = {};
    aggregated.forEach(agg => {
        if (!latestByContact[agg.contact_id]) {
            latestByContact[agg.contact_id] = {
                called_date: null,
                visited_date: null,
                call_on_date: null,
                interaction_remark: null
            };
        }
        const t = agg.type.toLowerCase();
        if (t === 'call') {
            latestByContact[agg.contact_id].called_date = agg.latest_date;
            latestByContact[agg.contact_id].call_on_date = agg.latest_follow_up;
        } else if (t === 'site visit') {
            latestByContact[agg.contact_id].visited_date = agg.latest_date;
        }
    });

    const latestOverall = await connection('crm_interactions as i')
        .join('crm_contact_persons as cp', 'i.cp_id', 'cp.id')
        .whereIn('cp.cp_id', contactIds)
        .modify((qb) => applyInteractionStatusFilter(qb, 'active', 'i'))
        .whereRaw(`i.id = (
            SELECT MAX(i2.id)
            FROM crm_interactions i2
            JOIN crm_contact_persons cp2 ON i2.cp_id = cp2.id
            WHERE cp2.cp_id = cp.cp_id
              AND (i2.status = 'active' OR i2.status IS NULL)
        )`)
        .select('cp.cp_id as contact_id', 'i.remarks', 'i.follow_up_date');

    latestOverall.forEach(latest => {
        if (!latestByContact[latest.contact_id]) {
            latestByContact[latest.contact_id] = {
                called_date: null,
                visited_date: null,
                call_on_date: null,
                interaction_remark: null
            };
        }
        latestByContact[latest.contact_id].interaction_remark = latest.remarks;
        if (latest.follow_up_date && !latestByContact[latest.contact_id].call_on_date) {
            latestByContact[latest.contact_id].call_on_date = latest.follow_up_date;
        }
    });

    return latestByContact;
}

/**
 * Aggregate active interaction counts and latest interaction dates per contact ID.
 */
export async function getInteractionStatsByContactIds(contactIds, connection = db) {
    if (!Array.isArray(contactIds) || contactIds.length === 0) return {};
    await ensureInteractionStatusColumn();
    const stats = {};
    for (let i = 0; i < contactIds.length; i += 1000) {
        const chunk = contactIds.slice(i, i + 1000);
        const rows = await connection('crm_interactions as i')
            .join('crm_contact_persons as cp', 'i.cp_id', 'cp.id')
            .whereIn('cp.cp_id', chunk)
            .modify((qb) => applyInteractionStatusFilter(qb, 'active', 'i'))
            .groupBy('cp.cp_id')
            .select('cp.cp_id as contact_id')
            .count('i.id as count')
            .max('i.interaction_date as last_date');
        rows.forEach((row) => {
            stats[row.contact_id] = {
                count: Number(row.count) || 0,
                last_date: row.last_date || null
            };
        });
    }
    return stats;
}

/**
 * Create a single interaction for an org-scoped contact person.
 */
export async function createInteraction(orgId, data, options = {}) {
    const connection = options.transaction || db;
    const { cp_id, contact_person_id, contact_id, type, interaction_date, follow_up_date, remarks, interacted_by } = data;

    if ((!cp_id && !contact_person_id && !contact_id) || !type || !interaction_date) {
        throw new AppError('Missing required interaction fields', 400);
    }

    const resolvedCpId = await resolveCpId(connection, orgId, { cp_id, contact_person_id, contact_id });

    const [newId] = await connection('crm_interactions').insert({
        cp_id: resolvedCpId,
        type,
        interaction_date,
        follow_up_date: follow_up_date || null,
        remarks: remarks || null,
        interacted_by: interacted_by || null,
        created_at: connection.fn.now(),
        updated_at: connection.fn.now()
    });

    return newId;
}

/**
 * Create multiple interactions from a contact create/update payload.
 */
export async function createInteractionsBatch(orgId, contactId, rawInteractions, options = {}) {
    const items = Array.isArray(rawInteractions)
        ? rawInteractions
        : (rawInteractions ? [rawInteractions] : []);

    for (const item of items) {
        if (!item || !item.type || (options.skipExisting && item.id)) continue;
        await createInteraction(orgId, {
            cp_id: item.cp_id || item.contact_person_id || null,
            contact_id: contactId,
            type: item.type,
            interaction_date: item.interaction_date || new Date().toISOString().split('T')[0],
            follow_up_date: item.follow_up_date || null,
            remarks: item.remarks || null,
            interacted_by: item.interacted_by || options.defaultInteractedBy || options.userId || null
        }, { transaction: options.transaction });
    }
}

/**
 * Archive or restore a single interaction belonging to a contact person or party in the org.
 */
export async function updateInteractionStatus(orgId, scope, interactionId, nextStatus, options = {}) {
    await ensureInteractionStatusColumn();
    const connection = options.transaction || db;
    const resolvedStatus = nextStatus === 'archived' ? 'archived' : 'active';
    await assertScopedInteraction(connection, orgId, scope, interactionId);
    await connection('crm_interactions')
        .where({ id: interactionId })
        .update({ status: resolvedStatus, updated_at: connection.fn.now() });
    return true;
}

/**
 * Delete a single interaction belonging to a contact person or party in the org.
 */
export async function deleteInteraction(orgId, scope, interactionId, options = {}) {
    const connection = options.transaction || db;
    await assertScopedInteraction(connection, orgId, scope, interactionId);
    await connection('crm_interactions').where({ id: interactionId }).delete();
    return true;
}

/**
 * Delete all interactions for a set/subquery of parent party contact IDs.
 */
export async function deleteInteractionsByContactIds(contactIdsOrSubquery, options = {}) {
    const connection = options.transaction || db;
    return connection('crm_interactions')
        .whereIn('cp_id', connection('crm_contact_persons').whereIn('cp_id', contactIdsOrSubquery).select('id'))
        .delete();
}

export default {
    listInteractions,
    getInteractionsForContact,
    getInteractionsByContactIds,
    getLatestSummaryByContactIds,
    getInteractionStatsByContactIds,
    createInteraction,
    createInteractionsBatch,
    updateInteractionStatus,
    deleteInteraction,
    deleteInteractionsByContactIds
};
