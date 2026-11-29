import { db } from '../../config/database.js';
import AppError from '../../utils/AppError.js';
import { findOrCreateSector } from '../shared/sectorService.js';
import { findOrCreateJobNature } from '../shared/jobNatureService.js';
import interactionService from '../interactions/interactionService.js';
import partyContactService from './partyContactService.js';
import { applyPartyOverrides, saveProjectOverrides } from './partyRegistryService.js';

const PROJECT_PARTY_FIELD_MAP = {
    name: 'c.name',
    category: 'c.category',
    location: 'c.address',
    email: 'c.email',
    contact_person: 'c.contact_person',
    mobile: 'c.mobile',
    website: 'c.website',
    job_nature: 'jn.job_name',
    address: 'c.address',
    telephone_no: 'c.telephone_no',
};

const VALID_CATEGORIES = ['Contractor', 'Supplier', 'Consultant', 'Manufacturer', 'Service Provider', 'Client', 'PMC'];
const CONTACT_CATEGORIES = ['Contractor', 'Consultants', 'Supplier', 'Client', 'PMC'];
const CONTACT_FIELDS = [
    'id', 'org_id', 'name', 'sector_id', 'job_nature_id', 'category',
    'contact_person', 'designation', 'telephone_no', 'mobile', 'email', 'address',
    'location', 'website', 'gst_no', 'constitution', 'reference',
    'remarks', 'status', 'created_by', 'updated_by', 'created_at', 'updated_at'
];

/**
 * Startup self-healing schema migration for CRM/Parties tables.
 */
export async function initializeCrmSchema() {
    const tables = ['crm_contacts', 'crm_job_nature', 'crm_sectors'];
    for (const t of tables) {
        const hasTable = await db.schema.hasTable(t);
        if (!hasTable) continue;

        if (t === 'crm_contacts') {
            if (await db.schema.hasColumn(t, 'scope')) {
                await db.schema.alterTable(t, (table) => {
                    table.dropColumn('scope');
                });
                console.log('Dropped crm_contacts.scope column');
            }
            if (!(await db.schema.hasColumn(t, 'status'))) {
                await db.schema.alterTable(t, (table) => {
                    table.enu('status', ['active', 'archived']).notNullable().defaultTo('active');
                });
                console.log('Added crm_contacts.status with active default');
            }
            if (await db.schema.hasColumn(t, 'archived_at')) {
                await db.schema.alterTable(t, (table) => {
                    table.dropColumn('archived_at');
                });
            }
            if (!(await db.schema.hasColumn(t, 'created_by'))) {
                await db.schema.alterTable(t, (table) => {
                    table.integer('created_by').unsigned().nullable();
                    table.foreign('created_by', 'fk_contacts_created_by').references('id').inTable('iam_users').onDelete('SET NULL');
                });
            }
            if (!(await db.schema.hasColumn(t, 'updated_by'))) {
                await db.schema.alterTable(t, (table) => {
                    table.integer('updated_by').unsigned().nullable();
                    table.foreign('updated_by', 'fk_contacts_updated_by').references('id').inTable('iam_users').onDelete('SET NULL');
                });
            }

            const [statusIdx] = await db.raw("SHOW INDEXES FROM crm_contacts WHERE Key_name = 'idx_contacts_org_status'");
            if (!statusIdx || statusIdx.length === 0) {
                await db.raw('ALTER TABLE crm_contacts ADD INDEX idx_contacts_org_status (org_id, status)');
            }

            if (await db.schema.hasColumn(t, 'responsibility')) {
                await db.raw(`
                    UPDATE crm_contacts c
                    JOIN iam_users u
                      ON u.org_id = c.org_id
                     AND LOWER(TRIM(u.user_name)) = LOWER(TRIM(c.responsibility))
                    SET c.created_by = u.id
                    WHERE c.created_by IS NULL
                      AND c.responsibility IS NOT NULL
                      AND TRIM(c.responsibility) != ''
                `);
                await db.raw(`
                    UPDATE crm_contacts c
                    JOIN iam_users u
                      ON u.org_id = c.org_id
                     AND LOWER(TRIM(u.user_name)) LIKE CONCAT(LOWER(TRIM(c.responsibility)), ' %')
                    SET c.created_by = u.id
                    WHERE c.created_by IS NULL
                      AND c.responsibility IS NOT NULL
                      AND CHAR_LENGTH(TRIM(c.responsibility)) >= 3
                `);
            }
        }

        const hasOrgId = await db.schema.hasColumn(t, 'org_id');
        if (!hasOrgId) {
            await db.schema.alterTable(t, (table) => {
                table.integer('org_id').unsigned().nullable();
            });
            await db(t).update({ org_id: 2 });
            await db.schema.alterTable(t, (table) => {
                table.integer('org_id').unsigned().notNullable().alter();
            });
        }
    }

    if (!(await db.schema.hasTable('crm_change_log'))) {
        await db.schema.createTable('crm_change_log', (table) => {
            table.increments('id');
            table.integer('org_id').unsigned().notNullable();
            table.integer('entity_id').unsigned().notNullable();
            table.string('action', 30).notNullable();
            table.json('before_data').nullable();
            table.json('after_data').nullable();
            table.string('reason', 255).nullable();
            table.integer('user_id').unsigned().nullable();
            table.dateTime('at').notNullable().defaultTo(db.fn.now());
            table.index(['org_id', 'entity_id', 'at'], 'idx_crm_log_entity');
        });
        console.log('Created crm_change_log table');
    }

    if (!(await db.schema.hasTable('crm_contact_persons'))) {
        await db.schema.createTable('crm_contact_persons', (table) => {
            table.increments('id');
            table.integer('contact_id').unsigned().notNullable()
                .references('id').inTable('crm_contacts').onDelete('CASCADE');
            table.string('name', 100).notNullable();
            table.string('designation', 100).nullable();
            table.string('department', 100).nullable();
            table.string('telephone_no', 100).nullable();
            table.string('mobile', 100).nullable();
            table.string('email', 255).nullable();
            table.boolean('is_primary').notNullable().defaultTo(false);
            table.enum('status', ['active', 'archived']).notNullable().defaultTo('active');
            table.integer('created_by').unsigned().nullable();
            table.integer('updated_by').unsigned().nullable();
            table.timestamps(true, true);
            table.index(['contact_id', 'status'], 'idx_cp_contact');
            table.index(['mobile'], 'idx_cp_mobile');
            table.index(['email'], 'idx_cp_email');
        });
        console.log('Created crm_contact_persons table');

        await db.raw(`
            INSERT INTO crm_contact_persons (
                contact_id, name, designation, telephone_no, mobile, email, is_primary, status, created_by, updated_by
            )
            SELECT
                c.id,
                COALESCE(NULLIF(TRIM(c.contact_person), ''), c.name),
                c.designation,
                c.telephone_no,
                c.mobile,
                c.email,
                1,
                'active',
                c.created_by,
                c.updated_by
            FROM crm_contacts c
            WHERE NOT EXISTS (
                SELECT 1 FROM crm_contact_persons cp WHERE cp.contact_id = c.id
            )
              AND (
                (c.contact_person IS NOT NULL AND TRIM(c.contact_person) != '')
                OR (c.telephone_no IS NOT NULL AND TRIM(c.telephone_no) != '')
                OR (c.mobile IS NOT NULL AND TRIM(c.mobile) != '')
                OR (c.email IS NOT NULL AND TRIM(c.email) != '')
              )
        `);
        console.log('Backfilled crm_contact_persons from crm_contacts');
    } else if (await db.schema.hasColumn('crm_contact_persons', 'org_id')) {
        for (const idxName of ['idx_cp_org_contact', 'idx_cp_mobile', 'idx_cp_email']) {
            const [idx] = await db.raw(`SHOW INDEXES FROM crm_contact_persons WHERE Key_name = ?`, [idxName]);
            if (idx && idx.length > 0) {
                await db.raw(`ALTER TABLE crm_contact_persons DROP INDEX ${idxName}`);
            }
        }
        await db.schema.alterTable('crm_contact_persons', (table) => {
            table.dropColumn('org_id');
        });
        await db.raw('ALTER TABLE crm_contact_persons ADD INDEX idx_cp_contact (contact_id, status)');
        await db.raw('ALTER TABLE crm_contact_persons ADD INDEX idx_cp_mobile (mobile)');
        await db.raw('ALTER TABLE crm_contact_persons ADD INDEX idx_cp_email (email)');
        console.log('Dropped org_id from crm_contact_persons');
    }
}

