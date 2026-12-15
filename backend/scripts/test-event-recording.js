/**
 * Event Kernel: recording-only functional test.
 *
 * Checks that events are RECORDED correctly (what is written and what is read back),
 * not that bad input is rejected. Everything runs inside ONE transaction that is
 * rolled back at the end, so no data is left in the database.
 *
 * Usage (from backend/):
 *   node scripts/test-event-recording.js                 # auto-picks a project with enough data
 *   node scripts/test-event-recording.js <orgId> <projectId> [userId]   # userId defaults to 1
 */
import db from '../src/config/database.js';
import { getToday } from '../src/modules/catalog/catalogService.js';
import * as eventService from '../src/modules/events/eventService.js';
import * as catalogService from '../src/modules/catalog/catalogService.js';
import * as locationService from '../src/modules/locations/locationService.js';
import * as partyService from '../src/modules/parties/partyService.js';

const results = [];
let currentStep = '';

function check(name, ok, detail = '') {
    results.push({ step: currentStep, name, ok: Boolean(ok), detail });
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  ->  ${detail}` : ''}`);
}
const num = (v) => (v === null || v === undefined ? null : Number(v));
const eqNum = (a, b) => num(a) === num(b);

async function step(name, fn) {
    currentStep = name;
    console.log(`\n== ${name}`);
    try {
        return await fn();
    } catch (err) {
        check(`${name} ran without throwing`, false, `${err.code || ''} ${err.message}`.trim());
        if (err.details?.errors) console.log('     errors:', JSON.stringify(err.details.errors));
        return null;
    }
}

async function findSetup(orgId, projectId) {
    const [{ parties }, resources, activities, locTree, units] = await Promise.all([
        partyService.getProjectParties(projectId, undefined, orgId),
        catalogService.listResources({ orgId, projectId }),
        catalogService.listActivities({ orgId, projectId }),
        locationService.getTree(projectId, { includeArchived: false }),
        catalogService.listUnits(orgId),
    ]);
    const suppliers = [];
    const others = [];
    for (const p of parties) {
        if (await partyService.isSupplier(p.id, projectId, null, { orgId })) suppliers.push(p);
        else others.push(p);
    }
    const material = resources.find(r => r.kind === 'material');
    const labour = resources.find(r => r.kind === 'labour');
    const activity = activities[0];
    const location = locTree[0]?.children?.[0] || locTree[0];
    const missing = [];
    if (!suppliers[0]) missing.push('a Supplier party');
    if (others.length < 2) missing.push('2 non-supplier parties');
    if (!material) missing.push('a material resource');
    if (!activity) missing.push('an activity');
    if (!location) missing.push('a location');
    return {
        orgId, projectId, missing,
        supplier: suppliers[0], conA: others[0], conB: others[1],
        material, labour, activity, location, units,
    };
}

async function pickProject(argOrg, argProj) {
    if (argOrg && argProj) return findSetup(Number(argOrg), Number(argProj));
    const projects = await db('proj_projects').select('id', 'org_id').orderBy('id').limit(50);
    let last = null;
    for (const p of projects) {
        try {
            const s = await findSetup(Number(p.org_id), Number(p.id));
            if (s.missing.length === 0) return s;
            last = s;
        } catch (_) { /* try next */ }
    }
    return last;
}

