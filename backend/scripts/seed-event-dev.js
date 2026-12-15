import db from '../src/config/database.js';
import { getToday } from '../src/modules/catalog/catalogService.js';
import * as eventService from '../src/modules/events/eventService.js';
import * as catalogService from '../src/modules/catalog/catalogService.js';
import * as locationService from '../src/modules/locations/locationService.js';
import * as partyService from '../src/modules/parties/partyService.js';

const SEED_MARKER = '[SEED-EVENT-DEV]';

/**
 * Idempotent sample-day script for Module 3: Event Kernel.
 * Usage: node backend/scripts/seed-event-dev.js <orgId> <projectId>
 */
export async function seedEventDev(orgId, projectId, { userId = 1, closeDb = false } = {}) {
    if (!orgId || !projectId) {
        throw new Error('Usage: node backend/scripts/seed-event-dev.js <orgId> <projectId>');
    }

    const existing = await eventService.listEvents(projectId, { limit: 100 }, orgId);
    const alreadySeeded = existing.items.some(e => (e.remarks || '').includes(SEED_MARKER));
    if (alreadySeeded) {
        const stock = await eventService.getStockPosition(projectId, {}, orgId);
        const progress = await eventService.getProgressTotals(projectId, {}, orgId);
        console.log(`${SEED_MARKER} Already seeded for project #${projectId}. Skipping writes.`);
        if (closeDb) await db.destroy();
        return { skipped: true, stock, progress };
    }

    const [{ parties }, resources, activities, locTree, units] = await Promise.all([
        partyService.getProjectParties(projectId, undefined, orgId),
        catalogService.listResources({ orgId, projectId }),
        catalogService.listActivities({ orgId, projectId }),
        locationService.getTree(projectId, { includeArchived: false }),
        catalogService.listUnits(orgId),
    ]);

    const supplier = [];
    const contractors = [];
    for (const p of parties) {
        if (String(p.status || 'active').toLowerCase() === 'archived') continue;
        if (String(p.category || '').toLowerCase() === 'client') continue;
        if (await partyService.isSupplier(p.id, projectId, null, { orgId })) supplier.push(p);
        else contractors.push(p);
    }
    let sup = supplier[0];
    let mainCon = contractors[0];
    let subCon = contractors[1];
    let cement = resources.find(r => r.kind === 'material' && r.status !== 'archived');
    let labour = resources.find(r => r.kind === 'labour' && r.status !== 'archived');
    let equipment = resources.find(r => r.kind === 'equipment' && r.status !== 'archived');
    let activity = activities.find(a => a.status !== 'archived');
    let firstLoc = locTree[0]?.children?.[0] || locTree[0];

    // Auto-create any missing prerequisites on the project so Seed Sample Data works on any fresh project
    await catalogService.seedGlobalUnits();
    const allUnits = units.length > 0 ? units : await catalogService.listUnits(orgId);
    const uByCode = Object.fromEntries(allUnits.map(x => [String(x.code).toLowerCase(), x]));
    const defaultKgUnit = uByCode.kg || allUnits[0];
    const hrUnit = uByCode.hr || allUnits[0];
    const m3Unit = uByCode.m3 || uByCode.cum || allUnits[0];

    const newContacts = [];
    if (!sup) {
        sup = await partyService.createParty(orgId, { name: `Seed Supplier ${projectId}`, category: 'Supplier' });
        newContacts.push({ role: 'sup', contact: sup });
    }
    if (!mainCon) {
        mainCon = await partyService.createParty(orgId, { name: `Seed Main Contractor ${projectId}`, category: 'Contractor' });
        newContacts.push({ role: 'mainCon', contact: mainCon });
    }
    if (!subCon) {
        subCon = await partyService.createParty(orgId, { name: `Seed Sub Contractor ${projectId}`, category: 'Contractor' });
        newContacts.push({ role: 'subCon', contact: subCon });
    }
    if (newContacts.length > 0) {
        const linked = await partyService.linkContactsToProject(orgId, projectId, newContacts.map(x => x.contact));
        newContacts.forEach((item, idx) => {
            const ppObj = { id: linked[idx].project_party_id, name: item.contact.name };
            if (item.role === 'sup') sup = ppObj;
            if (item.role === 'mainCon') mainCon = ppObj;
            if (item.role === 'subCon') subCon = ppObj;
        });
    }

    const uniqSuffix = Date.now().toString().slice(-4);
    if (!cement) {
        const mCem = await catalogService.createResource({ orgId, kind: 'material', category: 'civil_works', code: `SEED-CEM-${uniqSuffix}`, name: 'Seed Cement', baseUnitId: defaultKgUnit.id });
        cement = await catalogService.importResource(mCem.id, projectId);
    }
    if (!labour) {
        const mLab = await catalogService.createResource({ orgId, kind: 'labour', category: 'civil_works', code: `SEED-LAB-${uniqSuffix}`, name: 'Seed Mason', baseUnitId: hrUnit.id });
        labour = await catalogService.importResource(mLab.id, projectId);
    }
    if (!equipment) {
        const mEqp = await catalogService.createResource({ orgId, kind: 'equipment', category: 'civil_works', code: `SEED-EQP-${uniqSuffix}`, name: 'Seed JCB', baseUnitId: hrUnit.id });
        equipment = await catalogService.importResource(mEqp.id, projectId);
    }
    if (!activity) {
        const mAct = await catalogService.createActivity({ orgId, category: 'civil_works', code: `SEED-EXC-${uniqSuffix}`, name: 'Seed Excavation', outputUnitId: m3Unit.id });
        activity = await catalogService.importActivity(mAct.id, projectId);
    }
    if (!firstLoc) {
        const locTypes = await locationService.seedDefaultTypes(orgId);
        const typeRow = locTypes.find(t => t.code === 'tower') || locTypes[0];
        firstLoc = await locationService.createLocation({ orgId, projectId, typeId: typeRow.id, name: 'Seed Block A' });
    }

    const today = getToday();
    const kgUnit = allUnits.find(u => u.id === cement.base_unit_id) || defaultKgUnit;

    // 1. Supply 1000 base units to main contractor
    const supDraft = await eventService.createDraft({
        orgId,
        projectId,
        typeCode: 'SUPPLY',
        eventDate: today,
        remarks: `${SEED_MARKER} Cement supply`,
        lines: [
            { lineType: 'SUPPLY_GIVE', partyId: sup.id, resourceId: cement.id, qty: 1000, unitId: kgUnit.id },
            { lineType: 'SUPPLY_RECEIVE', partyId: mainCon.id, resourceId: cement.id, qty: 1000, unitId: kgUnit.id },
        ],
    });
    const supply = await eventService.postEvent(supDraft.id, { userId, orgId });

    // 2. Partial delivery with rejection
    const delDraft = await eventService.createDraft({
        orgId,
        projectId,
        typeCode: 'DELIVERY',
        eventDate: today,
        refEventId: supply.id,
        remarks: `${SEED_MARKER} Partial delivery`,
        lines: [
            {
                lineType: 'DELIVERY_LINE',
                partyId: mainCon.id,
                resourceId: cement.id,
                locationId: firstLoc.id,
                qty: 800,
                unitId: kgUnit.id,
                lineData: { challan_no: 'CH-101', vehicle_no: 'MH12AB1234', rejected_qty: 50 },
            },
        ],
    });
    await eventService.postEvent(delDraft.id, { userId, orgId });

    // 3. Transfer 200 to subcontractor
    if (subCon && subCon.id !== mainCon.id) {
        const trfDraft = await eventService.createDraft({
            orgId,
            projectId,
            typeCode: 'TRANSFER',
            eventDate: today,
            remarks: `${SEED_MARKER} Subcontractor issue`,
            lines: [
                { lineType: 'TRANSFER_GIVE', partyId: mainCon.id, resourceId: cement.id, qty: 200, unitId: kgUnit.id },
                { lineType: 'TRANSFER_RECEIVE', partyId: subCon.id, resourceId: cement.id, qty: 200, unitId: kgUnit.id },
            ],
        });
        await eventService.postEvent(trfDraft.id, { userId, orgId });
    }

    // 4. Daily report with ALL 4 DPR line types (PROGRESS_LINE, USAGE_MATERIAL, USAGE_LABOUR, USAGE_EQUIPMENT)
    const dprLines = [
        { lineType: 'PROGRESS_LINE', partyId: mainCon.id, activityId: activity.id, locationId: firstLoc.id, qty: 100, unitId: activity.output_unit_id },
        { lineType: 'USAGE_MATERIAL', partyId: mainCon.id, resourceId: cement.id, activityId: activity.id, locationId: firstLoc.id, qty: 150, unitId: kgUnit.id },
        {
            lineType: 'USAGE_LABOUR',
            partyId: mainCon.id,
            resourceId: labour.id,
            activityId: activity.id,
            locationId: firstLoc.id,
            qty: 16,
            unitId: labour.base_unit_id,
            lineData: { headcount: 2 },
        },
        {
            lineType: 'USAGE_EQUIPMENT',
            partyId: mainCon.id,
            resourceId: equipment.id,
            activityId: activity.id,
            locationId: firstLoc.id,
            qty: 8,
            unitId: equipment.base_unit_id,
        },
    ];
    const dprDraft = await eventService.createDraft({
        orgId,
        projectId,
        typeCode: 'DAILY_REPORT',
        eventDate: today,
        headerData: { weather: 'clear', site_condition: 'dry', notes: 'Sample day' },
        remarks: `${SEED_MARKER} Daily report`,
        lines: dprLines,
    });
    const dpr = await eventService.postEvent(dprDraft.id, { userId, orgId });

    // 5. Write-off loss
    const lossDraft = await eventService.createDraft({
        orgId,
        projectId,
        typeCode: 'WRITE_OFF',
        eventDate: today,
        remarks: `${SEED_MARKER} Spoilage write-off`,
        lines: [
            { lineType: 'LOSS_LINE', partyId: mainCon.id, resourceId: cement.id, qty: 25, unitId: kgUnit.id, lineData: { loss_reason: 'spoilage' } },
        ],
    });
    await eventService.postEvent(lossDraft.id, { userId, orgId });

    // 6. Correction on DPR (100 -> 10)
    const { draft: corrDraft } = await eventService.correctEvent(dpr.id, { reason: `${SEED_MARKER} Typo 100 vs 10`, userId, orgId });
    await eventService.updateDraft(corrDraft.id, {
        remarks: `${SEED_MARKER} Correction of DAILY_REPORT #${dpr.doc_no}`,
        lines: corrDraft.lines.map(l => ({
            lineNo: l.line_no,
            lineType: l.line_type,
            partyId: l.party_id,
            resourceId: l.resource_id,
            activityId: l.activity_id,
            locationId: l.location_id,
            qty: l.line_type === 'PROGRESS_LINE' ? 10 : l.qty,
            unitId: l.unit_id,
            lineData: l.line_data,
        })),
    }, orgId);
    await eventService.postEvent(corrDraft.id, { userId, orgId });

    const stock = await eventService.getStockPosition(projectId, {}, orgId);
    const progress = await eventService.getProgressTotals(projectId, {}, orgId);
    const violations = await eventService.checkIntegrity(projectId, orgId);

    console.log(`${SEED_MARKER} Seeded sample day for project #${projectId}`);
    console.log('Stock Position:', stock);
    console.log('Progress Totals:', progress);
    console.log('Integrity Violations:', violations.length);

    if (closeDb) await db.destroy();
    return { skipped: false, stock, progress, violations };
}