export async function writePartyChangeLog(connection, { orgId, entityId, action, beforeData = null, afterData = null, reason = null, userId = null }) {
    if (!(await connection.schema.hasTable('crm_change_log'))) return;
    await connection('crm_change_log').insert({
        org_id: orgId,
        entity_id: entityId,
        action,
        before_data: beforeData !== null && beforeData !== undefined ? JSON.stringify(beforeData) : null,
        after_data: afterData !== null && afterData !== undefined ? JSON.stringify(afterData) : null,
        reason: reason ? String(reason).trim().slice(0, 255) : null,
        user_id: userId || null
    });
}

export function resolveCategory(cat, fallback = 'Contractor') {
    if (!cat) return fallback;
    const clean = String(cat).trim();
    if (!clean) return fallback;
    const matched = VALID_CATEGORIES.find(c => c.toLowerCase() === clean.toLowerCase());
    if (matched) return matched;
    if (clean.toLowerCase() === 'consultants') return 'Consultant';
    throw new AppError(`Invalid category "${cat}". Allowed categories are: ${VALID_CATEGORIES.join(', ')}`, 400);
}

export function applyPartyScopeFilter(qb, scopeMode = 'all', alias = 'c') {
    const col = alias ? `${alias}.category` : 'category';
    if (scopeMode === 'client') {
        return qb.whereRaw('LOWER(??) = ?', [col, 'client']);
    }
    if (scopeMode === 'vendor') {
        return qb.where(function () {
            this.whereNull(col)
                .orWhereRaw('LOWER(??) NOT IN (?, ?)', [col, 'client', 'pmc']);
        });
    }
    return qb;
}

function positiveId(value, field) {
    const num = Number(value);
    if (!Number.isInteger(num) || num <= 0) {
        throw new AppError(`${field} must be a positive integer`, 400);
    }
    return num;
}

function isDuplicateEntry(error) {
    return error?.code === 'ER_DUP_ENTRY' || error?.errno === 1062;
}

function duplicateLinkError(contactId, projectId) {
    return new AppError(`Contact ${contactId} is already linked to project ${projectId}`, 409);
}

async function getScopedProject(connection, projectId, orgId) {
    const project = await connection('proj_projects').where({ id: projectId, org_id: orgId }).first();
    if (!project) throw new AppError('Project not found', 404);
    return project;
}

async function getScopedContact(connection, contactId, orgId) {
    const contact = await connection('crm_contacts').where({ id: contactId, org_id: orgId }).first();
    if (!contact) throw new AppError('Contact not found', 404);
    return contact;
}

async function resolveContactReferences(orgId, data, connection = db) {
    const resolved = { ...data };
    if ((data.sector || data.sector_name) && !data.sector_id) {
        resolved.sector_id = await findOrCreateSector(orgId, data.sector || data.sector_name, connection);
    }
    if ((data.job_nature || data.job_nature_name || data.job_name) && !data.job_nature_id && !data.job_id) {
        resolved.job_nature_id = await findOrCreateJobNature(
            orgId, data.job_nature || data.job_nature_name || data.job_name, connection
        );
    }
    return resolved;
}

/**
 * List parties with unified filtering, search, pagination, and interaction summaries.
 */
