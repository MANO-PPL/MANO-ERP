import { db } from '../../config/database.js';
import AppError from '../../utils/AppError.js';
import { findOrCreateSector } from '../shared/sectorService.js';
import { findOrCreateJobNature } from '../shared/jobNatureService.js';
import interactionService from '../interactions/interactionService.js';
import partyContactService from './partyContactService.js';

const PROJECT_PARTY_FIELD_MAP = {
    name: 'c.name',
    category: 'c.category',
    location: 'c.location',
    email: 'pcp.email',
    contact_person: 'pcp.name',
    mobile: 'pcp.mobile',
    website: 'c.company_info',
    job_nature: 'jn.job_name',
    address: 'c.company_info',
    telephone_no: 'pcp.telephone_no',
};

const VALID_CATEGORIES = ['Contractor', 'Supplier', 'Consultant', 'Manufacturer', 'Service Provider', 'Client', 'PMC'];
const CONTACT_FIELDS = [
    'id', 'org_id', 'name', 'sector_id', 'job_nature_id', 'category',
    'location', 'gst_no', 'company_info', 'status',
    'created_by', 'updated_by', 'created_at', 'updated_at'
];
const COMPANY_INFO_KEYS = ['address', 'website', 'constitution', 'reference', 'remarks'];

/**
 * Parse crm_contacts.company_info whether MySQL returns an object, JSON string, or null.
 */
export function parseCompanyInfo(raw) {
    if (!raw) return {};
    if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch {
            return {};
        }
    }
    return {};
}

/**
 * Build a normalized company_info JSON object from a party payload, optionally merging over existing data.
 */
export function buildCompanyInfo(data = {}, base = {}) {
    const incomingInfo = parseCompanyInfo(data.company_info);
    const merged = {
        address: base.address ?? null,
        website: base.website ?? null,
        constitution: base.constitution ?? null,
        reference: base.reference ?? null,
        remarks: base.remarks ?? null,
    };

    for (const key of COMPANY_INFO_KEYS) {
        if (incomingInfo[key] !== undefined) {
            merged[key] = incomingInfo[key] || null;
        }
    }

    if (data.address !== undefined) merged.address = data.address || null;
    if (data.website !== undefined) merged.website = data.website || null;
    else if (data.web_site !== undefined) merged.website = data.web_site || null;
    if (data.constitution !== undefined) merged.constitution = data.constitution || null;
    if (data.reference !== undefined) merged.reference = data.reference || null;
    if (data.remarks !== undefined) merged.remarks = data.remarks || null;
    else if (data.remark !== undefined) merged.remarks = data.remark || null;
    else if (data.self_remark !== undefined) merged.remarks = data.self_remark || null;

    return merged;
}

/**
 * Expose company_info fields at top level of a crm_contacts row for API compatibility.
 */
export function hydrateCompanyInfo(row) {
    if (!row) return row;
    const info = parseCompanyInfo(row.company_info);
    const normalized = {
        address: info.address ?? row.address ?? null,
        website: info.website ?? row.website ?? null,
        constitution: info.constitution ?? row.constitution ?? null,
        reference: info.reference ?? row.reference ?? null,
        remarks: info.remarks ?? row.remarks ?? null,
    };
    return {
        ...row,
        ...normalized,
        company_info: normalized,
    };
}

/**
 * Normalize GST number: trim whitespace and convert empty string to null for UNIQUE (org_id, gst_no).
 */