/**
 * Removes all [SEED-EVENT-DEV] events from a project.
 * Attempts hard delete first; if DB immutability triggers block delete on posted events,
 * falls back to deleting drafts and reversing posted seeded events in reverse order.
 */
export async function unseedEventDev(orgId, projectId, { userId = 1, includeAll = false, closeDb = false } = {}) {
    if (!orgId || !projectId) {
        throw new Error('Usage: node backend/scripts/seed-event-dev.js --remove <orgId> <projectId>');
    }

    let q = db('evt_event as e')
        .join('evt_event_type as et', 'et.id', 'e.type_id')
        .where({ 'e.org_id': orgId, 'e.project_id': projectId });
    if (!includeAll) {
        q = q.where(function () {
            this.where('e.remarks', 'like', `%${SEED_MARKER}%`)
                .orWhere('e.reason', 'like', `%${SEED_MARKER}%`);
        });
    }
    const seededRows = await q.orderBy('e.id', 'desc').select('e.id', 'e.status', 'e.reverses_event_id', 'e.doc_no', 'et.code as type_code');

    const seededIds = seededRows.map(r => r.id);
    if (seededIds.length === 0) {
        if (closeDb) await db.destroy();
        return { mode: 'noop', removed: 0, reversed: 0 };
    }

    // Also include any reversal/reference rows AND correction drafts/posts ("Correction of <TYPE> #<DOC_NO>")
    const corrPrefixes = seededRows.filter(r => r.doc_no).map(r => `Correction of ${r.type_code} #${r.doc_no}%`);
    const relatedRows = await db('evt_event')
        .where({ org_id: orgId, project_id: projectId })
        .where(function () {
            this.whereIn('reverses_event_id', seededIds).orWhereIn('ref_event_id', seededIds);
            for (const prefix of corrPrefixes) {
                this.orWhere('remarks', 'like', prefix);
            }
        })
        .orderBy('id', 'desc')
        .select('id', 'status', 'reverses_event_id');

    const allIds = [...new Set([...relatedRows.map(r => r.id), ...seededIds])].sort((a, b) => b - a);

    let hardDeleted = false;
    try {
        await db.transaction(async (trx) => {
            await trx('evt_event_line').whereIn('event_id', allIds).delete();
            await trx('evt_event').whereIn('id', allIds).whereNotNull('reverses_event_id').delete();
            await trx('evt_event').whereIn('id', allIds).whereNotNull('ref_event_id').delete();
            await trx('evt_event').whereIn('id', allIds).delete();
            const remaining = await trx('evt_event').where({ project_id: projectId }).count('* as c').first();
            if (Number(remaining?.c || 0) === 0) {
                await trx('evt_sequence').where({ project_id: projectId }).delete();
            }
        });
        hardDeleted = true;
    } catch (_) {
        hardDeleted = false;
    }

    if (hardDeleted) {
        if (closeDb) await db.destroy();
        return { mode: 'deleted', removed: allIds.length, reversed: 0 };
    }

    // Fallback when immutability triggers prevent hard delete of posted events
    let deletedDrafts = 0;
    let reversedCount = 0;
    const handled = new Set();

    const reverseWithDependents = async (evId) => {
        if (handled.has(evId)) return;
        const cur = await db('evt_event').where({ id: evId }).first();
        if (!cur) return;
        if (cur.status === 'draft') {
            await eventService.deleteDraft(cur.id, orgId);
            deletedDrafts += 1;
            handled.add(evId);
            return;
        }
        if (cur.status !== 'posted' || cur.reverses_event_id) {
            handled.add(evId);
            return;
        }
        const lineCountRow = await db('evt_event_line').where({ event_id: cur.id }).count('* as c').first();
        if (Number(lineCountRow?.c || 0) === 0) {
            handled.add(evId);
            return;
        }
        // Reverse any posted non-reversed dependents (e.g. DELIVERY referencing SUPPLY) first
        const deps = await db('evt_event as d')
            .leftJoin('evt_event as rev', 'rev.reverses_event_id', 'd.id')
            .where('d.ref_event_id', cur.id)
            .where('d.status', 'posted')
            .whereNull('rev.id')
            .orderBy('d.id', 'desc')
            .select('d.id');
        for (const dep of deps) {
            await reverseWithDependents(dep.id);
        }
        await eventService.reverseEvent(cur.id, { reason: `${SEED_MARKER} Remove seed`, userId, orgId });
        reversedCount += 1;
        handled.add(evId);
    };

    const ordered = await db('evt_event')
        .whereIn('id', allIds)
        .orderBy('id', 'desc')
        .select('id');

    for (const ev of ordered) {
        await reverseWithDependents(ev.id);
    }

    if (closeDb) await db.destroy();
    return { mode: 'reversed', removed: deletedDrafts, reversed: reversedCount };
}

if (process.argv[1] && process.argv[1].endsWith('seed-event-dev.js')) {
    const isRemove = process.argv.includes('--remove');
    const numArgs = process.argv.slice(2).filter(a => !a.startsWith('--')).map(Number);
    const [orgId, projectId] = numArgs;
    const fn = isRemove ? unseedEventDev : seedEventDev;
    fn(orgId, projectId, { closeDb: true })
        .then(res => { console.log(res); process.exit(0); })
        .catch(async err => {
            console.error(err);
            await db.destroy();
            process.exit(1);
        });
}