export async function listParties(orgId, query = {}, options = {}) {
    const scopeMode = options.scopeMode || query.party_type || 'all';
    const defaultLimit = scopeMode === 'vendor' ? 10 : 20;
    const page = parseInt(query.page) || 1;
    const limit = parseInt(query.limit) || defaultLimit;
    const offset = query.agentRead === true ? (query.agentOffset || 0) : (page - 1) * limit;

    const includeProjectInfo = Boolean(query.project_id);

    const baseQuery = db('crm_contacts as c')
        .leftJoin('crm_job_nature as jn', 'c.job_nature_id', 'jn.id')
        .leftJoin('crm_sectors as s', 'c.sector_id', 's.id')
        .leftJoin('iam_users as cu', 'c.created_by', 'cu.id')
        .andWhere('c.org_id', orgId);

    if (includeProjectInfo) {
        baseQuery
            .leftJoin('proj_parties as pp', 'c.id', 'pp.contact_id')
            .leftJoin('proj_projects as p', 'pp.project_id', 'p.id');
        if (query.project_id) {
            baseQuery.andWhere('pp.project_id', Number(query.project_id));
        }
    }

    applyPartyScopeFilter(baseQuery, scopeMode, 'c');

    const applyFilters = (qb) => {
        if (query.status === 'archived') {
            qb = qb.where('c.status', 'archived');
        } else if (query.status !== 'all') {
            qb = qb.where('c.status', 'active');
        }

        if (query.search) {
            const term = `%${String(query.search).trim()}%`;
            qb = qb.where(function () {
                this.where('c.name', 'like', term)
                    .orWhere('c.contact_person', 'like', term)
                    .orWhere('c.mobile', 'like', term)
                    .orWhere('c.email', 'like', term)
                    .orWhere('c.location', 'like', term)
                    .orWhere('jn.job_name', 'like', term)
                    .orWhereExists(function () {
                        this.select(db.raw('1'))
                            .from('crm_contact_persons as cp')
                            .whereRaw('cp.contact_id = c.id')
                            .andWhere('cp.status', 'active')
                            .andWhere(function () {
                                this.where('cp.name', 'like', term)
                                    .orWhere('cp.mobile', 'like', term)
                                    .orWhere('cp.telephone_no', 'like', term)
                                    .orWhere('cp.email', 'like', term);
                            });
                    });
            });
        }
        if (query.company || query.name) qb = qb.where('c.name', 'like', `%${query.company || query.name}%`);
        if (query.person || query.contact_person) qb = qb.where('c.contact_person', 'like', `%${query.person || query.contact_person}%`);
        if (query.location) qb = qb.where('c.location', 'like', `%${query.location}%`);
        if (query.jobNature || query.job_nature) qb = qb.where('jn.job_name', 'like', `%${query.jobNature || query.job_nature}%`);

        if (query.category) {
            qb = qb.where('c.category', resolveCategory(query.category));
        }
        if (query.categories && query.categories.length > 0) {
            let cats = Array.isArray(query.categories) ? query.categories : String(query.categories).split(',').filter(Boolean);
            if (cats.length > 0) {
                cats = cats.map(c => c.toLowerCase());
                if (cats.includes('consultant') && !cats.includes('consultants')) cats.push('consultants');
                if (cats.includes('consultants') && !cats.includes('consultant')) cats.push('consultant');
                qb = qb.whereIn(db.raw('LOWER(c.category)'), cats);
            }
        }
        if (query.jobs && query.jobs.length > 0) {
            const jobs = Array.isArray(query.jobs) ? query.jobs : String(query.jobs).split(',').filter(Boolean);
            if (jobs.length > 0) {
                const hasNames = jobs.some(j => isNaN(parseInt(j)));
                qb = hasNames ? qb.whereIn('jn.job_name', jobs) : qb.whereIn('c.job_nature_id', jobs);
            }
        }
        if (query.sectors && query.sectors.length > 0) {
            const sectors = Array.isArray(query.sectors) ? query.sectors : String(query.sectors).split(',').filter(Boolean);
            if (sectors.length > 0) {
                const hasNames = sectors.some(s => isNaN(parseInt(s)));
                qb = hasNames ? qb.whereIn('s.sector_name', sectors) : qb.whereIn('c.sector_id', sectors);
            }
        }
        return qb;
    };

    const countRes = await applyFilters(baseQuery.clone()).countDistinct('c.id as total').first();
    const total = parseInt(countRes?.total || 0);

    const selectFields = [
        'c.*',
        'jn.job_name',
        's.sector_name',
        'cu.user_name as created_by_name',
        'cu.user_name as responsibility'
    ];
    if (includeProjectInfo) {
        selectFields.push('pp.project_id', 'p.name as project_name');
    }

    const rows = await applyFilters(baseQuery)
        .select(...selectFields)
        .orderBy('c.created_at', 'asc')
        .limit(limit)
        .offset(offset);

    if (query.agentRead === true || rows.length === 0) {
        return { parties: rows, total, page, limit };
    }

    const ids = rows.map(r => r.id);
    const contactSummaries = await partyContactService.getContactSummariesByPartyIds(orgId, ids);

    if (scopeMode === 'client') {
        const latestByContact = await interactionService.getLatestSummaryByContactIds(ids);

        return {
            parties: rows.map(c => {
                const summary = contactSummaries[c.id];
                return {
                    ...partyContactService.overlayPrimaryContact(c, summary?.primary),
                    contact_persons_count: summary?.count || 0,
                    called_date: latestByContact[c.id]?.called_date || null,
                    visited_date: latestByContact[c.id]?.visited_date || null,
                    call_on_date: latestByContact[c.id]?.call_on_date || null,
                    interaction_remark: latestByContact[c.id]?.interaction_remark || null
                };
            }),
            total,
            page,
            limit
        };
    }

    let interactionsByContact = {};
    if (query.include_interactions === 'true' || query.include_interactions === true) {
        interactionsByContact = await interactionService.getInteractionsByContactIds(ids, { unassignedOnly: true });
    }

    return {
        parties: rows.map(v => {
            const summary = contactSummaries[v.id];
            return {
                ...partyContactService.overlayPrimaryContact(v, summary?.primary),
                contact_persons_count: summary?.count || 0,
                web_site: v.website,
                self_remark: v.remarks,
                job_id: v.job_nature_id,
                interactions: interactionsByContact[v.id] || []
            };
        }),
        total,
        page,
        limit
    };
}

/**
 * Fetch single party details along with interactions.
 */
export async function getPartyById(orgId, id, options = {}) {
    const scopeMode = options.scopeMode || 'all';
    const q = db('crm_contacts as c')
        .leftJoin('crm_job_nature as jn', 'c.job_nature_id', 'jn.id')
        .leftJoin('crm_sectors as s', 'c.sector_id', 's.id')
        .leftJoin('iam_users as cu', 'c.created_by', 'cu.id')
        .where({ 'c.id': id, 'c.org_id': orgId });

    applyPartyScopeFilter(q, scopeMode, 'c');

    const party = await q.select(
        'c.*',
        'jn.job_name',
        's.sector_name',
        'cu.user_name as created_by_name',
        'cu.user_name as responsibility'
    ).first();

    if (!party) {
        const label = scopeMode === 'client' ? 'Client' : scopeMode === 'vendor' ? 'Vendor' : 'Party';
        throw new AppError(`${label} not found`, 404);
    }

    if (options.agentRead === true) return party;

    const interactions = await interactionService.getInteractionsForContact(id);
    const contact_persons = await partyContactService.listContactPersons(orgId, id);
    const primaryContact = contact_persons.find((cp) => cp.is_primary) || contact_persons[0] || null;

    const baseParty = {
        ...partyContactService.overlayPrimaryContact(party, primaryContact),
        web_site: party.website,
        self_remark: party.remarks,
        job_id: party.job_nature_id,
        contact_persons,
        interactions
    };

    if (scopeMode === 'client') {
        const latestByType = interactions.reduce((acc, interaction) => {
            const type = interaction.type.toLowerCase();
            if (!acc[type]) acc[type] = interaction.interaction_date;
            return acc;
        }, {});
        const latestOverall = interactions[0];

        return {
            ...baseParty,
            called_date: latestByType['call'] || null,
            visited_date: latestByType['site visit'] || null,
            call_on_date: latestOverall ? latestOverall.follow_up_date : null,
            interaction_remark: latestOverall ? latestOverall.remarks : null
        };
    }

    return baseParty;
}

/**
 * Create a new party record in crm_contacts.
 */
export async function createParty(orgId, data, options = {}) {
    const scopeMode = options.scopeMode || 'all';
    const label = scopeMode === 'client' ? 'Client' : scopeMode === 'vendor' ? 'Vendor' : 'Party';

    const run = async (connection) => {
        if (options.agentSupplierOnly === true && (!connection.isTransaction || data.category !== 'Supplier'
            || Object.keys(data).some(key => !['name', 'category', 'contact_person', 'mobile', 'email', 'address'].includes(key)))) {
            throw new AppError('Agent supplier creation requires an exact caller transaction operation', 400);
        }
        if (!data.name) {
            throw new AppError(`${label} name is required`, 400);
        }

        if (options.skipDuplicateCheck !== true) {
            const dupQuery = connection('crm_contacts')
                .where({ org_id: orgId })
                .whereRaw('LOWER(TRIM(name)) = ?', [String(data.name).trim().toLowerCase()]);
            applyPartyScopeFilter(dupQuery, scopeMode, null);
            const existing = await dupQuery.first();
            if (existing) {
                throw new AppError(`Data already exists: A ${label.toLowerCase()} with the name "${data.name.trim()}" already exists`, 409);
            }
        }

        const resolved = await resolveContactReferences(orgId, data, connection);
        const resolvedCategory = scopeMode === 'client'
            ? 'Client'
            : resolveCategory(data.category, 'Contractor');
        const insertData = buildScopedContact(
            orgId,
            { ...resolved, category: resolvedCategory, status: data.status === 'archived' ? 'archived' : 'active' },
            options
        );

        const [newId] = await connection('crm_contacts').insert(insertData);

        await partyContactService.syncFromPartyPayload(connection, orgId, newId, data, {
            userId: options.userId,
            partyName: insertData.name
        });

        await writePartyChangeLog(connection, {
            orgId,
            entityId: newId,
            action: 'create',
            beforeData: null,
            afterData: { name: insertData.name, category: insertData.category, scope: insertData.scope },
            reason: data.reason || null,
            userId: options.userId || null
        });

        await interactionService.createInteractionsBatch(
            orgId,
            newId,
            data.interactions || data.interaction,
            { transaction: connection, defaultInteractedBy: data.interacted_by, userId: options.userId }
        );

        return newId;
    };

    if (options.transaction) {
        return await run(options.transaction);
    }
    return await db.transaction(run);
}

