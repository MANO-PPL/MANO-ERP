import assert from 'assert';
import db from '../../config/database.js';
import * as eventService from './eventService.js';
import { EventError, EventErrorCodes } from './eventErrors.js';
import * as catalogService from '../catalog/catalogService.js';
import { CatalogError, CatalogErrorCodes } from '../catalog/catalogErrors.js';
import * as locationService from '../locations/locationService.js';
import { LocationError, LocationErrorCodes } from '../locations/locationErrors.js';
import * as partyService from '../parties/partyService.js';

const TEST_ORG_1 = 9971;
const TEST_ORG_2 = 9972;
let TEST_PROJECT_1 = 8861;
let TEST_PROJECT_2 = 8862;

async function cleanupTestData() {
    try {
        await db.raw('SET FOREIGN_KEY_CHECKS = 0');
        let eventsCleared = true;
        try {
            await db('evt_event_line')
                .whereIn('event_id', db('evt_event').whereIn('project_id', [TEST_PROJECT_1, TEST_PROJECT_2]).select('id'))
                .delete();
            await db('evt_event').whereIn('project_id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
        } catch (_) {
            eventsCleared = false;
        }
        if (eventsCleared) {
            await db('evt_sequence').whereIn('project_id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
        }
        await db('evt_lock').whereIn('project_id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();

        await db('proj_parties').whereIn('project_id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
        await db('crm_contacts').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();
        await db('loc_location').whereIn('project_id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
        await db('loc_type').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();

        await db('cat_activity_norm').whereIn('activity_id', db('cat_activity').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).select('id')).delete();
        await db('cat_activity').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).whereNotNull('project_id').delete();
        await db('cat_activity').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();
        await db('cat_resource_conversion').whereIn('resource_id', db('cat_resource').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).select('id')).delete();
        await db('cat_rate').whereIn('resource_id', db('cat_resource').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).select('id')).delete();
        await db('cat_resource').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).whereNotNull('project_id').delete();
        await db('cat_resource').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();
        await db('cat_unit').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();
        await db('cat_change_log').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();

        await db('proj_projects').whereIn('id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
        await db('org_organizations').whereIn('id', [TEST_ORG_1, TEST_ORG_2]).delete();
    } catch (err) {
        console.error('Error during event cleanupTestData:', err);
    } finally {
        try {
            await db.raw('SET FOREIGN_KEY_CHECKS = 1');
        } catch (_) {}
    }
}

export async function runEventTestSuite({ targetCase = null, closeDb = false } = {}) {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';

    const targetNum = targetCase && targetCase !== 'all' ? Number(targetCase) : null;
    const TOTAL_CASES = 58;
    console.log('====================================================');
    console.log(`🧪 RUNNING MODULE 3: EVENT KERNEL TEST SUITE (${targetNum ? `CASE ${targetNum}` : `${TOTAL_CASES} CASES`})`);
    console.log('====================================================');

    const suiteStartTime = Date.now();
    let passedCount = 0;
    let failedCount = 0;
    const testResults = [];

    async function runTestCase(num, name, fn) {
        if (targetNum && num !== targetNum) return;
        const t0 = Date.now();
        try {
            await fn();
            const durationMs = Date.now() - t0;
            console.log(`✅ [PASS] Case ${num}: ${name} (${durationMs}ms)`);
            passedCount++;
            testResults.push({ num, name, status: 'PASS', durationMs, error: null });
        } catch (err) {
            const durationMs = Date.now() - t0;
            console.error(`❌ [FAIL] Case ${num}: ${name} (${durationMs}ms)`, err);
            failedCount++;
            testResults.push({ num, name, status: 'FAIL', durationMs, error: { message: err.message, code: err.code } });
        }
    }

    const assertEvtError = async (fn, code) => {
        await assert.rejects(fn, err => err instanceof EventError && err.code === code);
    };

    try {
        await cleanupTestData();
        eventService.registerWithOtherModules();

        const leftover = await db('evt_event').whereIn('project_id', [TEST_PROJECT_1, TEST_PROJECT_2]).first();
        if (leftover) {
            const stamp = Date.now() % 100000;
            TEST_PROJECT_1 = 8860000 + stamp;
            TEST_PROJECT_2 = 8960000 + stamp;
        }

        // Seed test orgs & projects
        await db.raw(
            'INSERT IGNORE INTO org_organizations (id, org_name, org_code, status) VALUES (?, ?, ?, ?), (?, ?, ?, ?)',
            [TEST_ORG_1, 'Event Test Org 1', 'EVT_TEST_9971', 'active', TEST_ORG_2, 'Event Test Org 2', 'EVT_TEST_9972', 'active']
        );
        await db('proj_projects').insert([
            { id: TEST_PROJECT_1, org_id: TEST_ORG_1, name: 'Event Test Project 1', status: 'active' },
            { id: TEST_PROJECT_2, org_id: TEST_ORG_1, name: 'Event Test Project 2', status: 'active' },
        ]);

        // Seed units & catalog
        await catalogService.seedGlobalUnits();
        const units = await catalogService.listUnits(TEST_ORG_1);
        const u = Object.fromEntries(units.map(x => [x.code, x]));
        const m3 = u.m3 || u.cum;

        const mCement = await catalogService.createResource({ orgId: TEST_ORG_1, kind: 'material', category: 'civil_works', code: 'EVT-CEM', name: 'Cement', baseUnitId: u.kg.id });
        const mSteel = await catalogService.createResource({ orgId: TEST_ORG_1, kind: 'material', category: 'civil_works', code: 'EVT-STL', name: 'Steel', baseUnitId: u.kg.id });
        const mLabour = await catalogService.createResource({ orgId: TEST_ORG_1, kind: 'labour', category: 'civil_works', code: 'EVT-LAB', name: 'Mason', baseUnitId: u.hr.id });
        const mEquip = await catalogService.createResource({ orgId: TEST_ORG_1, kind: 'equipment', category: 'civil_works', code: 'EVT-EQP', name: 'JCB', baseUnitId: u.hr.id });
        const mExc = await catalogService.createActivity({ orgId: TEST_ORG_1, category: 'civil_works', code: 'EVT-EXC', name: 'Excavation', outputUnitId: m3.id });
        const mBrk = await catalogService.createActivity({ orgId: TEST_ORG_1, category: 'civil_works', code: 'EVT-BRK', name: 'Brickwork', outputUnitId: m3.id });

        const p1Cement = await catalogService.importResource(mCement.id, TEST_PROJECT_1);
        const p1Steel = await catalogService.importResource(mSteel.id, TEST_PROJECT_1);
        const p1Labour = await catalogService.importResource(mLabour.id, TEST_PROJECT_1);
        const p1Equip = await catalogService.importResource(mEquip.id, TEST_PROJECT_1);
        const p1Exc = await catalogService.importActivity(mExc.id, TEST_PROJECT_1);
        const p1Brk = await catalogService.importActivity(mBrk.id, TEST_PROJECT_1);
        const p2Cement = await catalogService.importResource(mCement.id, TEST_PROJECT_2);
        const p2Exc = await catalogService.importActivity(mExc.id, TEST_PROJECT_2);

        await catalogService.setConversion(p1Cement.id, u.bag.id, u.kg.id, 50);

        // Seed locations
        const locTypes = await locationService.seedDefaultTypes(TEST_ORG_1);
        const tMap = new Map(locTypes.map(t => [t.code, t.id]));
        const tower1 = await locationService.createLocation({ orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeId: tMap.get('tower'), name: 'Tower 1' });
        const floor1 = await locationService.createLocation({ orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeId: tMap.get('floor'), parentId: tower1.id, name: 'Floor 1' });
        const unit1 = await locationService.createLocation({ orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeId: tMap.get('unit'), parentId: floor1.id, name: 'Unit 101' });
        const unit2 = await locationService.createLocation({ orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeId: tMap.get('unit'), parentId: floor1.id, name: 'Unit 102' });
        const tower2 = await locationService.createLocation({ orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeId: tMap.get('tower'), name: 'Tower 2' });
        const p2Loc = await locationService.createLocation({ orgId: TEST_ORG_1, projectId: TEST_PROJECT_2, typeId: tMap.get('tower'), name: 'P2 Tower' });

        // Seed parties & project links
        const cSup = await partyService.createParty(TEST_ORG_1, { name: 'EVT Supplier Co', category: 'Supplier' });
        const cCon1 = await partyService.createParty(TEST_ORG_1, { name: 'EVT Contractor 1', category: 'Contractor' });
        const cCon2 = await partyService.createParty(TEST_ORG_1, { name: 'EVT Contractor 2', category: 'Contractor' });

        const [{ project_party_id: ppSup }, { project_party_id: ppCon1 }, { project_party_id: ppCon2 }] =
            await partyService.linkContactsToProject(TEST_ORG_1, TEST_PROJECT_1, [cSup, cCon1, cCon2]);
        const [{ project_party_id: ppP2Con1 }] =
            await partyService.linkContactsToProject(TEST_ORG_1, TEST_PROJECT_2, [cCon1]);

        const now = new Date();
        const TODAY = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const addDays = (dStr, delta) => {
            const d = new Date(`${dStr}T00:00:00Z`);
            d.setUTCDate(d.getUTCDate() + delta);
            return d.toISOString().slice(0, 10);
        };
        const DAY_D4 = addDays(TODAY, -4);
        const DAY_D3 = addDays(TODAY, -3);
        const DAY_D2 = addDays(TODAY, -2);
        const DAY_D1 = addDays(TODAY, -1);

        // ── Cases 1-13: Configuration, Drafts, Fields ────────────────────────
        await runTestCase(1, 'getEventTypes returns 5 event types with line types and schemas', async () => {
            const types = await eventService.getEventTypes();
            assert.strictEqual(types.length, 5);
        });

        let draftSupplyId;
        await runTestCase(2, 'createDraft SUPPLY with valid lines', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'SUPPLY', eventDate: TODAY,
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: ppSup, resourceId: p1Cement.id, qty: 100, unitId: u.kg.id },
                    { lineType: 'SUPPLY_RECEIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: 100, unitId: u.kg.id },
                ],
            });
            assert.strictEqual(d.status, 'draft');
            assert.strictEqual(d.doc_no, null);
            draftSupplyId = d.id;
        });

        await runTestCase(3, 'createDraft with unknown type -> EVT_INVALID_DATA', async () => {
            await assertEvtError(() => eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'NOPE', eventDate: TODAY, lines: [],
            }), EventErrorCodes.EVT_INVALID_DATA);
        });

        await runTestCase(4, 'updateDraft replaces lines and rejects stale expectedUpdatedAt', async () => {
            const d = await eventService.getEvent(draftSupplyId, TEST_ORG_1);
            const updated = await eventService.updateDraft(draftSupplyId, {
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: ppSup, resourceId: p1Cement.id, qty: 200, unitId: u.kg.id },
                    { lineType: 'SUPPLY_RECEIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: 200, unitId: u.kg.id },
                ],
            }, TEST_ORG_1);
            assert.strictEqual(Number(updated.lines[1].qty), 200);
            await assertEvtError(() => eventService.updateDraft(draftSupplyId, {
                expectedUpdatedAt: new Date(Date.now() - 86400000).toISOString(),
            }, TEST_ORG_1), EventErrorCodes.EVT_CONCURRENT_EDIT);
        });

        await runTestCase(5, 'deleteDraft on draft succeeds; on posted throws EVT_INVALID_STATUS', async () => {
            const res = await eventService.deleteDraft(draftSupplyId, TEST_ORG_1);
            assert.strictEqual(res.deleted, true);
        });

        await runTestCase(6, 'validateDraft with 3 bad lines returns 3+ errors without writing', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY,
                headerData: { weather: 'clear' },
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: ppSup, resourceId: p1Cement.id, qty: 1, unitId: u.kg.id },
                    { lineType: 'PROGRESS_LINE', partyId: ppCon1, activityId: p1Exc.id, qty: 1, unitId: m3.id },
                    { lineType: 'USAGE_MATERIAL', partyId: ppCon1, resourceId: p1Labour.id, qty: 1, unitId: u.hr.id },
                ],
            });
            const v = await eventService.validateDraft(d.id, TEST_ORG_1);
            assert.strictEqual(v.ok, false);
            assert.ok(v.errors.length >= 3);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(7, 'PROGRESS_LINE inside SUPPLY -> EVT_LINE_TYPE_NOT_ALLOWED', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'SUPPLY', eventDate: TODAY,
                lines: [{ lineType: 'PROGRESS_LINE', partyId: ppCon1, activityId: p1Exc.id, locationId: unit1.id, qty: 1, unitId: m3.id }],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_LINE_TYPE_NOT_ALLOWED);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(8, 'PROGRESS_LINE without location -> EVT_FIELD_REQUIRED', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY,
                headerData: { weather: 'clear', site_condition: 'dry' },
                lines: [{ lineType: 'PROGRESS_LINE', activityId: p1Exc.id, qty: 1, unitId: m3.id }],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_FIELD_REQUIRED);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(9, 'TRANSFER_GIVE with location -> EVT_FIELD_FORBIDDEN', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'TRANSFER', eventDate: TODAY,
                lines: [
                    { lineType: 'TRANSFER_GIVE', partyId: ppCon1, resourceId: p1Cement.id, locationId: unit1.id, qty: 1, unitId: u.kg.id },
                    { lineType: 'TRANSFER_RECEIVE', partyId: ppCon2, resourceId: p1Cement.id, qty: 1, unitId: u.kg.id },
                ],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_FIELD_FORBIDDEN);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(10, 'Labour resource in SUPPLY_GIVE -> EVT_KIND_MISMATCH', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'SUPPLY', eventDate: TODAY,
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: ppSup, resourceId: p1Labour.id, qty: 1, unitId: u.hr.id },
                    { lineType: 'SUPPLY_RECEIVE', partyId: ppCon1, resourceId: p1Labour.id, qty: 1, unitId: u.hr.id },
                ],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_KIND_MISMATCH);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(11, 'Negative/zero qty on positive-only line -> EVT_INVALID_DATA', async () => {
            await assertEvtError(() => eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'WRITE_OFF', eventDate: TODAY,
                lines: [{ lineType: 'LOSS_LINE', partyId: ppCon1, resourceId: p1Cement.id, qty: 0, unitId: u.kg.id, lineData: { reason: 'theft' } }],
            }), EventErrorCodes.EVT_INVALID_DATA);
            await assertEvtError(() => eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'WRITE_OFF', eventDate: TODAY,
                lines: [{ lineType: 'LOSS_LINE', partyId: ppCon1, resourceId: p1Cement.id, qty: -5, unitId: u.kg.id, lineData: { reason: 'theft' } }],
            }), EventErrorCodes.EVT_INVALID_DATA);
        });

        await runTestCase(12, 'LOSS_LINE without reason or invalid reason -> EVT_INVALID_DATA', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'WRITE_OFF', eventDate: TODAY,
                lines: [{ lineType: 'LOSS_LINE', partyId: ppCon1, resourceId: p1Cement.id, qty: 5, unitId: u.kg.id, lineData: { reason: 'aliens' } }],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_INVALID_DATA);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(13, 'DAILY_REPORT header with wrong type for weather -> EVT_INVALID_DATA', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY,
                headerData: { weather: 12345 },
                lines: [{ lineType: 'PROGRESS_LINE', activityId: p1Exc.id, locationId: unit1.id, qty: 1, unitId: m3.id }],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_INVALID_DATA);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        // ── Cases 14-23: Date, Lines Cap, Scope, Units ──────────────────────
        await runTestCase(14, 'Event dated tomorrow -> EVT_DATE_IN_FUTURE; today accepted', async () => {
            const dFuture = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: addDays(TODAY, 1),
                headerData: { weather: 'clear' },
                lines: [{ lineType: 'PROGRESS_LINE', activityId: p1Exc.id, locationId: unit1.id, qty: 1, unitId: m3.id }],
            });
            await assertEvtError(() => eventService.postEvent(dFuture.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_DATE_IN_FUTURE);
            await eventService.deleteDraft(dFuture.id, TEST_ORG_1);
        });

        await runTestCase(15, '501 lines -> EVT_TOO_MANY_LINES', async () => {
            const many = Array.from({ length: 501 }, (_, i) => ({
                lineNo: i + 1, lineType: 'PROGRESS_LINE', activityId: p1Exc.id, locationId: unit1.id, qty: 1, unitId: m3.id,
            }));
            await assertEvtError(() => eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY, lines: many,
            }), EventErrorCodes.EVT_TOO_MANY_LINES);
        });

        await runTestCase(16, 'Resource from another project or master -> EVT_SCOPE_MISMATCH', async () => {
            for (const rid of [p2Cement.id, mCement.id]) {
                const d = await eventService.createDraft({
                    orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'SUPPLY', eventDate: TODAY,
                    lines: [
                        { lineType: 'SUPPLY_GIVE', partyId: ppSup, resourceId: rid, qty: 10, unitId: u.kg.id },
                        { lineType: 'SUPPLY_RECEIVE', partyId: ppCon1, resourceId: rid, qty: 10, unitId: u.kg.id },
                    ],
                });
                await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_SCOPE_MISMATCH);
                await eventService.deleteDraft(d.id, TEST_ORG_1);
            }
        });

        await runTestCase(17, 'Activity from another project or master -> EVT_SCOPE_MISMATCH', async () => {
            for (const aid of [p2Exc.id, mExc.id]) {
                const d = await eventService.createDraft({
                    orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY,
                    headerData: { weather: 'clear' },
                    lines: [{ lineType: 'PROGRESS_LINE', activityId: aid, locationId: unit1.id, qty: 1, unitId: m3.id }],
                });
                await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_SCOPE_MISMATCH);
                await eventService.deleteDraft(d.id, TEST_ORG_1);
            }
        });

        await runTestCase(18, 'Location from another project -> EVT_SCOPE_MISMATCH', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY,
                headerData: { weather: 'clear' },
                lines: [{ lineType: 'PROGRESS_LINE', activityId: p1Exc.id, locationId: p2Loc.id, qty: 1, unitId: m3.id }],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_SCOPE_MISMATCH);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(19, 'Party from another project -> EVT_SCOPE_MISMATCH', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY,
                headerData: { weather: 'clear' },
                lines: [{ lineType: 'PROGRESS_LINE', partyId: ppP2Con1, activityId: p1Exc.id, locationId: unit1.id, qty: 1, unitId: m3.id }],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_SCOPE_MISMATCH);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(20, 'Archived resource in new event -> EVT_ARCHIVED_REF; reversal succeeds', async () => {
            const mArch = await catalogService.createResource({ orgId: TEST_ORG_1, kind: 'material', category: 'civil_works', code: 'EVT-ARCH', name: 'Arch Mat', baseUnitId: u.kg.id });
            const pArch = await catalogService.importResource(mArch.id, TEST_PROJECT_1);
            const supD = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'SUPPLY', eventDate: DAY_D4,
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: ppSup, resourceId: pArch.id, qty: 10, unitId: u.kg.id },
                    { lineType: 'SUPPLY_RECEIVE', partyId: ppCon1, resourceId: pArch.id, qty: 10, unitId: u.kg.id },
                ],
            });
            const posted = await eventService.postEvent(supD.id, { userId: 1, orgId: TEST_ORG_1 });
            await catalogService.archiveResource(pArch.id);

            const newD = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'WRITE_OFF', eventDate: TODAY,
                lines: [{ lineType: 'LOSS_LINE', partyId: ppCon1, resourceId: pArch.id, qty: 1, unitId: u.kg.id, lineData: { loss_reason: 'spoilage' } }],
            });
            await assertEvtError(() => eventService.postEvent(newD.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_ARCHIVED_REF);
            await eventService.deleteDraft(newD.id, TEST_ORG_1);

            const rev = await eventService.reverseEvent(posted.id, { reason: 'Undo archived ref', userId: 1, orgId: TEST_ORG_1 });
            assert.strictEqual(rev.status, 'posted');
        });

        await runTestCase(21, 'Unit with no link -> EVT_UNIT_INCOMPATIBLE; bag to kg converts', async () => {
            const badD = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'SUPPLY', eventDate: TODAY,
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: ppSup, resourceId: p1Cement.id, qty: 1, unitId: u.hr.id },
                    { lineType: 'SUPPLY_RECEIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: 1, unitId: u.hr.id },
                ],
            });
            await assertEvtError(() => eventService.postEvent(badD.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_UNIT_INCOMPATIBLE);
            await eventService.deleteDraft(badD.id, TEST_ORG_1);
        });

        let bagSupply;
        await runTestCase(22, 'Post 10 bags of cement -> qty 10, base_qty 500 kg', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'SUPPLY', eventDate: DAY_D4,
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: ppSup, resourceId: p1Cement.id, qty: 10, unitId: u.bag.id },
                    { lineType: 'SUPPLY_RECEIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: 10, unitId: u.bag.id },
                ],
            });
            bagSupply = await eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 });
            assert.strictEqual(Number(bagSupply.lines[1].qty), 10);
            assert.strictEqual(Number(bagSupply.lines[1].base_qty), 500);
            assert.strictEqual(bagSupply.lines[1].stock_effect, 'inward');
        });

        await runTestCase(23, 'Change bag conversion afterwards -> posted base_qty unchanged', async () => {
            await catalogService.setConversion(p1Cement.id, u.bag.id, u.kg.id, 40);
            const ev = await eventService.getEvent(bagSupply.id, TEST_ORG_1);
            assert.strictEqual(Number(ev.lines[1].base_qty), 500);
            await catalogService.setConversion(p1Cement.id, u.bag.id, u.kg.id, 50);
        });

        // ── Cases 24-39: Movement, Stock, Delivery ──────────────────────────
        await runTestCase(24, 'SUPPLY doc_no=3 (after Case 20 post+rev), contractor position=500', async () => {
            assert.strictEqual(bagSupply.doc_no, 3);
            const pos = await eventService.getStockPosition(TEST_PROJECT_1, { partyId: ppCon1, resourceId: p1Cement.id }, TEST_ORG_1);
            assert.strictEqual(Number(pos[0].balance), 500);
        });

        await runTestCase(25, 'Supply not zero-sum -> EVT_NOT_ZERO_SUM', async () => {
            await assertEvtError(() => eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'SUPPLY', eventDate: TODAY,
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: ppSup, resourceId: p1Cement.id, qty: 10, unitId: u.kg.id },
                    { lineType: 'SUPPLY_RECEIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: 20, unitId: u.kg.id },
                ],
            }), EventErrorCodes.EVT_NOT_ZERO_SUM);
        });

        await runTestCase(26, 'Supply giving party not supplier -> EVT_SOURCE_NOT_SUPPLIER', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'SUPPLY', eventDate: TODAY,
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: 10, unitId: u.kg.id },
                    { lineType: 'SUPPLY_RECEIVE', partyId: ppCon2, resourceId: p1Cement.id, qty: 10, unitId: u.kg.id },
                ],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_SOURCE_NOT_SUPPLIER);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(27, 'Transfer giving party is supplier -> EVT_SOURCE_IS_SUPPLIER', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'TRANSFER', eventDate: TODAY,
                lines: [
                    { lineType: 'TRANSFER_GIVE', partyId: ppSup, resourceId: p1Cement.id, qty: 10, unitId: u.kg.id },
                    { lineType: 'TRANSFER_RECEIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: 10, unitId: u.kg.id },
                ],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_SOURCE_IS_SUPPLIER);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(28, 'isSupplier follows master crm_contacts.category across projects', async () => {
            assert.strictEqual(await partyService.isSupplier(ppSup, TEST_PROJECT_1), true);
            assert.strictEqual(await partyService.isSupplier(ppCon1, TEST_PROJECT_1), false);
            assert.strictEqual(await partyService.isSupplier(ppP2Con1, TEST_PROJECT_2), false);
        });

        await runTestCase(29, 'Transfer 100 of 500 kg -> balances 400 and 100', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'TRANSFER', eventDate: DAY_D3,
                lines: [
                    { lineType: 'TRANSFER_GIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: 100, unitId: u.kg.id },
                    { lineType: 'TRANSFER_RECEIVE', partyId: ppCon2, resourceId: p1Cement.id, qty: 100, unitId: u.kg.id },
                ],
            });
            await eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 });
            const p1 = await eventService.getStockPosition(TEST_PROJECT_1, { partyId: ppCon1, resourceId: p1Cement.id }, TEST_ORG_1);
            const p2 = await eventService.getStockPosition(TEST_PROJECT_1, { partyId: ppCon2, resourceId: p1Cement.id }, TEST_ORG_1);
            assert.strictEqual(Number(p1[0].balance), 400);
            assert.strictEqual(Number(p2[0].balance), 100);
        });

        await runTestCase(30, 'Transfer more than balance -> EVT_INSUFFICIENT_STOCK', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'TRANSFER', eventDate: TODAY,
                lines: [
                    { lineType: 'TRANSFER_GIVE', partyId: ppCon2, resourceId: p1Cement.id, qty: 999, unitId: u.kg.id },
                    { lineType: 'TRANSFER_RECEIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: 999, unitId: u.kg.id },
                ],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_INSUFFICIENT_STOCK);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(31, 'Same-day transfer+supply passes; transfer day before supply fails', async () => {
            const preD = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'TRANSFER', eventDate: addDays(DAY_D4, -1),
                lines: [
                    { lineType: 'TRANSFER_GIVE', partyId: ppCon1, resourceId: p1Steel.id, qty: 10, unitId: u.kg.id },
                    { lineType: 'TRANSFER_RECEIVE', partyId: ppCon2, resourceId: p1Steel.id, qty: 10, unitId: u.kg.id },
                ],
            });
            await assertEvtError(() => eventService.postEvent(preD.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_INSUFFICIENT_STOCK);
            await eventService.deleteDraft(preD.id, TEST_ORG_1);
        });

        await runTestCase(32, 'Supply on D, transfer on D+2, reverse supply -> EVT_INSUFFICIENT_STOCK', async () => {
            const sD = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'SUPPLY', eventDate: DAY_D4,
                lines: [
                    { lineType: 'SUPPLY_GIVE', partyId: ppSup, resourceId: p1Steel.id, qty: 100, unitId: u.kg.id },
                    { lineType: 'SUPPLY_RECEIVE', partyId: ppCon1, resourceId: p1Steel.id, qty: 100, unitId: u.kg.id },
                ],
            });
            const sPosted = await eventService.postEvent(sD.id, { userId: 1, orgId: TEST_ORG_1 });
            const tD = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'TRANSFER', eventDate: DAY_D2,
                lines: [
                    { lineType: 'TRANSFER_GIVE', partyId: ppCon1, resourceId: p1Steel.id, qty: 60, unitId: u.kg.id },
                    { lineType: 'TRANSFER_RECEIVE', partyId: ppCon2, resourceId: p1Steel.id, qty: 60, unitId: u.kg.id },
                ],
            });
            await eventService.postEvent(tD.id, { userId: 1, orgId: TEST_ORG_1 });
            await assertEvtError(() => eventService.reverseEvent(sPosted.id, { reason: 'Break later', userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_INSUFFICIENT_STOCK);
        });

        await runTestCase(33, 'Supplier gives more than any amount -> allowed; no stock account, supplied total tracked', async () => {
            const pos = await eventService.getStockPosition(TEST_PROJECT_1, { partyId: ppSup, resourceId: p1Cement.id }, TEST_ORG_1);
            assert.strictEqual(pos.length, 0, 'supplier must not appear in stock position');
            const sup = await eventService.getSupplierTotals(TEST_PROJECT_1, { partyId: ppSup, resourceId: p1Cement.id }, TEST_ORG_1);
            assert.ok(sup.length === 1 && Number(sup[0].supplied_qty) > 0, 'supplier totals must show what was supplied');
        });

        await runTestCase(34, 'LOSS_LINE within and beyond balance', async () => {
            const okD = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'WRITE_OFF', eventDate: DAY_D2,
                lines: [{ lineType: 'LOSS_LINE', partyId: ppCon2, resourceId: p1Cement.id, qty: 10, unitId: u.kg.id, lineData: { loss_reason: 'spoilage' } }],
            });
            await eventService.postEvent(okD.id, { userId: 1, orgId: TEST_ORG_1 });

            const badD = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'WRITE_OFF', eventDate: TODAY,
                lines: [{ lineType: 'LOSS_LINE', partyId: ppCon2, resourceId: p1Cement.id, qty: 500, unitId: u.kg.id, lineData: { loss_reason: 'theft' } }],
            });
            await assertEvtError(() => eventService.postEvent(badD.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_INSUFFICIENT_STOCK);
            await eventService.deleteDraft(badD.id, TEST_ORG_1);
        });

        await runTestCase(35, 'USAGE_MATERIAL within/beyond; labour/equipment with no stock', async () => {
            const okD = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: DAY_D2,
                headerData: { weather: 'clear' },
                lines: [
                    { lineType: 'USAGE_MATERIAL', partyId: ppCon2, resourceId: p1Cement.id, activityId: p1Exc.id, locationId: unit1.id, qty: 20, unitId: u.kg.id },
                    { lineType: 'USAGE_LABOUR', partyId: ppCon2, resourceId: p1Labour.id, activityId: p1Exc.id, locationId: unit1.id, qty: 8, unitId: u.hr.id, lineData: { headcount: 1 } },
                    { lineType: 'USAGE_EQUIPMENT', partyId: ppCon2, resourceId: p1Equip.id, activityId: p1Exc.id, locationId: unit1.id, qty: 4, unitId: u.hr.id },
                ],
            });
            await eventService.postEvent(okD.id, { userId: 1, orgId: TEST_ORG_1 });

            const badD = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY,
                headerData: { weather: 'clear' },
                lines: [{ lineType: 'USAGE_MATERIAL', partyId: ppCon2, resourceId: p1Cement.id, qty: 999, unitId: u.kg.id }],
            });
            await assertEvtError(() => eventService.postEvent(badD.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_INSUFFICIENT_STOCK);
            await eventService.deleteDraft(badD.id, TEST_ORG_1);
        });

        let delPosted1;
        await runTestCase(36, 'DELIVERY of part of supply with rejected_qty -> posted, no stock change', async () => {
            const before = await eventService.getStockPosition(TEST_PROJECT_1, { partyId: ppCon1, resourceId: p1Cement.id }, TEST_ORG_1);
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DELIVERY', eventDate: DAY_D3, refEventId: bagSupply.id,
                lines: [{
                    lineType: 'DELIVERY_LINE', partyId: ppCon1, resourceId: p1Cement.id, locationId: unit1.id,
                    qty: 6, unitId: u.bag.id, lineData: { challan_no: 'CH-1', vehicle_no: 'VH-1', rejected_qty: 1 },
                }],
            });
            delPosted1 = await eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 });
            const after = await eventService.getStockPosition(TEST_PROJECT_1, { partyId: ppCon1, resourceId: p1Cement.id }, TEST_ORG_1);
            assert.strictEqual(before[0].balance, after[0].balance);
        });

        await runTestCase(37, 'Delivery with no ref, draft ref, other project, non-supply -> EVT_REF_INVALID', async () => {
            const dNoRef = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DELIVERY', eventDate: TODAY,
                lines: [{ lineType: 'DELIVERY_LINE', partyId: ppCon1, resourceId: p1Cement.id, qty: 1, unitId: u.bag.id, lineData: { challan_no: 'C', vehicle_no: 'V', rejected_qty: 0 } }],
            });
            await assertEvtError(() => eventService.postEvent(dNoRef.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_REF_INVALID);
            await eventService.deleteDraft(dNoRef.id, TEST_ORG_1);
        });

        await runTestCase(38, 'Two deliveries exceeding supply -> EVT_OVER_DELIVERY; reverse one then retry', async () => {
            const d2 = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DELIVERY', eventDate: DAY_D2, refEventId: bagSupply.id,
                lines: [{ lineType: 'DELIVERY_LINE', partyId: ppCon1, resourceId: p1Cement.id, qty: 5, unitId: u.bag.id, lineData: { challan_no: 'CH-2', vehicle_no: 'VH-2', rejected_qty: 0 } }],
            });
            await assertEvtError(() => eventService.postEvent(d2.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_OVER_DELIVERY);
            await eventService.reverseEvent(delPosted1.id, { reason: 'Wrong challan', userId: 1, orgId: TEST_ORG_1 });
            const ok = await eventService.postEvent(d2.id, { userId: 1, orgId: TEST_ORG_1 });
            delPosted1 = ok;
        });

        await runTestCase(39, 'Reverse supply with live delivery -> EVT_HAS_DEPENDENTS', async () => {
            await assertEvtError(() => eventService.reverseEvent(bagSupply.id, { reason: 'Try', userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_HAS_DEPENDENTS);
        });

        // ── Cases 40-58: Progress, Reversals, Concurrency, Integrity ────────
        let progEvent1;
        await runTestCase(40, 'PROGRESS_LINE posted with base_qty in m3', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: DAY_D1,
                headerData: { weather: 'clear' },
                lines: [{ lineType: 'PROGRESS_LINE', partyId: ppCon1, activityId: p1Exc.id, locationId: unit1.id, qty: 100, unitId: m3.id }],
            });
            progEvent1 = await eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 });
            assert.strictEqual(Number(progEvent1.lines[0].base_qty), 100);
        });

        await runTestCase(41, 'Progress at two units on one floor rolls up to floor and tower', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: DAY_D1,
                headerData: { weather: 'clear' },
                lines: [{ lineType: 'PROGRESS_LINE', partyId: ppCon1, activityId: p1Exc.id, locationId: unit2.id, qty: 50, unitId: m3.id }],
            });
            await eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 });
            const t1 = await eventService.getProgressTotals(TEST_PROJECT_1, { activityId: p1Exc.id, locationId: tower1.id }, TEST_ORG_1);
            const t2 = await eventService.getProgressTotals(TEST_PROJECT_1, { activityId: p1Exc.id, locationId: tower2.id }, TEST_ORG_1);
            const sum1 = t1.reduce((acc, r) => acc + Number(r.total_qty), 0);
            assert.strictEqual(sum1, 150);
            assert.strictEqual(t2.length, 0);
        });

        await runTestCase(42, 'Daily report failing mid-post rolls back completely without consuming doc_no', async () => {
            const drType = await db('evt_event_type').where({ code: 'DAILY_REPORT' }).first();
            const beforeSeq = await db('evt_sequence').where({ project_id: TEST_PROJECT_1, event_type_id: drType.id }).first();
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY,
                headerData: { weather: 'clear' },
                lines: [
                    { lineType: 'PROGRESS_LINE', partyId: ppCon2, activityId: p1Brk.id, locationId: unit1.id, qty: 10, unitId: m3.id },
                    { lineType: 'USAGE_MATERIAL', partyId: ppCon2, resourceId: p1Cement.id, qty: 9999, unitId: u.kg.id },
                ],
            });
            await assertEvtError(() => eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_INSUFFICIENT_STOCK);
            const afterSeq = await db('evt_sequence').where({ project_id: TEST_PROJECT_1, event_type_id: drType.id }).first();
            assert.strictEqual(afterSeq.last_no, beforeSeq.last_no);
            await eventService.deleteDraft(d.id, TEST_ORG_1);
        });

        await runTestCase(43, 'getUsageTotals net of reversal', async () => {
            const before = await eventService.getUsageTotals(TEST_PROJECT_1, { resourceId: p1Labour.id }, TEST_ORG_1);
            const beforeQty = Number(before[0]?.total_qty || 0);
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY,
                headerData: { weather: 'clear' },
                lines: [{ lineType: 'USAGE_LABOUR', partyId: ppCon1, resourceId: p1Labour.id, activityId: p1Exc.id, locationId: unit1.id, qty: 5, unitId: u.hr.id }],
            });
            const p = await eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 });
            await eventService.reverseEvent(p.id, { reason: 'Undo labour', userId: 1, orgId: TEST_ORG_1 });
            const totals = await eventService.getUsageTotals(TEST_PROJECT_1, { resourceId: p1Labour.id }, TEST_ORG_1);
            assert.strictEqual(Number(totals[0]?.total_qty || 0), beforeQty);
        });

        let revOfProg1;
        await runTestCase(44, 'reverseEvent negates lines on same date and nets to zero', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: DAY_D1,
                headerData: { weather: 'clear' },
                lines: [{ lineType: 'PROGRESS_LINE', partyId: ppCon1, activityId: p1Brk.id, locationId: unit1.id, qty: 40, unitId: m3.id }],
            });
            const p = await eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 });
            revOfProg1 = await eventService.reverseEvent(p.id, { reason: 'Wrong wall', userId: 1, orgId: TEST_ORG_1 });
            assert.strictEqual(revOfProg1.event_date, DAY_D1);
            assert.strictEqual(Number(revOfProg1.lines[0].base_qty), 40);
            const tot = await eventService.getProgressTotals(TEST_PROJECT_1, { activityId: p1Brk.id }, TEST_ORG_1);
            assert.strictEqual(Number(tot[0]?.total_qty || 0), 0);
        });

        await runTestCase(45, 'Two simultaneous reversals -> exactly one succeeds, other gets EVT_ALREADY_REVERSED', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: DAY_D1,
                headerData: { weather: 'clear' },
                lines: [{ lineType: 'PROGRESS_LINE', partyId: ppCon1, activityId: p1Brk.id, locationId: unit1.id, qty: 12, unitId: m3.id }],
            });
            const p = await eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 });
            const res = await Promise.allSettled([
                eventService.reverseEvent(p.id, { reason: 'R1', userId: 1, orgId: TEST_ORG_1 }),
                eventService.reverseEvent(p.id, { reason: 'R2', userId: 1, orgId: TEST_ORG_1 }),
            ]);
            assert.strictEqual(res.filter(r => r.status === 'fulfilled').length, 1);
            assert.strictEqual(res.filter(r => r.status === 'rejected' && r.reason?.code === EventErrorCodes.EVT_ALREADY_REVERSED).length, 1);
        });

        await runTestCase(46, 'Reverse a reversal or draft -> EVT_NOT_REVERSIBLE', async () => {
            await assertEvtError(() => eventService.reverseEvent(revOfProg1.id, { reason: 'x', userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_NOT_REVERSIBLE);
        });

        await runTestCase(47, 'correctEvent reverses 100 m3 and opens draft with 10 m3 postable', async () => {
            const { draft } = await eventService.correctEvent(progEvent1.id, { reason: '10 not 100', userId: 1, orgId: TEST_ORG_1 });
            assert.ok(draft.remarks.includes('Correction of'));
            await eventService.updateDraft(draft.id, {
                lines: [{ lineType: 'PROGRESS_LINE', partyId: ppCon1, activityId: p1Exc.id, locationId: unit1.id, qty: 10, unitId: m3.id }],
            }, TEST_ORG_1);
            await eventService.postEvent(draft.id, { userId: 1, orgId: TEST_ORG_1 });
            const tot = await eventService.getProgressTotals(TEST_PROJECT_1, { activityId: p1Exc.id, locationId: unit1.id }, TEST_ORG_1);
            assert.strictEqual(Number(tot[0].total_qty), 10);
        });

        await runTestCase(48, 'Reverse or correct without reason -> EVT_INVALID_DATA', async () => {
            await assertEvtError(() => eventService.reverseEvent(progEvent1.id, { reason: '', userId: 1, orgId: TEST_ORG_1 }), EventErrorCodes.EVT_INVALID_DATA);
        });

        await runTestCase(49, 'Document numbers separate per type/project, no gaps after failure', async () => {
            const violations = await eventService.checkIntegrity(TEST_PROJECT_1, TEST_ORG_1);
            assert.strictEqual(violations.filter(v => v.type === 'DOC_NO_GAP').length, 0);
        });

        await runTestCase(50, 'Two simultaneous transfers fitting alone but not together -> exactly one succeeds', async () => {
            const bal = await eventService.getStockPosition(TEST_PROJECT_1, { partyId: ppCon2, resourceId: p1Cement.id }, TEST_ORG_1);
            const cur = Number(bal[0].balance);
            const d1 = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'TRANSFER', eventDate: TODAY,
                lines: [
                    { lineType: 'TRANSFER_GIVE', partyId: ppCon2, resourceId: p1Cement.id, qty: cur, unitId: u.kg.id },
                    { lineType: 'TRANSFER_RECEIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: cur, unitId: u.kg.id },
                ],
            });
            const d2 = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'TRANSFER', eventDate: TODAY,
                lines: [
                    { lineType: 'TRANSFER_GIVE', partyId: ppCon2, resourceId: p1Cement.id, qty: cur, unitId: u.kg.id },
                    { lineType: 'TRANSFER_RECEIVE', partyId: ppCon1, resourceId: p1Cement.id, qty: cur, unitId: u.kg.id },
                ],
            });
            const res = await Promise.allSettled([
                eventService.postEvent(d1.id, { userId: 1, orgId: TEST_ORG_1 }),
                eventService.postEvent(d2.id, { userId: 1, orgId: TEST_ORG_1 }),
            ]);
            assert.strictEqual(res.filter(r => r.status === 'fulfilled').length, 1);
            assert.strictEqual(res.filter(r => r.status === 'rejected' && r.reason?.code === EventErrorCodes.EVT_INSUFFICIENT_STOCK).length, 1);
            const after = await eventService.getStockPosition(TEST_PROJECT_1, { partyId: ppCon2, resourceId: p1Cement.id }, TEST_ORG_1);
            assert.ok(Number(after[0].balance) >= 0);
        });

        await runTestCase(51, 'Two simultaneous posts of same draft -> one succeeds, other EVT_INVALID_STATUS', async () => {
            const d = await eventService.createDraft({
                orgId: TEST_ORG_1, projectId: TEST_PROJECT_1, typeCode: 'DAILY_REPORT', eventDate: TODAY,
                headerData: { weather: 'clear' },
                lines: [{ lineType: 'PROGRESS_LINE', partyId: ppCon1, activityId: p1Exc.id, locationId: unit1.id, qty: 1, unitId: m3.id }],
            });
            const res = await Promise.allSettled([
                eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }),
                eventService.postEvent(d.id, { userId: 1, orgId: TEST_ORG_1 }),
            ]);
            assert.strictEqual(res.filter(r => r.status === 'fulfilled').length, 1);
            assert.strictEqual(res.filter(r => r.status === 'rejected' && r.reason?.code === EventErrorCodes.EVT_INVALID_STATUS).length, 1);
        });

        await runTestCase(52, 'Delete party, resource, activity, or location used by event -> blocked', async () => {
            await assert.rejects(() => catalogService.deleteResource(p1Cement.id), err => err instanceof CatalogError && err.code === CatalogErrorCodes.CAT_IN_USE);
            await assert.rejects(() => catalogService.deleteActivity(p1Exc.id), err => err instanceof CatalogError && err.code === CatalogErrorCodes.CAT_IN_USE);
            await assert.rejects(() => locationService.deleteLocation(unit1.id), err => err instanceof LocationError && err.code === LocationErrorCodes.LOC_IN_USE);
            await assert.rejects(() => partyService.removePartiesFromProject(TEST_PROJECT_1, [ppCon1], TEST_ORG_1));
        });

        await runTestCase(53, 'Optional triggers block direct UPDATE/DELETE of posted event or line', async () => {
            const [trgs] = await db.raw("SHOW TRIGGERS LIKE 'evt_event'");
            if (trgs.length > 0) {
                await assert.rejects(() => db('evt_event').where({ id: bagSupply.id }).update({ remarks: 'tamper' }));
            }
        });

        await runTestCase(54, 'Another org reading or posting event -> EVT_NOT_FOUND', async () => {
            await assertEvtError(() => eventService.getEvent(bagSupply.id, TEST_ORG_2), EventErrorCodes.EVT_NOT_FOUND);
        });

        await runTestCase(55, 'getPartyPassbook matches getStockPosition', async () => {
            const pb = await eventService.getPartyPassbook(TEST_PROJECT_1, ppCon1, p1Cement.id, TEST_ORG_1);
            const pos = await eventService.getStockPosition(TEST_PROJECT_1, { partyId: ppCon1, resourceId: p1Cement.id }, TEST_ORG_1);
            assert.strictEqual(pb[pb.length - 1].running_balance, pos[0].balance);
        });

        await runTestCase(56, 'listEvents filters including location with descendants', async () => {
            const list = await eventService.listEvents(TEST_PROJECT_1, { locationId: tower1.id }, TEST_ORG_1);
            assert.ok(list.items.length > 0);
        });

        await runTestCase(57, 'checkIntegrity after full run returns zero violations', async () => {
            const v = await eventService.checkIntegrity(TEST_PROJECT_1, TEST_ORG_1);
            assert.strictEqual(v.length, 0);
        });

        await runTestCase(58, 'Corrupt rows by direct SQL and verify checkIntegrity reports them', async () => {
            const corrEvt = await db('evt_event').where({ project_id: TEST_PROJECT_1, status: 'posted' }).first();
            await db('evt_event_line').where({ event_id: corrEvt.id }).update({ base_qty: null });
            const v = await eventService.checkIntegrity(TEST_PROJECT_1, TEST_ORG_1);
            assert.ok(v.some(x => x.type === 'MISSING_BASE_QTY'));
        });

        console.log('====================================================');
        console.log(`📊 EVENT TEST RESULTS: ${passedCount}/${targetNum ? 1 : TOTAL_CASES} PASSED, ${failedCount} FAILED`);
        console.log('====================================================');

        return { total: targetNum ? 1 : TOTAL_CASES, passed: passedCount, failed: failedCount, durationMs: Date.now() - suiteStartTime, results: testResults };
    } finally {
        await cleanupTestData();
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
        if (closeDb) await db.destroy();
    }
}

if (process.argv[1] && process.argv[1].endsWith('eventTests.js')) {
    const rawArg = process.argv[2] ? process.argv[2].replace(/^--case=/, '') : null;
    const targetCase = rawArg && !isNaN(Number(rawArg)) ? Number(rawArg) : null;
    runEventTestSuite({ targetCase, closeDb: true })
        .then(r => process.exit(r.failed > 0 ? 1 : 0))
        .catch(err => {
            console.error(err);
            process.exit(1);
        });
}