export function normalizeGstNo(gst) {
    if (gst === undefined || gst === null) return null;
    const trimmed = String(gst).trim();
    return trimmed ? trimmed : null;
}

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

            if (!(await db.schema.hasColumn(t, 'company_info'))) {
                await db.schema.alterTable(t, (table) => {
                    table.json('company_info').nullable();
                });
                const legacyCols = [];
                for (const col of COMPANY_INFO_KEYS) {
                    if (await db.schema.hasColumn(t, col)) legacyCols.push(col);
                }
                if (legacyCols.length > 0) {
                    const pairs = legacyCols.flatMap(col => [`'${col}'`, `\`${col}\``]).join(', ');
                    await db.raw(`UPDATE crm_contacts SET company_info = JSON_OBJECT(${pairs}) WHERE company_info IS NULL`);
                }
                console.log('Added and backfilled crm_contacts.company_info JSON column');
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
            table.integer('cp_id').unsigned().notNullable()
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
            table.index(['cp_id', 'status'], 'idx_cp_contact');
            table.index(['mobile'], 'idx_cp_mobile');
            table.index(['email'], 'idx_cp_email');
        });
        console.log('Created crm_contact_persons table');

        await db.raw(`
            INSERT INTO crm_contact_persons (
                cp_id, name, designation, telephone_no, mobile, email, is_primary, status, created_by, updated_by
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
                SELECT 1 FROM crm_contact_persons cp WHERE cp.cp_id = c.id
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
        await db.raw('ALTER TABLE crm_contact_persons ADD INDEX idx_cp_contact (cp_id, status)');
        await db.raw('ALTER TABLE crm_contact_persons ADD INDEX idx_cp_mobile (mobile)');
        await db.raw('ALTER TABLE crm_contact_persons ADD INDEX idx_cp_email (email)');
        console.log('Dropped org_id from crm_contact_persons');
    }

    if (await db.schema.hasTable('rel_parties_responsibilities')) {
        const hasOldCol = await db.schema.hasColumn('rel_parties_responsibilities', 'proj_party_id');
        const hasNewCol = await db.schema.hasColumn('rel_parties_responsibilities', 'proj_cp_id');
        if (hasOldCol && !hasNewCol) {
            await db.raw('ALTER TABLE rel_parties_responsibilities DROP FOREIGN KEY Proj_contact_fk');
            await db.raw('ALTER TABLE rel_parties_responsibilities CHANGE COLUMN proj_party_id proj_cp_id INT UNSIGNED NOT NULL');
            await db.raw('ALTER TABLE rel_parties_responsibilities ADD CONSTRAINT Proj_contact_fk FOREIGN KEY (proj_cp_id) REFERENCES crm_contact_persons (id)');
            console.log('Renamed rel_parties_responsibilities.proj_party_id -> proj_cp_id');
        }
    }

    if (await db.schema.hasTable('crm_interactions')) {
        const hasInterOld = await db.schema.hasColumn('crm_interactions', 'contact_id');
        const hasLegacyCp = await db.schema.hasColumn('crm_interactions', 'contact_person_id');
        const hasInterNew = await db.schema.hasColumn('crm_interactions', 'cp_id');
        if (hasInterOld && !hasInterNew) {
            await db.transaction(async (trx) => {
                await trx.raw(`
                    INSERT INTO crm_contact_persons (
                        contact_id, name, designation, telephone_no, mobile, email, is_primary, status, created_by, updated_by
                    )
                    SELECT DISTINCT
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
                    INNER JOIN crm_interactions i ON i.contact_id = c.id
                    WHERE NOT EXISTS (SELECT 1 FROM crm_contact_persons cp WHERE cp.contact_id = c.id)
                `);
                await trx.raw('ALTER TABLE crm_interactions ADD COLUMN cp_id INT UNSIGNED NULL AFTER id');
                await trx.raw(`
                    UPDATE crm_interactions i
                    SET i.cp_id = (
                        SELECT cp.id
                        FROM crm_contact_persons cp
                        WHERE cp.contact_id = i.contact_id
                        ORDER BY (cp.status = 'active') DESC, cp.is_primary DESC, cp.id ASC
                        LIMIT 1
                    )
                `);
                await trx.raw('ALTER TABLE crm_interactions MODIFY COLUMN cp_id INT UNSIGNED NOT NULL');
                await trx.raw('ALTER TABLE crm_interactions DROP FOREIGN KEY fk_contact_id');
                await trx.raw('ALTER TABLE crm_interactions DROP INDEX contact_id');
                await trx.raw('ALTER TABLE crm_interactions DROP COLUMN contact_id');
                await trx.raw('ALTER TABLE crm_interactions ADD INDEX idx_inter_cp (cp_id)');
                await trx.raw('ALTER TABLE crm_interactions ADD CONSTRAINT fk_inter_cp FOREIGN KEY (cp_id) REFERENCES crm_contact_persons (id) ON DELETE CASCADE');
            });
            console.log('Replaced crm_interactions.contact_id -> cp_id');
        } else if (hasLegacyCp && !hasInterNew) {
            await db.raw('ALTER TABLE crm_interactions DROP FOREIGN KEY fk_inter_contact_person');
            await db.raw('ALTER TABLE crm_interactions DROP INDEX idx_inter_contact_person');
            await db.raw('ALTER TABLE crm_interactions CHANGE COLUMN contact_person_id cp_id INT UNSIGNED NOT NULL');
            await db.raw('ALTER TABLE crm_interactions ADD INDEX idx_inter_cp (cp_id)');
            await db.raw('ALTER TABLE crm_interactions ADD CONSTRAINT fk_inter_cp FOREIGN KEY (cp_id) REFERENCES crm_contact_persons (id) ON DELETE CASCADE');
            console.log('Renamed crm_interactions.contact_person_id -> cp_id');
        }
    }
}

const serializeAuditPayload = (payload) => {
    if (payload === null || payload === undefined) return null;
    const seen = new WeakSet();
    return JSON.stringify(payload, (_key, value) => {
        if (typeof value === 'object' && value !== null) {
            if (value.constructor?.name === 'Raw' || value.isRawInstance) return undefined;
            if (seen.has(value)) return undefined;
            seen.add(value);
        }
        return value;
    });
};

/**
 * Append an audit entry to crm_change_log for a party create/update/archive/delete action.
 */
export async function writePartyChangeLog(connection, { orgId, entityId, action, beforeData = null, afterData = null, reason = null, userId = null }) {
    if (!(await connection.schema.hasTable('crm_change_log'))) return;
    await connection('crm_change_log').insert({
        org_id: orgId,
        entity_id: entityId,
        action,
        before_data: serializeAuditPayload(beforeData),
        after_data: serializeAuditPayload(afterData),
        reason: reason ? String(reason).trim().slice(0, 255) : null,
        user_id: userId || null
    });
}

/**
 * Normalize and validate a party category against VALID_CATEGORIES.
 */
export function resolveCategory(cat, fallback = 'Contractor') {
    if (!cat) return fallback;
    const clean = String(cat).trim();
    if (!clean) return fallback;
    const matched = VALID_CATEGORIES.find(c => c.toLowerCase() === clean.toLowerCase());
    if (matched) return matched;
    if (clean.toLowerCase() === 'consultants') return 'Consultant';
    throw new AppError(`Invalid category "${cat}". Allowed categories are: ${VALID_CATEGORIES.join(', ')}`, 400);
}

/**
 * Scope a crm_contacts query to clients ('client'), vendors/contractors ('vendor'), or all ('all').
 */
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

    const buildFilteredQuery = (includeCreator = false, withProjectInfo = includeProjectInfo) => {
        const qb = db('crm_contacts as c')
            .leftJoin('crm_job_nature as jn', 'c.job_nature_id', 'jn.id')
            .leftJoin('crm_sectors as s', 'c.sector_id', 's.id')
            .andWhere('c.org_id', orgId);

        if (includeCreator) {
            qb.leftJoin('iam_users as cu', 'c.created_by', 'cu.id');
        }

        if (withProjectInfo) {
            qb.leftJoin('proj_parties as pp', 'c.id', 'pp.contact_id')
                .leftJoin('proj_projects as p', 'pp.project_id', 'p.id');
            if (query.project_id) {
                qb.andWhere('pp.project_id', Number(query.project_id));
            }
        }

        applyPartyScopeFilter(qb, scopeMode, 'c');

        if (query.status === 'archived') {
            qb.where('c.status', 'archived');
        } else if (query.status !== 'all') {
            qb.where('c.status', 'active');
        }

        if (query.search) {
            const term = `%${String(query.search).trim()}%`;
            qb.where(function () {
                this.where('c.name', 'like', term)
                    .orWhere('c.location', 'like', term)
                    .orWhere('jn.job_name', 'like', term)
                    .orWhereExists(function () {
                        this.select(db.raw('1'))
                            .from('crm_contact_persons as cp')
                            .whereRaw('cp.cp_id = c.id')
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
        if (query.person || query.contact_person) {
            const personTerm = `%${query.person || query.contact_person}%`;
            qb = qb.whereExists(function () {
                this.select(db.raw('1'))
                    .from('crm_contact_persons as cp')
                    .whereRaw('cp.cp_id = c.id')
                    .andWhere('cp.status', 'active')
                    .andWhere('cp.name', 'like', personTerm);
            });
        }
        if (query.location) qb = qb.where('c.location', 'like', `%${query.location}%`);
        if (query.jobNature || query.job_nature) qb = qb.where('jn.job_name', 'like', `%${query.jobNature || query.job_nature}%`);

        if (query.category) {
            qb.where('c.category', resolveCategory(query.category));
        }
        if (query.categories && query.categories.length > 0) {
            let cats = Array.isArray(query.categories) ? query.categories : String(query.categories).split(',').filter(Boolean);
            if (cats.length > 0) {
                cats = cats.map(c => c.toLowerCase());
                if (cats.includes('consultant') && !cats.includes('consultants')) cats.push('consultants');
                if (cats.includes('consultants') && !cats.includes('consultant')) cats.push('consultant');
                qb.whereIn(db.raw('LOWER(c.category)'), cats);
            }
        }
        if (query.jobs && query.jobs.length > 0) {
            const jobs = Array.isArray(query.jobs) ? query.jobs : String(query.jobs).split(',').filter(Boolean);
            if (jobs.length > 0) {
                const hasNames = jobs.some(j => isNaN(parseInt(j)));
                if (hasNames) qb.whereIn('jn.job_name', jobs);
                else qb.whereIn('c.job_nature_id', jobs);
            }
        }
        if (query.sectors && query.sectors.length > 0) {
            const sectors = Array.isArray(query.sectors) ? query.sectors : String(query.sectors).split(',').filter(Boolean);
            if (sectors.length > 0) {
                const hasNames = sectors.some(s => isNaN(parseInt(s)));
                if (hasNames) qb.whereIn('s.sector_name', sectors);
                else qb.whereIn('c.sector_id', sectors);
            }
        }
        return qb;
    };

    const countQuery = buildFilteredQuery(false);
    const countRes = includeProjectInfo
        ? await countQuery.countDistinct('c.id as total').first()
        : await countQuery.count('c.id as total').first();
    const total = parseInt(countRes?.total || 0);

    if (total === 0) {
        return { parties: [], total: 0, page, limit };
    }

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

    let rows;
    if (includeProjectInfo) {
        rows = await buildFilteredQuery(true, true)
            .select(...selectFields)
            .orderByRaw('LOWER(TRIM(c.name)) ASC')
            .orderBy('c.id', 'asc')
            .limit(limit)
            .offset(offset);
    } else {
        // Deferred join: sort and paginate on lightweight IDs first so MySQL never
        // spills wide c.* sort buffers to /tmp temp files on disk.
        const idRows = await buildFilteredQuery(false, false)
            .select('c.id')
            .orderByRaw('LOWER(TRIM(c.name)) ASC')
            .orderBy('c.id', 'asc')
            .limit(limit)
            .offset(offset);

        const pageIds = idRows.map(r => r.id);
        if (pageIds.length === 0) {
            return { parties: [], total, page, limit };
        }

        const hydrated = [];
        for (let i = 0; i < pageIds.length; i += 1000) {
            const chunk = pageIds.slice(i, i + 1000);
            const chunkRows = await db('crm_contacts as c')
                .leftJoin('crm_job_nature as jn', 'c.job_nature_id', 'jn.id')
                .leftJoin('crm_sectors as s', 'c.sector_id', 's.id')
                .leftJoin('iam_users as cu', 'c.created_by', 'cu.id')
                .select(...selectFields)
                .whereIn('c.id', chunk);
            hydrated.push(...chunkRows);
        }

        const orderIndex = new Map(pageIds.map((id, idx) => [id, idx]));
        rows = hydrated.sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));
    }

    if (query.agentRead === true || rows.length === 0) {
        return { parties: rows.map(hydrateCompanyInfo), total, page, limit };
    }

    const ids = rows.map(r => r.id);
    const contactSummaries = await partyContactService.getContactSummariesByPartyIds(orgId, ids);
    const interactionStats = await interactionService.getInteractionStatsByContactIds(ids);

    if (scopeMode === 'client') {
        const latestByContact = await interactionService.getLatestSummaryByContactIds(ids);

        return {
            parties: rows.map(raw => {
                const c = hydrateCompanyInfo(raw);
                const summary = contactSummaries[c.id];
                return {
                    ...partyContactService.overlayPrimaryContact(c, summary?.primary),
                    contact_persons_count: summary?.count || 0,
                    interaction_count: interactionStats[c.id]?.count || 0,
                    last_interaction_date: interactionStats[c.id]?.last_date || null,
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
        parties: rows.map(raw => {
            const v = hydrateCompanyInfo(raw);
            const summary = contactSummaries[v.id];
            return {
                ...partyContactService.overlayPrimaryContact(v, summary?.primary),
                contact_persons_count: summary?.count || 0,
                interaction_count: interactionStats[v.id]?.count || 0,
                last_interaction_date: interactionStats[v.id]?.last_date || null,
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

    const rawParty = await q.select(
        'c.*',
        'jn.job_name',
        's.sector_name',
        'cu.user_name as created_by_name',
        'cu.user_name as responsibility'
    ).first();

    if (!rawParty) {
        const label = scopeMode === 'client' ? 'Client' : scopeMode === 'vendor' ? 'Vendor' : 'Party';
        throw new AppError(`${label} not found`, 404);
    }

    const party = hydrateCompanyInfo(rawParty);
    if (options.agentRead === true) return party;

    const [interactions, contact_persons] = await Promise.all([
        interactionService.getInteractionsForContact(id),
        partyContactService.listContactPersons(orgId, id, db, { skipPartyCheck: true })
    ]);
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
        const companyInfo = buildCompanyInfo(resolved);
        const insertData = {
            org_id: orgId,
            name: String(resolved.name).trim(),
            sector_id: resolved.sector_id || null,
            job_nature_id: resolved.job_nature_id || resolved.job_id || null,
            category: resolvedCategory,
            location: resolved.location || null,
            gst_no: normalizeGstNo(resolved.gst_no ?? resolved.qst_no),
            company_info: JSON.stringify(companyInfo),
            status: data.status === 'archived' ? 'archived' : 'active',
            created_by: options.userId || null,
            updated_by: options.userId || null
        };

        let newId;
        try {
            [newId] = await connection('crm_contacts').insert(insertData);
        } catch (error) {
            if (isDuplicateEntry(error) && String(error.message || '').includes('gst')) {
                throw new AppError(`A ${label.toLowerCase()} with GST number "${insertData.gst_no}" already exists`, 409);
            }
            throw error;
        }

        await partyContactService.syncFromPartyPayload(connection, orgId, newId, data, {
            userId: options.userId,
            partyName: insertData.name
        });

        await writePartyChangeLog(connection, {
            orgId,
            entityId: newId,
            action: 'create',
            beforeData: null,
            afterData: insertData,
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

        const existingHydrated = hydrateCompanyInfo(existing);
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
        if (data.location !== undefined) updateData.location = data.location;
        if (data.gst_no !== undefined) updateData.gst_no = normalizeGstNo(data.gst_no);
        else if (data.qst_no !== undefined) updateData.gst_no = normalizeGstNo(data.qst_no);

        const hasCompanyInfoUpdate = data.company_info !== undefined
            || data.address !== undefined
            || data.website !== undefined
            || data.web_site !== undefined
            || data.constitution !== undefined
            || data.reference !== undefined
            || data.remarks !== undefined
            || data.remark !== undefined
            || data.self_remark !== undefined;

        if (hasCompanyInfoUpdate) {
            updateData.company_info = JSON.stringify(buildCompanyInfo(data, existingHydrated.company_info));
        }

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

        try {
            await connection('crm_contacts').where({ id, org_id: orgId }).update(updateData);
        } catch (error) {
            if (isDuplicateEntry(error) && String(error.message || '').includes('gst')) {
                throw new AppError(`A ${label.toLowerCase()} with GST number "${updateData.gst_no}" already exists`, 409);
            }
            throw error;
        }

        await partyContactService.syncFromPartyPayload(connection, orgId, Number(id), data, {
            userId: options.userId,
            partyName: updateData.name ?? existing.name
        });

        const { updated_at: _omitUpdatedAt, ...loggedUpdate } = updateData;
        await writePartyChangeLog(connection, {
            orgId,
            entityId: Number(id),
            action: 'update',
            beforeData: existing,
            afterData: { ...existing, ...loggedUpdate },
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

    const scopedRowsQuery = db('crm_contacts').whereIn('id', validIds).where({ org_id: orgId }).select('*');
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
                    beforeData: row,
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

/**
 * Link one or more existing Master CRM contacts to a project via proj_parties.
 */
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
                .orWhere('jn.job_name', 'like', search)
                .orWhereExists(function () {
                    this.select(connection.raw('1'))
                        .from('crm_contact_persons as cp')
                        .whereRaw('cp.cp_id = c.id')
                        .andWhere('cp.status', 'active')
                        .andWhere(function () {
                            this.where('cp.name', 'like', search)
                                .orWhere('cp.mobile', 'like', search)
                                .orWhere('cp.email', 'like', search);
                        });
                });
        });
    }

    const rows = await builder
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

    return rows.map(hydrateCompanyInfo);
}

/**
 * Return active Master CRM contacts that are not yet linked to the given project.
 */
export async function getAvailableContactCandidates(orgId, projectId, query = {}) {
    const rows = await eligibleContacts(orgId, positiveId(projectId, 'project_id'), query);
    const candidates = rows.filter(contact => !contact.project_party_id);
    return { parties: candidates, count: candidates.length };
}

/**
 * Ensure proj_parties schema is configured with joined_at and correct indices.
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
    }
}

/**
 * List parties linked to a project along with their active contact persons and project responsibilities.
 */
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
        'c.category as category',
    ];

    let selectedFields = [...BASE_FIELDS];

    let requestedJsonFields = [];
    if (fields) {
        const requestedFields = fields.split(',').map(f => f.trim());
        requestedJsonFields = requestedFields.filter(f => f === 'address' || f === 'website');
        const dynamicFields = requestedFields
            .filter(f => PROJECT_PARTY_FIELD_MAP[f] && f !== 'category' && f !== 'address' && f !== 'website')
            .map(f => `${PROJECT_PARTY_FIELD_MAP[f]} as ${f}`);
        selectedFields.push(...dynamicFields);
        if (requestedJsonFields.length > 0) {
            selectedFields.push('c.company_info');
        }
    } else {
        requestedJsonFields = ['address', 'website'];
        selectedFields.push(
            'c.name as name',
            'jn.job_name as job_nature',
            'jn.job_name as job_name',
            'pcp.mobile as mobile',
            'pcp.email as email',
            'pcp.name as contact_person',
            'c.location as location',
            'c.company_info',
            'pcp.telephone_no as telephone_no'
        );
    }

    const rawParties = await db('proj_parties as pp')
        .join('crm_contacts as c', 'pp.contact_id', 'c.id')
        .leftJoin('crm_job_nature as jn', 'c.job_nature_id', 'jn.id')
        .leftJoin('crm_contact_persons as pcp', function () {
            this.on('pcp.cp_id', '=', 'c.id')
                .andOnVal('pcp.status', '=', 'active')
                .andOnVal('pcp.is_primary', '=', 1);
        })
        .where('pp.project_id', projectId)
        .modify(query => {
            if (options.agentRead === true) {
                query.where('c.org_id', orgId).limit(Math.min(options.limit || 20, 50)).offset(options.offset || 0);
                if (options.category) {
                    query.where('c.category', options.category);
                }
            }
        })
        .select(selectedFields)
        .orderBy('c.name', 'asc');

    const parties = rawParties.map(p => {
        if (requestedJsonFields.length === 0) return p;
        const info = parseCompanyInfo(p.company_info);
        const out = { ...p };
        delete out.company_info;
        if (requestedJsonFields.includes('address')) out.address = info.address ?? null;
        if (requestedJsonFields.includes('website')) out.website = info.website ?? null;
        return out;
    });

    const dirMap = {};
    const contactIds = parties.map(p => p.contact_id).filter(Boolean);
    if (contactIds.length > 0) {
        const personEntries = await db('crm_contact_persons as cp')
            .join('crm_contacts as c', 'cp.cp_id', 'c.id')
            .join('proj_parties as pp', function () {
                this.on('pp.contact_id', '=', 'cp.cp_id')
                    .andOnVal('pp.project_id', '=', projectId);
            })
            .leftJoin('rel_parties_responsibilities as rpr', function () {
                this.on('rpr.proj_cp_id', '=', 'cp.id')
                    .andOn('rpr.proj_party_id', '=', 'pp.id');
            })
            .where('cp.status', 'active')
            .whereIn('cp.cp_id', contactIds)
            .select([
                'cp.id',
                'cp.id as pd_id',
                'cp.cp_id as contact_id',
                'pp.id as proj_party_id',
                'cp.name as contact_person',
                'cp.designation',
                'rpr.proj_cp_id as assigned_cp_id',
                'rpr.responsibilities as responsibilities',
                db.raw('COALESCE(cp.mobile, cp.telephone_no) as mobile_no'),
                'cp.email',
                'c.company_info',
                'cp.is_primary',
                'cp.created_at',
                'cp.updated_at'
            ])
            .orderBy('cp.is_primary', 'desc')
            .orderBy('cp.id', 'asc');

        for (const d of personEntries) {
            const info = parseCompanyInfo(d.company_info);
            const entry = {
                ...d,
                assigned: Boolean(d.assigned_cp_id),
                address_line: info.address ?? null
            };
            delete entry.company_info;
            delete entry.assigned_cp_id;
            if (!dirMap[entry.contact_id]) dirMap[entry.contact_id] = [];
            dirMap[entry.contact_id].push(entry);
        }
    }

    for (let i = 0; i < parties.length; i++) {
        const list = (dirMap[parties[i].contact_id] || []).map(d => ({ ...d, party_id: parties[i].id }));
        parties[i].persons = list;
        parties[i].person_count = list.length;
    }

    return { parties, count: parties.length };
}

/**
 * Unlink the specified proj_parties (or contact) IDs from a project without deleting Master contacts.
 */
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

/**
 * List active contact persons for a party linked to a project along with their assignment state.
 */
export async function getProjectPartyMembers(orgId, projectId, contactId) {
    const projectIdValue = positiveId(projectId, 'project_id');
    const contactIdValue = positiveId(contactId, 'contact_id');

    const rows = await db('proj_parties as pp')
        .join('proj_projects as p', function () {
            this.on('pp.project_id', '=', 'p.id').andOnVal('p.org_id', '=', orgId);
        })
        .join('crm_contacts as c', function () {
            this.on('pp.contact_id', '=', 'c.id').andOnVal('c.org_id', '=', orgId);
        })
        .leftJoin('crm_contact_persons as cp', function () {
            this.on('cp.cp_id', '=', 'c.id').andOnVal('cp.status', '=', 'active');
        })
        .leftJoin('rel_parties_responsibilities as rpr', function () {
            this.on('rpr.proj_cp_id', '=', 'cp.id')
                .andOn('rpr.proj_party_id', '=', 'pp.id');
        })
        .where({ 'pp.project_id': projectIdValue, 'pp.contact_id': contactIdValue })
        .select([
            'pp.id as proj_party_id',
            'cp.id',
            'cp.cp_id as contact_id',
            'cp.name',
            'cp.designation',
            'cp.telephone_no',
            'cp.mobile',
            'cp.email',
            'cp.is_primary',
            'rpr.proj_cp_id as assigned_cp_id',
            'rpr.responsibilities'
        ])
        .orderBy('cp.is_primary', 'desc')
        .orderBy('cp.id', 'asc');

    if (rows.length === 0) {
        await Promise.all([
            getScopedProject(db, projectIdValue, orgId),
            getScopedContact(db, contactIdValue, orgId)
        ]);
        throw new AppError('Party is not linked to this project', 404);
    }

    return rows
        .filter((row) => row.id !== null && row.id !== undefined)
        .map((row) => ({
            id: row.id,
            contact_id: row.contact_id,
            name: row.name,
            designation: row.designation || '',
            telephone_no: row.telephone_no || row.mobile || '',
            mobile: row.mobile || '',
            email: row.email || '',
            is_primary: Boolean(row.is_primary),
            assigned: Boolean(row.assigned_cp_id),
            responsibilities: row.responsibilities || ''
        }));
}

/**
 * Sync the assigned team members (contact persons) for a party within a project
 * via rel_parties_responsibilities, preserving existing responsibilities text.
 */
export async function setProjectPartyMembers(orgId, projectId, contactId, personIds = []) {
    const projectIdValue = positiveId(projectId, 'project_id');
    const contactIdValue = positiveId(contactId, 'contact_id');
    if (!Array.isArray(personIds)) {
        throw new AppError('person_ids must be an array', 400);
    }
    const desiredIds = [...new Set(personIds.map((id) => positiveId(id, 'person_id')))];

    return db.transaction(async (trx) => {
        await getScopedProject(trx, projectIdValue, orgId);
        await getScopedContact(trx, contactIdValue, orgId);

        const projectParty = await trx('proj_parties')
            .where({ project_id: projectIdValue, contact_id: contactIdValue })
            .first();
        if (!projectParty) {
            throw new AppError('Party is not linked to this project', 404);
        }

        if (desiredIds.length > 0) {
            const validRows = await trx('crm_contact_persons')
                .where({ cp_id: contactIdValue, status: 'active' })
                .whereIn('id', desiredIds)
                .select('id');
            if (validRows.length !== desiredIds.length) {
                throw new AppError('One or more selected team members do not belong to this party', 400);
            }
        }

        const existingRows = await trx('rel_parties_responsibilities')
            .where({ proj_party_id: projectParty.id })
            .select('proj_cp_id');
        const existingSet = new Set(existingRows.map((r) => Number(r.proj_cp_id)));
        const desiredSet = new Set(desiredIds);

        const toDelete = [...existingSet].filter((id) => !desiredSet.has(id));
        const toInsert = desiredIds.filter((id) => !existingSet.has(id));

        if (toDelete.length > 0) {
            await trx('rel_parties_responsibilities')
                .where({ proj_party_id: projectParty.id })
                .whereIn('proj_cp_id', toDelete)
                .del();
        }

        if (toInsert.length > 0) {
            await trx('rel_parties_responsibilities').insert(
                toInsert.map((personId) => ({
                    proj_party_id: projectParty.id,
                    proj_cp_id: personId,
                    responsibilities: ''
                }))
            );
        }

        return {
            proj_party_id: projectParty.id,
            assigned_ids: desiredIds,
            added_count: toInsert.length,
            removed_count: toDelete.length
        };
    });
}

/**
 * Verify that a contact person belongs to a party linked to the given project (and org if provided).
 */
export async function resolveProjectPartyPerson(projectId, personId, orgId = null) {
    const personIdValue = positiveId(personId, 'person_id');
    const row = await db('crm_contact_persons as cp')
        .join('proj_parties as pp', 'cp.cp_id', 'pp.contact_id')
        .join('crm_contacts as c', 'cp.cp_id', 'c.id')
        .where({ 'cp.id': personIdValue, 'pp.project_id': projectId })
        .modify((qb) => {
            if (orgId) qb.andWhere('c.org_id', orgId);
        })
        .select('cp.cp_id as contact_id', 'pp.id as proj_party_id')
        .first();
    if (!row) throw new AppError('Contact person not found in project', 404);
    return { contactId: row.contact_id, projPartyId: row.proj_party_id };
}

export async function resolveContactIdForProjectPerson(projectId, { personId } = {}, orgId = null) {
    const { contactId } = await resolveProjectPartyPerson(projectId, personId, orgId);
    return contactId;
}

/**
 * Upsert or delete project-specific responsibilities for a contact person in rel_parties_responsibilities.
 */
export async function savePersonResponsibilities(personId, responsibilities, connection = db, projPartyId = null) {
    if (responsibilities === undefined || !personId) return;
    if (!projPartyId) {
        if (responsibilities === null) {
            await connection('rel_parties_responsibilities').where({ proj_cp_id: personId }).del();
        }
        return;
    }
    const clean = responsibilities !== null ? String(responsibilities).trim() : '';
    if (clean) {
        await connection('rel_parties_responsibilities')
            .insert({ proj_party_id: projPartyId, proj_cp_id: personId, responsibilities: clean })
            .onConflict(['proj_party_id', 'proj_cp_id'])
            .merge();
    } else {
        await connection('rel_parties_responsibilities')
            .where({ proj_party_id: projPartyId, proj_cp_id: personId })
            .del();
    }
}

/**
 * Build the project organization chart payload from proj_projects metadata and getProjectParties.
 */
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
            party_id: p.contact_id || p.party_id,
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
        linkContactsToProject,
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
    linkContactsToProject,
    getAvailableContactCandidates,
    initializeProjectPartiesSchema,
    getProjectParties,
    removePartiesFromProject,
    getProjectPartyMembers,
    setProjectPartyMembers,
    resolveProjectPartyPerson,
    resolveContactIdForProjectPerson,
    savePersonResponsibilities,
    getProjectOrgChart,
    createClientServiceFacade,
    createVendorServiceFacade
};