/**
 * Update an existing party record.
 */
export async function updateParty(orgId, id, data, options = {}) {
    const scopeMode = options.scopeMode || 'all';
    const label = scopeMode === 'client' ? 'Client' : scopeMode === 'vendor' ? 'Vendor' : 'Party';

    const run = async (connection) => {
        const q = connection('crm_contacts').where({ id, org_id: orgId });
        applyPartyScopeFilter(q, scopeMode, null);
        const existing = await q.first();
        if (!existing) {
            throw new AppError(`${label} not found`, 404);
        }

        const updateData = {};
        if (data.name !== undefined) updateData.name = data.name;
        if (data.sector_id !== undefined) updateData.sector_id = data.sector_id;
        if (data.job_nature_id !== undefined) updateData.job_nature_id = data.job_nature_id;
        if (data.job_id !== undefined) updateData.job_nature_id = data.job_id;
        if (scopeMode === 'client') {
            updateData.category = 'Client';
        } else if (data.category !== undefined) {
            updateData.category = resolveCategory(data.category, existing.category || 'Contractor');
        }
        if (data.contact_person !== undefined) updateData.contact_person = data.contact_person;
        if (data.designation !== undefined) updateData.designation = data.designation;
        if (data.telephone_no !== undefined) updateData.telephone_no = data.telephone_no;
        else if (data.contact_no !== undefined) updateData.telephone_no = data.contact_no;
        if (data.mobile !== undefined) updateData.mobile = data.mobile;
        if (data.email !== undefined) updateData.email = data.email;
        if (data.address !== undefined) updateData.address = data.address;
        if (data.location !== undefined) updateData.location = data.location;
        if (data.website !== undefined) updateData.website = data.website;
        else if (data.web_site !== undefined) updateData.website = data.web_site;
        if (data.gst_no !== undefined) updateData.gst_no = data.gst_no;
        else if (data.qst_no !== undefined) updateData.gst_no = data.qst_no;
        if (data.constitution !== undefined) updateData.constitution = data.constitution;
        if (data.reference !== undefined) updateData.reference = data.reference;
        if (data.remarks !== undefined) updateData.remarks = data.remarks;
        else if (data.remark !== undefined) updateData.remarks = data.remark;
        else if (data.self_remark !== undefined) updateData.remarks = data.self_remark;

        if ((data.job_nature || data.job_nature_name || data.job_name) && !updateData.job_nature_id) {
            updateData.job_nature_id = await findOrCreateJobNature(orgId, data.job_nature || data.job_nature_name || data.job_name || data.job_id, connection);
        }
        if ((data.sector || data.sector_name) && !updateData.sector_id) {
            updateData.sector_id = await findOrCreateSector(orgId, data.sector || data.sector_name, connection);
        }

        if (data.status === 'active' || data.status === 'archived') {
            updateData.status = data.status;
        }
        if (options.userId) {
            updateData.updated_by = options.userId;
        }
        updateData.updated_at = connection.fn.now();

        await connection('crm_contacts').where({ id, org_id: orgId }).update(updateData);

        await partyContactService.syncFromPartyPayload(connection, orgId, Number(id), data, {
            userId: options.userId,
            partyName: updateData.name ?? existing.name
        });

        await writePartyChangeLog(connection, {
            orgId,
            entityId: Number(id),
            action: 'update',
            beforeData: { name: existing.name, category: existing.category, status: existing.status },
            afterData: { name: updateData.name ?? existing.name, category: updateData.category ?? existing.category, status: updateData.status ?? existing.status },
            reason: data.reason || null,
            userId: options.userId || null
        });

        await interactionService.createInteractionsBatch(
            orgId,
            id,
            data.interactions || data.interaction,
            { transaction: connection, defaultInteractedBy: data.interacted_by, userId: options.userId, skipExisting: true }
        );

        return true;
    };

    if (options.transaction) {
        return await run(options.transaction);
    }
    return await db.transaction(run);
}

/**
 * Archive or restore a party (soft lifecycle state) and write audit log.
 */
export async function setPartyStatus(orgId, id, status, options = {}) {
    if (status !== 'active' && status !== 'archived') {
        throw new AppError('Status must be active or archived', 400);
    }
    return db.transaction(async (trx) => {
        const beforeQuery = trx('crm_contacts').where({ id, org_id: orgId });
        applyPartyScopeFilter(beforeQuery, options.scopeMode || 'all', null);
        const before = await beforeQuery.first();
        if (!before) throw new AppError('Party not found', 404);

        await trx('crm_contacts')
            .where({ id, org_id: orgId })
            .update({
                status,
                updated_by: options.userId || null,
                updated_at: trx.fn.now()
            });

        const after = await getScopedContact(trx, id, orgId);
        await writePartyChangeLog(trx, {
            orgId,
            entityId: id,
            action: status === 'archived' ? 'archive' : 'restore',
            beforeData: { status: before.status },
            afterData: { status: after.status },
            reason: options.reason || null,
            userId: options.userId || null
        });
        return after;
    });
}

export async function listPartyChangeLog(orgId, id) {
    const contactId = positiveId(id, 'contact_id');
    await getScopedContact(db, contactId, orgId);
    if (!(await db.schema.hasTable('crm_change_log'))) return [];
    return db('crm_change_log as l')
        .leftJoin('iam_users as u', 'l.user_id', 'u.id')
        .where({ 'l.org_id': orgId, 'l.entity_id': contactId })
        .select('l.*', 'u.user_name')
        .orderBy('l.at', 'desc')
        .orderBy('l.id', 'desc');
}

/**
 * Hard-delete one or more parties if unreferenced; returns 409 if linked to projects.
 */
export async function deleteParties(orgId, ids, options = {}) {
    const scopeMode = options.scopeMode || 'all';
    const label = scopeMode === 'client' ? 'Client' : scopeMode === 'vendor' ? 'Vendor' : 'Party';
    const validIds = (Array.isArray(ids) ? ids : [ids]).filter(id => id && !String(id).startsWith('temp_'));
    if (validIds.length === 0) {
        throw new AppError(`No ${label} IDs provided`, 400);
    }

    const scopedRowsQuery = db('crm_contacts').whereIn('id', validIds).where({ org_id: orgId }).select('id', 'name', 'category', 'status');
    applyPartyScopeFilter(scopedRowsQuery, scopeMode, null);
    const toDelete = await scopedRowsQuery;

    const scopedIdsQuery = db('crm_contacts').whereIn('id', validIds).where({ org_id: orgId }).select('id');
    applyPartyScopeFilter(scopedIdsQuery, scopeMode, null);

    try {
        await db.transaction(async (trx) => {
            await interactionService.deleteInteractionsByContactIds(scopedIdsQuery, { transaction: trx });
            const delQuery = trx('crm_contacts').whereIn('id', validIds).where({ org_id: orgId });
            applyPartyScopeFilter(delQuery, scopeMode, null);
            const deletedCount = await delQuery.delete();
            if (options.requireMatch !== false && deletedCount === 0) {
                throw new AppError(`${label} not found`, 404);
            }
            for (const row of toDelete) {
                await writePartyChangeLog(trx, {
                    orgId,
                    entityId: row.id,
                    action: 'delete',
                    beforeData: { name: row.name, category: row.category, status: row.status },
                    afterData: null,
                    reason: options.reason || null,
                    userId: options.userId || null
                });
            }
        });
    } catch (error) {
        if (error?.code === 'ER_ROW_IS_REFERENCED_2' || error?.errno === 1451) {
            throw new AppError(`${label} is linked to existing projects and cannot be deleted; archive it instead`, 409);
        }
        throw error;
    }
    return true;
}