async function main() {
    const setup = await pickProject(process.argv[2], process.argv[3]);
    if (!setup || setup.missing.length > 0) {
        console.error(`No usable project found (the missing list is for the last project tried). Missing: ${setup?.missing.join(', ') || 'projects'}`);
        process.exitCode = 2;
        return;
    }
    const { orgId, projectId, supplier, conA, conB, material, labour, activity, location } = setup;
    const matUnit = Number(material.base_unit_id);
    const today = getToday();
    const userId = Number(process.argv[4]) || 1;
    console.log(`Project #${projectId} (org ${orgId}) | supplier=${supplier.name} | A=${conA.name} | B=${conB.name} | material=${material.name} | activity=${activity.name} | date=${today}`);

    const trx = await db.transaction({ isolationLevel: 'read committed' });
    try {
        const stockOf = async (partyId) => {
            const rows = await eventService.getStockPosition(projectId, { partyId, resourceId: material.id }, orgId, trx);
            return rows.length ? Number(rows[0].balance) : 0;
        };
        const startA = await stockOf(conA.id);
        const startB = await stockOf(conB.id);

        // 1. Draft is recorded exactly as entered
        const draft = await step('1. Create SUPPLY draft', async () => {
            const d = await eventService.createDraft({
                orgId, projectId, typeCode: 'SUPPLY', eventDate: today,
                remarks: '[REC-TEST] supply', userId: null,
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: supplier.id, resourceId: material.id, qty: 100, unitId: matUnit, notes: 'give' },
                    { lineType: 'SUPPLY_RECEIVE', partyId: conA.id, resourceId: material.id, qty: 100, unitId: matUnit, locationId: null },
                ],
            }, trx);
            check('status is draft', d.status === 'draft', d.status);
            check('no doc number yet', d.doc_no === null || d.doc_no === undefined, d.doc_no);
            check('event date stored', d.event_date === today, d.event_date);
            check('remarks stored', d.remarks === '[REC-TEST] supply', d.remarks);
            check('2 lines stored', d.lines.length === 2, d.lines.length);
            const [g, r] = d.lines;
            check('line 1 type/party/resource/qty/unit', g.line_type === 'SUPPLY_GIVE' && eqNum(g.party_id, supplier.id) && eqNum(g.resource_id, material.id) && eqNum(g.qty, 100) && eqNum(g.unit_id, matUnit), JSON.stringify(g));
            check('line 2 type/party/resource/qty/unit', r.line_type === 'SUPPLY_RECEIVE' && eqNum(r.party_id, conA.id) && eqNum(r.qty, 100), JSON.stringify(r));
            check('line numbers 1,2', eqNum(g.line_no, 1) && eqNum(r.line_no, 2), `${g.line_no},${r.line_no}`);
            check('line notes stored', g.notes === 'give', g.notes);
            check('base_qty empty until posted', g.base_qty === null && r.base_qty === null, `${g.base_qty},${r.base_qty}`);
            return d;
        });

        // 2. Editing a draft replaces lines and header fields
        await step('2. Update draft (qty 100 -> 120, remarks)', async () => {
            const u = await eventService.updateDraft(draft.id, {
                remarks: '[REC-TEST] supply edited',
                lines: draft.lines.map(l => ({ lineNo: l.line_no, lineType: l.line_type, partyId: l.party_id, resourceId: l.resource_id, qty: 120, unitId: l.unit_id })),
            }, orgId, trx);
            check('remarks updated', u.remarks === '[REC-TEST] supply edited', u.remarks);
            check('still 2 lines (old ones replaced, not appended)', u.lines.length === 2, u.lines.length);
            check('qty updated on both lines', u.lines.every(l => eqNum(l.qty, 120)), u.lines.map(l => l.qty).join(','));
        });

        // 3. Posting records doc no, base qty, posted_at; stock moves
        let supplyPosted = null;
        await step('3. Post SUPPLY', async () => {
            supplyPosted = await eventService.postEvent(draft.id, { userId, orgId }, trx);
            const p = supplyPosted;
            check('status is posted', p.status === 'posted', p.status);
            check('doc number assigned', Number(p.doc_no) > 0, p.doc_no);
            check('posted_at set', Boolean(p.posted_at), p.posted_at);
            check('base_qty filled on every line', p.lines.every(l => l.base_qty !== null), p.lines.map(l => l.base_qty).join(','));
            check('base_qty = qty when entered in base unit', p.lines.every(l => eqNum(l.base_qty, 120)), p.lines.map(l => l.base_qty).join(','));
            check('quantities stored positive (no negatives)', p.lines.every(l => Number(l.qty) > 0 && Number(l.base_qty) >= 0));
            check('stock_effect read back (GIVE=outward, RECEIVE=inward)', p.lines[0].stock_effect === 'outward' && p.lines[1].stock_effect === 'inward', p.lines.map(l => l.stock_effect).join(','));
            check(`receiver stock +120`, (await stockOf(conA.id)) === startA + 120, `${startA} -> ${await stockOf(conA.id)}`);
        });

        // 4. Doc numbers go up by one per type
        let supply2 = null;
        await step('4. Second SUPPLY gets next doc number', async () => {
            const d2 = await eventService.createDraft({
                orgId, projectId, typeCode: 'SUPPLY', eventDate: today, remarks: '[REC-TEST] supply 2',
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: supplier.id, resourceId: material.id, qty: 30, unitId: matUnit },
                    { lineType: 'SUPPLY_RECEIVE', partyId: conA.id, resourceId: material.id, qty: 30, unitId: matUnit },
                ],
            }, trx);
            supply2 = await eventService.postEvent(d2.id, { userId, orgId }, trx);
            check('doc_no = previous + 1', Number(supply2.doc_no) === Number(supplyPosted?.doc_no) + 1, `${supplyPosted?.doc_no} -> ${supply2.doc_no}`);
        });

        // 5. Transfer moves stock between two parties
        await step('5. Post TRANSFER A -> B (50)', async () => {
            const t = await eventService.createDraft({
                orgId, projectId, typeCode: 'TRANSFER', eventDate: today, remarks: '[REC-TEST] transfer',
                lines: [
                    { lineType: 'TRANSFER_GIVE', partyId: conA.id, resourceId: material.id, qty: 50, unitId: matUnit },
                    { lineType: 'TRANSFER_RECEIVE', partyId: conB.id, resourceId: material.id, qty: 50, unitId: matUnit },
                ],
            }, trx);
            const tp = await eventService.postEvent(t.id, { userId, orgId }, trx);
            check('transfer posted', tp.status === 'posted', tp.status);
            check('A stock = start + 150 - 50', (await stockOf(conA.id)) === startA + 100, String(await stockOf(conA.id)));
            check('B stock = start + 50', (await stockOf(conB.id)) === startB + 50, String(await stockOf(conB.id)));
        });

        // 6. Daily report: header JSON, progress + usage totals
        await step('6. Post DAILY_REPORT (progress 7, material usage 5)', async () => {
            const progBefore = await eventService.getProgressTotals(projectId, { activityId: activity.id }, orgId, trx);
            const useBefore = await eventService.getUsageTotals(projectId, { resourceId: material.id }, orgId, trx);
            const sum = (rows) => rows.reduce((a, r) => a + Number(r.total_qty || 0), 0);
            const lines = [
                { lineType: 'PROGRESS_LINE', partyId: conA.id, activityId: activity.id, locationId: location.id, qty: 7, unitId: activity.output_unit_id },
                { lineType: 'USAGE_MATERIAL', partyId: conA.id, resourceId: material.id, activityId: activity.id, locationId: location.id, qty: 5, unitId: matUnit },
            ];
            if (labour) lines.push({ lineType: 'USAGE_LABOUR', partyId: conA.id, resourceId: labour.id, activityId: activity.id, locationId: location.id, qty: 8, unitId: labour.base_unit_id, lineData: { headcount: 1 } });
            const d = await eventService.createDraft({
                orgId, projectId, typeCode: 'DAILY_REPORT', eventDate: today, remarks: '[REC-TEST] dpr',
                headerData: { weather: 'clear', site_condition: 'dry', notes: 'rec test' }, lines,
            }, trx);
            const p = await eventService.postEvent(d.id, { userId, orgId }, trx);
            check('header_data stored and read back', p.header_data?.weather === 'clear' && p.header_data?.notes === 'rec test', JSON.stringify(p.header_data));
            check('location stored on lines', p.lines.every(l => eqNum(l.location_id, location.id)), p.lines.map(l => l.location_id).join(','));
            if (labour) check('line_data stored and read back', p.lines.find(l => l.line_type === 'USAGE_LABOUR')?.line_data?.headcount === 1);
            const progAfter = await eventService.getProgressTotals(projectId, { activityId: activity.id }, orgId, trx);
            const useAfter = await eventService.getUsageTotals(projectId, { resourceId: material.id }, orgId, trx);
            check('progress total +7', Math.abs(sum(progAfter) - sum(progBefore) - 7) < 1e-6, `${sum(progBefore)} -> ${sum(progAfter)}`);
            check('usage total +5', Math.abs(sum(useAfter) - sum(useBefore) - 5) < 1e-6, `${sum(useBefore)} -> ${sum(useAfter)}`);
        });

        // 7. Write-off with line data
        let lossPosted = null;
        await step('7. Post WRITE_OFF (loss 4)', async () => {
            const before = await stockOf(conA.id);
            const d = await eventService.createDraft({
                orgId, projectId, typeCode: 'WRITE_OFF', eventDate: today, remarks: '[REC-TEST] loss',
                lines: [{ lineType: 'LOSS_LINE', partyId: conA.id, resourceId: material.id, qty: 4, unitId: matUnit, lineData: { loss_reason: 'damage' } }],
            }, trx);
            const p = await eventService.postEvent(d.id, { userId, orgId }, trx);
            lossPosted = p;
            check('loss line_data stored', p.lines[0].line_data?.loss_reason === 'damage', JSON.stringify(p.lines[0].line_data));
            const after = await stockOf(conA.id);
            check('stock effect matches line type', p.lines[0].stock_effect === 'outward' ? after === before - 4 : after === before, `${p.lines[0].stock_effect}: ${before} -> ${after}`);
        });

        // 8. Delivery against a supply records the reference
        let deliveryPosted = null;
        await step('8. Post DELIVERY against SUPPLY #2', async () => {
            const d = await eventService.createDraft({
                orgId, projectId, typeCode: 'DELIVERY', eventDate: today, remarks: '[REC-TEST] delivery', refEventId: supply2.id,
                lines: [{ lineType: 'DELIVERY_LINE', partyId: conA.id, resourceId: material.id, qty: 10, unitId: matUnit, lineData: { challan_no: 'CH-T1', vehicle_no: 'MH01', rejected_qty: 0 } }],
            }, trx);
            const p = await eventService.postEvent(d.id, { userId, orgId }, trx);
            deliveryPosted = p;
            check('ref_event_id stored', eqNum(p.ref_event_id, supply2.id), p.ref_event_id);
            check('refers_to read back', p.refers_to && eqNum(p.refers_to.id, supply2.id), JSON.stringify(p.refers_to));
            check('challan stored', p.lines[0].line_data?.challan_no === 'CH-T1');
        });

        // 9. Reversal: mirror event, original marked, totals restored
        await step('9. Reverse SUPPLY #2', async () => {
            // the delivery depends on it, so reverse that first
            if (deliveryPosted) await eventService.reverseEvent(deliveryPosted.id, { reason: 'rec test', userId, orgId }, trx);
            const before = await stockOf(conA.id);
            const rev = await eventService.reverseEvent(supply2.id, { reason: 'wrong qty', userId, orgId }, trx);
            const orig = await eventService.getEvent(supply2.id, orgId, trx);
            check('reversal is posted with its own doc no', rev.status === 'posted' && Number(rev.doc_no) > 0, `${rev.status} #${rev.doc_no}`);
            check('reversal points to original', eqNum(rev.reverses_event_id, supply2.id), rev.reverses_event_id);
            check('reason stored', rev.reason === 'wrong qty', rev.reason);
            check('original status = reversed', orig.status === 'reversed', orig.status);
            check('original reversed_at set', Boolean(orig.reversed_at), orig.reversed_at);
            check('original knows its reversal', orig.reversed_by && eqNum(orig.reversed_by.id, rev.id), JSON.stringify(orig.reversed_by));
            const same = rev.lines.length === orig.lines.length && rev.lines.every((l, i) => {
                const o = orig.lines[i];
                return l.line_type === o.line_type && eqNum(l.party_id, o.party_id) && eqNum(l.resource_id, o.resource_id) && eqNum(l.qty, o.qty) && eqNum(l.base_qty, o.base_qty);
            });
            check('reversal lines = exact positive copies of original', same);
            check('receiver stock back to before supply 2 (-30)', (await stockOf(conA.id)) === before - 30, `${before} -> ${await stockOf(conA.id)}`);
        });

        // 10. Correction: reverse + new draft carrying the same lines
        // (corrects the write-off: reversing it adds stock back, so no stock rule can block it)
        await step('10. Correct the WRITE_OFF', async () => {
            const src = lossPosted;
            const { reversal, draft: corr } = await eventService.correctEvent(src.id, { reason: 'typo', userId, orgId }, trx);
            check('reversal created', reversal && eqNum(reversal.reverses_event_id, src.id));
            check('new draft created', corr && corr.status === 'draft', corr?.status);
            check('draft carries the same lines', corr.lines.length === src.lines.length && corr.lines.every((l, i) => l.line_type === src.lines[i].line_type && eqNum(l.qty, src.lines[i].qty) && l.line_data?.loss_reason === src.lines[i].line_data?.loss_reason));
            check('draft remarks say correction', /Correction of WRITE_OFF/.test(corr.remarks || ''), corr.remarks);
            // clean up the correction draft through the normal delete path
            await eventService.deleteDraft(corr.id, orgId, trx);
            let gone = false;
            try { await eventService.getEvent(corr.id, orgId, trx); } catch (e) { gone = e.code === 'EVT_NOT_FOUND'; }
            check('deleted draft is gone', gone);
        });

        // 11. Read side and integrity
        await step('11. List, raw rows, integrity', async () => {
            const list = await eventService.listEvents(projectId, { limit: 100 }, orgId, trx);
            const mine = list.items.filter(e => String(e.remarks || '').startsWith('[REC-TEST]') || /^Reversal of/.test(e.remarks || ''));
            check('listEvents returns the test events', mine.length >= 7, mine.length);
            const neg = await trx('evt_event_line as l').join('evt_event as e', 'e.id', 'l.event_id')
                .where('e.project_id', projectId).where(q => q.where('l.qty', '<=', 0).orWhere('l.base_qty', '<', 0)).count('* as n').first();
            check('no line in this project has qty <= 0 or negative base_qty', Number(neg.n) === 0, neg.n);
            const pb = await eventService.getPartyPassbook(projectId, conA.id, material.id, orgId, trx);
            const last = pb[pb.length - 1];
            check('passbook running balance = stock position', last && Number(last.running_balance) === (await stockOf(conA.id)), `${last?.running_balance} vs ${await stockOf(conA.id)}`);
            const v = await eventService.checkIntegrity(projectId, orgId, trx);
            check('integrity check: 0 violations', v.length === 0, JSON.stringify(v).slice(0, 400));
        });
    } finally {
        await trx.rollback().catch(() => {});
    }

    const failed = results.filter(r => !r.ok);
    console.log(`\n==== ${results.length - failed.length}/${results.length} checks passed, ${failed.length} failed (all test data rolled back)`);
    for (const f of failed) console.log(`  FAIL [${f.step}] ${f.name}${f.detail ? ` -> ${f.detail}` : ''}`);
    process.exitCode = failed.length ? 1 : 0;
}

main()
    .catch(err => { console.error('Test run crashed:', err); process.exitCode = 3; })
    .finally(() => db.destroy());