// ─── Scope-aware Master & Project Contact Operations ──────────────────────────

function normalizeContactCategory(category) {
    if (!category) return 'Contractor';
    const raw = String(category).trim();
    const matched = CONTACT_CATEGORIES.find(item => item.toLowerCase() === raw.toLowerCase());
    if (matched) return matched;
    if (raw.toLowerCase() === 'consultant') return 'Consultants';
    return resolveCategory(raw, 'Contractor');
}

function buildScopedContact(orgId, data, options = {}) {
    if (!data?.name || !String(data.name).trim()) {
        throw new AppError('Contact name is required', 400);
    }
    return {
        org_id: orgId,
        name: String(data.name).trim(),
        sector_id: data.sector_id || null,
        job_nature_id: data.job_nature_id || data.job_id || null,
        category: normalizeContactCategory(data.category),
        contact_person: data.contact_person || null,
        designation: data.designation || null,
        telephone_no: data.telephone_no || data.contact_no || null,
        mobile: data.mobile || null,
        email: data.email || null,
        address: data.address || null,
        location: data.location || null,
        website: data.website || data.web_site || null,
        gst_no: data.gst_no || data.qst_no || null,
        constitution: data.constitution || null,
        reference: data.reference || null,
        remarks: (data.remarks !== undefined ? data.remarks : (data.remark !== undefined ? data.remark : data.self_remark)) || null,
        status: data.status === 'archived' ? 'archived' : 'active',
        created_by: options.userId || null,
        updated_by: options.userId || null
    };
}

export async function createMasterContact(orgId, data, options = {}) {
    const resolved = await resolveContactReferences(orgId, data);
    const [contactId] = await db('crm_contacts').insert(buildScopedContact(orgId, resolved, options));
    return getScopedContact(db, contactId, orgId);
}

async function linkContactInTransaction(trx, orgId, projectId, contactId) {
    await getScopedProject(trx, projectId, orgId);
    await getScopedContact(trx, contactId, orgId);
    const currentLink = await trx('proj_parties')
        .where({ project_id: projectId, contact_id: contactId })
        .first();
    if (currentLink) throw duplicateLinkError(contactId, projectId);

    try {
        const [projectPartyId] = await trx('proj_parties').insert({ project_id: projectId, contact_id: contactId });
        return { project_party_id: projectPartyId, contact_id: contactId };
    } catch (error) {
        if (isDuplicateEntry(error)) throw duplicateLinkError(contactId, projectId);
        throw error;
    }
}

export async function linkContactToProject(orgId, projectId, contactId) {
    const projectIdValue = positiveId(projectId, 'project_id');
    const contactIdValue = positiveId(contactId, 'contact_id');
    return db.transaction(trx => linkContactInTransaction(trx, orgId, projectIdValue, contactIdValue));
}

export async function linkContactsToProject(orgId, projectId, contactIds) {
    if (!Array.isArray(contactIds) || contactIds.length === 0) {
        throw new AppError('contact_ids must be a non-empty array', 400);
    }
    const projectIdValue = positiveId(projectId, 'project_id');
    const uniqueIds = [...new Set(contactIds.map(id => positiveId(id, 'contact_id')))];
    return db.transaction(async (trx) => {
        await getScopedProject(trx, projectIdValue, orgId);
        const linked = [];
        for (const contactId of uniqueIds) {
            linked.push(await linkContactInTransaction(trx, orgId, projectIdValue, contactId));
        }
        return linked;
    });
}

async function eligibleContacts(orgId, projectId, query = {}, connection = db) {
    await getScopedProject(connection, projectId, orgId);
    let builder = connection('crm_contacts as c')
        .leftJoin('crm_job_nature as jn', 'c.job_nature_id', 'jn.id');

    if (orgId) {
        builder = builder.where(function () {
            this.where('c.org_id', orgId).orWhereNull('c.org_id');
        });
    }

    if (query.status === 'archived') {
        builder = builder.where('c.status', 'archived');
    } else if (query.status !== 'all') {
        builder = builder.where('c.status', 'active');
    }

    if (query.search) {
        const search = `%${String(query.search).trim()}%`;
        builder = builder.where(function () {
            this.where('c.name', 'like', search)
                .orWhere('c.category', 'like', search)
                .orWhere('c.contact_person', 'like', search)
                .orWhere('c.mobile', 'like', search)
                .orWhere('c.email', 'like', search)
                .orWhere('jn.job_name', 'like', search);
        });
    }

    return builder
        .select(
            ...CONTACT_FIELDS.map(field => `c.${field}`),
            'jn.job_name',
            connection.raw(`(
                SELECT pp.id FROM proj_parties pp
                WHERE pp.contact_id = c.id AND pp.project_id = ?
                LIMIT 1
            ) as project_party_id`, [projectId])
        )
        .orderBy('c.name', 'asc')
        .limit(Math.min(parseInt(query.limit, 10) || 5000, 5000));
}

export async function getAvailableContacts(orgId, projectId, query = {}) {
    const rows = await eligibleContacts(orgId, positiveId(projectId, 'project_id'), query);
    return { contacts: rows, count: rows.length };
}

export async function getAvailableContactCandidates(orgId, projectId, query = {}) {
    const rows = await eligibleContacts(orgId, positiveId(projectId, 'project_id'), query);
    const candidates = rows.filter(contact => !contact.project_party_id);
    return { parties: candidates, count: candidates.length };
}

/**
 * Ensure proj_parties schema is configured with joined_at, overrides, and correct indices.
 */
export async function initializeProjectPartiesSchema() {
    if (await db.schema.hasTable('proj_parties')) {
        const hasImportedAt = await db.schema.hasColumn('proj_parties', 'imported_at');
        const hasJoinedAt = await db.schema.hasColumn('proj_parties', 'joined_at');
        if (hasImportedAt && !hasJoinedAt) {
            await db.raw('ALTER TABLE proj_parties CHANGE COLUMN imported_at joined_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP');
        }

        const [indexes] = await db.raw("SHOW INDEXES FROM proj_parties WHERE Key_name = 'proj_parties_project'");
        if (indexes && indexes.length > 0) {
            await db.raw('ALTER TABLE proj_parties DROP INDEX proj_parties_project');
        }

        const [projIdx] = await db.raw("SHOW INDEXES FROM proj_parties WHERE Key_name = 'idx_proj_parties_project_id'");
        if (!projIdx || projIdx.length === 0) {
            await db.raw('ALTER TABLE proj_parties ADD INDEX idx_proj_parties_project_id (project_id)');
        }

        const hasOverrides = await db.schema.hasColumn('proj_parties', 'overrides');
        if (!hasOverrides) {
            await db.raw('ALTER TABLE proj_parties ADD COLUMN overrides JSON NULL');
        }

        const hasSupplierOverride = await db.schema.hasColumn('proj_parties', 'supplier_override');
        if (hasSupplierOverride) {
            await db.raw('ALTER TABLE proj_parties DROP COLUMN supplier_override');
        }
    }
}

export async function getProjectParties(projectId, fields, orgId, options = {}) {
    if (!projectId) throw new AppError('projectId is required', 400);

    if (orgId) {
        const project = await db('proj_projects').where({ id: projectId, org_id: orgId }).first();
        if (!project) throw new AppError('Project not found', 404);
    }

    const BASE_FIELDS = [
        'pp.id as id',
        'pp.id as pv_id',
        'pp.contact_id as party_id',
        'pp.contact_id as contact_id',
        'pp.joined_at as joined_at',
        'pp.overrides as overrides',
        'c.category as category',
    ];

    let selectedFields = [...BASE_FIELDS];

    if (fields) {
        const requestedFields = fields.split(',').map(f => f.trim());
        const dynamicFields = requestedFields
            .filter(f => PROJECT_PARTY_FIELD_MAP[f] && f !== 'category')
            .map(f => `${PROJECT_PARTY_FIELD_MAP[f]} as ${f}`);
        selectedFields.push(...dynamicFields);
    } else {
        selectedFields.push(
            'c.name as name',
            'jn.job_name as job_nature',
            'c.mobile',
            'c.email',
            'c.contact_person',
            'c.address as address',
            'c.website as website',
            'c.telephone_no as telephone_no'
        );
    }

    const parties = await db('proj_parties as pp')
        .join('crm_contacts as c', 'pp.contact_id', 'c.id')
        .leftJoin('crm_job_nature as jn', 'c.job_nature_id', 'jn.id')
        .where('pp.project_id', projectId)
        .modify(query => {
            if (options.agentRead === true) {
                query.where('c.org_id', orgId).limit(Math.min(options.limit || 20, 50)).offset(options.offset || 0);
                if (options.category) {
                    query.whereRaw("COALESCE(JSON_UNQUOTE(JSON_EXTRACT(pp.overrides, '$.category')), c.category) = ?", [options.category]);
                }
            }
        })
        .select(selectedFields)
        .orderBy('c.name', 'asc');

    const dirMap = {};
    const contactIds = parties.map(p => p.contact_id).filter(Boolean);
    if (contactIds.length > 0) {
        const personEntries = await db('crm_contact_persons as cp')
            .join('crm_contacts as c', 'cp.contact_id', 'c.id')
            .where('cp.status', 'active')
            .whereIn('cp.contact_id', contactIds)
            .select([
                'cp.id',
                'cp.id as pd_id',
                'cp.contact_id',
                'cp.name as contact_person',
                'cp.designation',
                'cp.department as responsibilities',
                db.raw('COALESCE(cp.mobile, cp.telephone_no) as mobile_no'),
                'cp.email',
                'c.address as address_line',
                'cp.is_primary',
                'cp.created_at',
                'cp.updated_at'
            ])
            .orderBy('cp.is_primary', 'desc')
            .orderBy('cp.id', 'asc');

        for (const d of personEntries) {
            if (!dirMap[d.contact_id]) dirMap[d.contact_id] = [];
            dirMap[d.contact_id].push(d);
        }
    }

    for (let i = 0; i < parties.length; i++) {
        parties[i] = applyPartyOverrides(parties[i]);
        const list = (dirMap[parties[i].contact_id] || []).map(d => ({ ...d, party_id: parties[i].id }));
        parties[i].persons = list;
        parties[i].person_count = list.length;
    }

    return { parties, count: parties.length };
}

export async function removePartiesFromProject(projectId, ppIds) {
    const existing = await db('proj_parties')
        .where('project_id', projectId)
        .where(function () {
            this.whereIn('id', ppIds).orWhereIn('contact_id', ppIds);
        });

    if (existing.length === 0) {
        throw new AppError('No matching project parties found', 404);
    }

    const existingIds = existing.map(e => e.id);
    const notFound = ppIds.filter(id => !existingIds.includes(id) && !existing.some(e => e.contact_id === id));

    return await db.transaction(async (trx) => {
        const deletedCount = await trx('proj_parties')
            .where('project_id', projectId)
            .whereIn('id', existingIds)
            .del();

        return { deletedCount, deletedPvIds: existingIds, notFoundPvIds: notFound };
    });
}

export async function syncProjectParties(projectId, { parties = [], items = null, deleted_ids = [] }, orgId) {
    if (!projectId) throw new AppError('projectId is required', 400);
    if (Array.isArray(items)) {
        return syncProjectPartyPersons(projectId, { items, deleted_ids }, orgId);
    }

    return await db.transaction(async (trx) => {
        const deleteIdSet = new Set((deleted_ids || []).map(String));

        if (Array.isArray(deleted_ids) && deleted_ids.length > 0) {
            const numericIds = deleted_ids.map(Number).filter(n => !isNaN(n));
            if (numericIds.length > 0) {
                const partiesToDelete = await trx('proj_parties')
                    .where('project_id', projectId)
                    .where(function () {
                        this.whereIn('id', numericIds)
                            .orWhereIn('contact_id', numericIds);
                    })
                    .select('id');
                const partyPks = partiesToDelete.map(p => p.id);
                if (partyPks.length > 0) {
                    await trx('proj_parties')
                        .where('project_id', projectId)
                        .whereIn('id', partyPks)
                        .del();
                }
            }
        }

        const partiesToProcess = parties.filter((p) => {
            const id1 = p.id != null ? String(p.id) : null;
            const id2 = p.pv_id != null ? String(p.pv_id) : null;
            const id3 = p.party_id != null ? String(p.party_id) : null;
            const id4 = p.contact_id != null ? String(p.contact_id) : null;
            return (!id1 || !deleteIdSet.has(id1)) &&
                (!id2 || !deleteIdSet.has(id2)) &&
                (!id3 || !deleteIdSet.has(id3)) &&
                (!id4 || !deleteIdSet.has(id4));
        });

        for (const p of partiesToProcess) {
            if (!p.name || !String(p.name).trim()) continue;

            const name = String(p.name).trim();
            const category = p.category || 'Contractor';
            const jobNatureName = p.job_nature || p.job_name ? String(p.job_nature || p.job_name).trim() : null;

            let contactId = p.contact_id || p.party_id || (p.id && !String(p.id).startsWith('temp_') ? p.id : null);
            let linkedRow = null;

            if (contactId) {
                const byPpId = await trx('proj_parties').where({ id: contactId, project_id: projectId }).first();
                if (byPpId) {
                    linkedRow = byPpId;
                    contactId = byPpId.contact_id;
                }
            }

            if (!contactId) {
                const existingContact = await trx('crm_contacts')
                    .whereRaw('LOWER(name) = ?', [name.toLowerCase()])
                    .where(function () {
                        if (orgId) this.where('org_id', orgId).orWhereNull('org_id');
                    })
                    .first();
                if (!existingContact) {
                    throw new AppError(`Party "${name}" must exist in Master CRM before adding to project`, 400);
                }
                contactId = existingContact.id;
            }

            if (!linkedRow) {
                linkedRow = await trx('proj_parties').where({ project_id: projectId, contact_id: contactId }).first();
                if (!linkedRow) {
                    const [newPpId] = await trx('proj_parties').insert({ project_id: projectId, contact_id: contactId });
                    linkedRow = { id: newPpId, overrides: null };
                }
            }

            await syncPartyMetadata(trx, projectId, linkedRow.id, contactId, {
                category,
                jobNature: jobNatureName,
                orgId
            });
        }

        return { success: true, message: 'Project parties synced successfully' };
    });
}

async function resolveProjectPartyLink(trx, projectId, { party_id, pv_id, contact_id, company_name, orgId }) {
    const requestedId = party_id || pv_id || contact_id || null;
    if (requestedId) {
        const pp = await trx('proj_parties')
            .where({ project_id: projectId, id: requestedId })
            .orWhere({ project_id: projectId, contact_id: requestedId })
            .first();
        if (pp) return { partyId: pp.id, contactId: pp.contact_id };
    }

    const trimmedName = String(company_name || '').trim();
    if (!trimmedName) return { partyId: null, contactId: null };

    const existingParty = await trx('proj_parties as pp')
        .join('crm_contacts as c', 'pp.contact_id', 'c.id')
        .where('pp.project_id', projectId)
        .whereRaw('LOWER(c.name) = ?', [trimmedName.toLowerCase()])
        .select('pp.id', 'pp.contact_id')
        .first();

    if (existingParty) {
        return { partyId: existingParty.id, contactId: existingParty.contact_id };
    }

    const crmContact = await trx('crm_contacts')
        .whereRaw('LOWER(name) = ?', [trimmedName.toLowerCase()])
        .where(function () {
            if (orgId) this.where('org_id', orgId).orWhereNull('org_id');
        })
        .first();

    if (!crmContact) {
        throw new AppError(`Party "${trimmedName}" must exist in Master CRM before adding to project`, 400);
    }

    const [newPartyId] = await trx('proj_parties').insert({
        project_id: projectId,
        contact_id: crmContact.id
    });
    return { partyId: newPartyId, contactId: crmContact.id };
}

async function getProjectContactPerson(trx, projectId, personId) {
    const existing = await trx('crm_contact_persons as cp')
        .join('proj_parties as pp', 'cp.contact_id', 'pp.contact_id')
        .join('crm_contacts as c', 'cp.contact_id', 'c.id')
        .where({ 'cp.id': personId, 'pp.project_id': projectId })
        .select('cp.id', 'cp.contact_id', 'c.org_id')
        .first();
    if (!existing) throw new AppError('Contact person not found in project', 404);
    return existing;
}

export async function addProjectPartyPerson(projectId, data = {}) {
    return db.transaction(async (trx) => {
        const { contactId } = await resolveProjectPartyLink(trx, projectId, data);
        if (!contactId) {
            throw new AppError('Valid project party is required to add a contact person', 400);
        }
        const party = await trx('crm_contacts').where({ id: contactId }).first();
        const created = await partyContactService.addContactPerson(
            party.org_id,
            contactId,
            {
                name: data.contact_person || data.name,
                designation: data.designation || null,
                department: data.responsibilities || data.department || null,
                mobile: data.mobile_no || data.mobile || null,
                telephone_no: data.telephone_no || null,
                email: data.email || null
            },
            { transaction: trx }
        );
        return { id: created.id, pd_id: created.id };
    });
}

export async function updateProjectPartyPerson(projectId, personId, data = {}) {
    return db.transaction(async (trx) => {
        const existing = await getProjectContactPerson(trx, projectId, personId);

        const payload = {};
        if (data.contact_person !== undefined) payload.name = data.contact_person;
        if (data.designation !== undefined) payload.designation = data.designation;
        if (data.responsibilities !== undefined) payload.department = data.responsibilities;
        if (data.mobile_no !== undefined) payload.mobile = data.mobile_no;
        if (data.email !== undefined) payload.email = data.email;

        if (Object.keys(payload).length > 0) {
            await partyContactService.updateContactPerson(existing.org_id, existing.contact_id, existing.id, payload, { transaction: trx });
        }
        if (data.address_line !== undefined) {
            await trx('crm_contacts').where({ id: existing.contact_id }).update({ address: data.address_line || null, updated_at: trx.fn.now() });
        }
        return { affected: 1 };
    });
}

export async function deleteProjectPartyPerson(projectId, personId) {
    return db.transaction(async (trx) => {
        const existing = await getProjectContactPerson(trx, projectId, personId);
        await partyContactService.deleteContactPerson(existing.org_id, existing.contact_id, existing.id, { transaction: trx });
        return { affectedRows: 1 };
    });
}

async function deleteProjectContactPersons(trx, projectId, deletedIds) {
    if (!Array.isArray(deletedIds) || deletedIds.length === 0) return;
    const numericIds = deletedIds.map(Number).filter(n => !isNaN(n));
    if (numericIds.length === 0) return;

    const toDelete = await trx('crm_contact_persons as cp')
        .join('proj_parties as pp', 'cp.contact_id', 'pp.contact_id')
        .join('crm_contacts as c', 'cp.contact_id', 'c.id')
        .where('pp.project_id', projectId)
        .whereIn('cp.id', numericIds)
        .select('cp.id', 'cp.contact_id', 'c.org_id');

    for (const row of toDelete) {
        await partyContactService.deleteContactPerson(row.org_id, row.contact_id, row.id, { transaction: trx });
    }
}

async function syncPartyMetadata(trx, projectId, partyId, contactId, { category, jobNature, orgId }) {
    const partyRec = await trx('crm_contacts as c')
        .leftJoin('crm_job_nature as jn', 'c.job_nature_id', 'jn.id')
        .where({ 'c.id': contactId })
        .select('c.org_id', 'c.category', 'jn.job_name as master_job_nature')
        .first();
    const effectiveOrgId = partyRec?.org_id || orgId;

    if (partyRec && (category || jobNature)) {
        const ppRow = await trx('proj_parties').where({ id: partyId, project_id: projectId }).first();
        if (ppRow) {
            await saveProjectOverrides(
                trx,
                ppRow,
                {
                    ...(category ? { category } : {}),
                    ...(jobNature ? { job_nature: jobNature } : {})
                },
                { category: partyRec.category, job_nature: partyRec.master_job_nature }
            );
        }
    }

    return effectiveOrgId;
}

export async function syncProjectPartyPersons(projectId, { items = [], deleted_ids = [] }, orgId) {
    if (!projectId) throw new AppError('projectId is required', 400);

    return await db.transaction(async (trx) => {
        await deleteProjectContactPersons(trx, projectId, deleted_ids);

        let lastPartyId = null;
        let lastContactId = null;
        let lastCompanyName = null;
        let lastCategory = null;

        for (const item of items) {
            let companyName = (item.company_name || item.name || '').trim();
            const contactPerson = (item.contact_person || item.person || '').trim();
            const designation = item.designation || null;
            const responsibilities = item.responsibilities || null;
            const mobileNo = item.mobile_no || item.telephone_no || item.mobile || null;
            const email = item.email || null;
            let category = item.category || null;
            const jobNature = (item.job_nature || item.job_name || '').trim();

            if (!companyName && !contactPerson) continue;

            let partyId = item.party_id || item.pv_id || null;
            let contactId = item.contact_id || null;

            if (!companyName && !partyId && contactPerson && lastPartyId) {
                partyId = lastPartyId;
                contactId = lastContactId;
                companyName = lastCompanyName;
                if (!category) category = lastCategory;
            } else {
                const resolved = await resolveProjectPartyLink(trx, projectId, {
                    party_id: partyId,
                    contact_id: contactId,
                    company_name: companyName,
                    orgId
                });
                partyId = resolved.partyId;
                contactId = resolved.contactId;
            }

            if (!contactId) continue;

            lastPartyId = partyId;
            lastContactId = contactId;
            if (companyName) lastCompanyName = companyName;
            if (category) lastCategory = category;

            const effectiveOrgId = await syncPartyMetadata(trx, projectId, partyId, contactId, {
                category,
                jobNature,
                orgId
            });

            if (contactPerson || designation || responsibilities || (item.id && !String(item.id).startsWith('temp_'))) {
                await partyContactService.upsertContactPerson(
                    effectiveOrgId,
                    contactId,
                    item.id,
                    {
                        name: (contactPerson || companyName || 'Primary Contact').trim(),
                        designation,
                        department: responsibilities,
                        mobile: mobileNo,
                        email
                    },
                    { transaction: trx }
                );
            }
        }

        return { success: true, message: 'Project party persons synced successfully' };
    });
}

export async function bulkAddProjectPartyPersons(projectId, payload = {}, orgId) {
    if (!projectId) throw new AppError('projectId is required', 400);
    const {
        party_id = null,
        company_name = '',
        personnel = []
    } = payload;

    if (!Array.isArray(personnel) || personnel.length === 0) {
        throw new AppError('personnel array is required and must not be empty', 400);
    }

    return await db.transaction(async (trx) => {
        const { partyId, contactId } = await resolveProjectPartyLink(trx, projectId, {
            party_id,
            company_name,
            orgId
        });
        if (!contactId) {
            throw new AppError('Could not resolve project party for personnel', 400);
        }
        const partyRec = await trx('crm_contacts').where({ id: contactId }).first();
        const effectiveOrgId = partyRec?.org_id || orgId;

        const insertedIds = [];
        for (const person of personnel) {
            const contactPerson = person.contact_person || person.name || person.person || null;
            if (!contactPerson && !person.designation) continue;

            const created = await partyContactService.addContactPerson(
                effectiveOrgId,
                contactId,
                {
                    name: contactPerson || company_name || 'Contact Person',
                    designation: person.designation || person.role || null,
                    department: person.responsibilities || null,
                    mobile: person.mobile_no || person.telephone_no || person.phone || null,
                    email: person.email || null
                },
                { transaction: trx }
            );
            insertedIds.push(created.id);
        }

        return {
            success: true,
            message: `Successfully added ${insertedIds.length} personnel to ${company_name || 'party'}`,
            party_id: partyId,
            inserted_count: insertedIds.length,
            ids: insertedIds
        };
    });
}

export async function getProjectOrgChart(projectId) {
    if (!projectId) throw new AppError('projectId is required', 400);

    const project = await db('proj_projects')
        .select(['id', 'name as project_name', 'location as project_location', 'metadata'])
        .where('id', projectId)
        .first();

    if (!project) throw new AppError('Project not found', 404);

    let clientName = null;
    if (project.metadata) {
        try {
            const meta = typeof project.metadata === 'string' ? JSON.parse(project.metadata) : project.metadata;
            clientName = meta.employer || meta.client_name || meta.client || null;
        } catch (e) {
            console.error('[partyService] Metadata parse error:', e.message);
        }
    }

    const { parties: rawParties } = await getProjectParties(projectId);

    const parties = rawParties.map(p => ({
        ...p,
        company_name: p.name
    }));

    const directory = parties.flatMap(p =>
        (p.persons || []).map(person => ({
            ...person,
            project_id: projectId,
            party_id: p.id,
            pv_id: p.pv_id,
            contact_id: p.contact_id,
            company_name: p.name,
            category: p.category,
            job_nature: p.job_nature
        }))
    );

    if (!clientName && parties.length > 0) {
        const clientParty = parties.find(p => (p.category || '').toLowerCase() === 'client');
        if (clientParty) clientName = clientParty.company_name;
    }

    return {
        client_name: clientName,
        project_name: project.project_name,
        project_location: project.project_location,
        parties,
        directory
    };
}

/**
 * Compatibility facade objects for callers (such as agentRuntime) expecting
 * clientService / vendorService method signatures.
 */
export function createClientServiceFacade(interactionSvc) {
    return {
        initializeCrmSchema,
        getClients: async (orgId, query = {}) => {
            const { parties, total, page, limit } = await listParties(orgId, query, { scopeMode: 'client' });
            return { clients: parties, total, page, limit };
        },
        getClientById: (orgId, id, options = {}) => getPartyById(orgId, id, { ...options, scopeMode: 'client' }),
        createClient: (orgId, data, options = {}) => createParty(orgId, data, { ...options, scopeMode: 'client' }),
        updateClient: (orgId, id, data, options = {}) => updateParty(orgId, id, data, { ...options, scopeMode: 'client' }),
        deleteClient: (orgId, id) => deleteParties(orgId, [id], { scopeMode: 'client', requireMatch: true }),
        deleteClients: (orgId, ids) => deleteParties(orgId, ids, { scopeMode: 'client', requireMatch: false }),
        createInteraction: interactionSvc?.createInteraction,
        deleteInteraction: interactionSvc?.deleteInteraction,
        createMasterContact,
        linkContactToProject,
        linkContactsToProject,
        getAvailableContacts,
        getAvailableContactCandidates
    };
}

export function createVendorServiceFacade(interactionSvc) {
    return {
        getVendors: async (orgId, query = {}) => {
            const { parties, total, page, limit } = await listParties(orgId, query, { scopeMode: 'vendor' });
            return { vendors: parties, total, page, limit };
        },
        getVendorById: (orgId, id, options = {}) => getPartyById(orgId, id, { ...options, scopeMode: 'vendor' }),
        createVendor: (orgId, data, options = {}) => createParty(orgId, data, { ...options, scopeMode: 'vendor' }),
        updateVendor: (orgId, id, data, options = {}) => updateParty(orgId, id, data, { ...options, scopeMode: 'vendor' }),
        deleteVendors: (orgId, ids) => deleteParties(orgId, ids, { scopeMode: 'vendor', requireMatch: true }),
        createInteraction: interactionSvc
            ? (orgId, id, data) => interactionSvc.createInteraction(orgId, {
                ...data,
                contact_id: id,
                type: data.type ? data.type.toLowerCase() : data.type
            })
            : undefined
    };
}

export default {
    initializeCrmSchema,
    resolveCategory,
    applyPartyScopeFilter,
    listParties,
    getPartyById,
    createParty,
    updateParty,
    setPartyStatus,
    listPartyChangeLog,
    deleteParties,
    createMasterContact,
    linkContactToProject,
    linkContactsToProject,
    getAvailableContacts,
    getAvailableContactCandidates,
    initializeProjectPartiesSchema,
    getProjectParties,
    removePartiesFromProject,
    syncProjectParties,
    addProjectPartyPerson,
    updateProjectPartyPerson,
    deleteProjectPartyPerson,
    syncProjectPartyPersons,
    bulkAddProjectPartyPersons,
    getProjectOrgChart,
    createClientServiceFacade,
    createVendorServiceFacade
};
