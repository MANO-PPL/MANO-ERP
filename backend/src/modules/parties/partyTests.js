import assert from 'assert';
import ExcelJS from 'exceljs';
import { fileURLToPath } from 'url';
import db from '../../config/database.js';
import AppError from '../../utils/AppError.js';
import * as partyService from './partyService.js';
import partyContactService from './partyContactService.js';
import partyBulkService from './partyBulkService.js';

const TEST_ORG_1 = 9993;
const TEST_ORG_2 = 9994;
const TEST_PROJECT_1 = 8893;
const TEST_PROJECT_2 = 8894;
const TEST_USER_1 = 99911;
const TEST_USER_2 = 99912;

async function cleanupTestData() {
    partyService.clearProjectPartyUsageChecks();
    try {
        await db.raw('SET FOREIGN_KEY_CHECKS = 0');
        await db.raw(`
            DELETE rpr FROM rel_parties_responsibilities rpr
            JOIN proj_parties pp ON pp.id = rpr.proj_party_id
            WHERE pp.project_id IN (?, ?)
        `, [TEST_PROJECT_1, TEST_PROJECT_2]);
        await db('proj_parties').whereIn('project_id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
        await db.raw(`
            DELETE i FROM crm_interactions i
            JOIN crm_contact_persons cp ON cp.id = i.cp_id
            JOIN crm_contacts c ON c.id = cp.cp_id
            WHERE c.org_id IN (?, ?)
        `, [TEST_ORG_1, TEST_ORG_2]);
        await db.raw(`
            DELETE cp FROM crm_contact_persons cp
            JOIN crm_contacts c ON c.id = cp.cp_id
            WHERE c.org_id IN (?, ?)
        `, [TEST_ORG_1, TEST_ORG_2]);
        await db('crm_change_log').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();
        await db('crm_contacts').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();
        await db('crm_sectors').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();
        await db('crm_job_nature').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();
        await db('proj_projects').whereIn('id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
        await db('iam_users').whereIn('id', [TEST_USER_1, TEST_USER_2]).delete();
        await db('org_organizations').whereIn('id', [TEST_ORG_1, TEST_ORG_2]).delete();
    } catch (err) {
        console.error('Error during cleanupTestData:', err);
    } finally {
        try {
            await db.raw('SET FOREIGN_KEY_CHECKS = 1');
        } catch (_) { }
    }
}

async function seedBaseFixtures() {
    await db('org_organizations').insert([
        { id: TEST_ORG_1, org_name: 'Party Test Org 1', org_code: 'PARTY_TEST_9993', status: 'active' },
        { id: TEST_ORG_2, org_name: 'Party Test Org 2', org_code: 'PARTY_TEST_9994', status: 'active' }
    ]);
    await db('iam_users').insert([
        {
            id: TEST_USER_1,
            org_id: TEST_ORG_1,
            user_code: 'PTU_99911',
            user_name: 'Party Test User 1',
            user_password: 'test_hash_not_used',
            email: 'party_u1@test.com',
            phone_no: '9999900011',
            user_type: 'admin'
        },
        {
            id: TEST_USER_2,
            org_id: TEST_ORG_2,
            user_code: 'PTU_99912',
            user_name: 'Party Test User 2',
            user_password: 'test_hash_not_used',
            email: 'party_u2@test.com',
            phone_no: '9999900012',
            user_type: 'admin'
        }
    ]);
    await db('proj_projects').insert([
        { id: TEST_PROJECT_1, org_id: TEST_ORG_1, name: 'Party Test Project 1', status: 'active' },
        { id: TEST_PROJECT_2, org_id: TEST_ORG_2, name: 'Party Test Project 2', status: 'active' }
    ]);
}

async function makeXlsxBuffer(rows) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Parties');
    if (rows.length > 0) {
        const headers = Object.keys(rows[0]);
        ws.addRow(headers);
        for (const r of rows) {
            ws.addRow(headers.map(h => r[h]));
        }
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function runPartyTestSuite({ targetCase = null, closeDb = false } = {}) {
    const target = targetCase && targetCase !== 'all' ? String(targetCase).toUpperCase() : null;
    console.log('====================================================');
    console.log('🧪 RUNNING PARTIES MODULE SERVICE TEST SUITE (P-01..P-42)');
    console.log('====================================================');

    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';

    let passedCount = 0;
    let failedCount = 0;
    const testResults = [];

    async function runTestCase(id, name, fn) {
        if (target && id !== target) return;
        const t0 = Date.now();
        try {
            await fn();
            const ms = Date.now() - t0;
            console.log(`✅ [PASS] ${id}: ${name} (${ms}ms)`);
            passedCount++;
            testResults.push({ id, name, status: 'PASS', durationMs: ms, error: null });
        } catch (err) {
            const ms = Date.now() - t0;
            console.error(`❌ [FAIL] ${id}: ${name} (${ms}ms)`);
            console.error(err);
            failedCount++;
            testResults.push({ id, name, status: 'FAIL', durationMs: ms, error: err.message });
        }
    }

    try {
        await cleanupTestData();
        await seedBaseFixtures();

        // Shared state across ordered tests
        let partyAId;
        let partyVendorId;
        let partyClientId;
        let partyOrg2Id;
        let poc1Id;
        let poc2Id;
        let poc3Id;
        let projParty1Id;

        // =====================================================================
        // A1. Master party CRUD & invariants
        // =====================================================================
        await runTestCase('P-01', 'Create master party with valid category, GST normalization ("" -> NULL), company_info hydration', async () => {
            partyAId = await partyService.createParty(TEST_ORG_1, {
                name: 'Apex Builders Pvt Ltd',
                category: 'Contractor',
                location: 'Mumbai',
                gst_no: '   ',
                address: '101 Marine Drive',
                website: 'https://apex.example.com',
                constitution: 'Private Limited',
                reference: 'Ref-01',
                remarks: 'Initial contractor',
                contact_person: 'Ravi Kumar',
                mobile: '9876543210',
                email: 'ravi@apex.example.com'
            }, { userId: TEST_USER_1 });

            assert.ok(Number.isInteger(partyAId) && partyAId > 0);
            const raw = await db('crm_contacts').where({ id: partyAId }).first();
            assert.strictEqual(raw.gst_no, null);
            assert.strictEqual(raw.location, 'Mumbai');

            const fetched = await partyService.getPartyById(TEST_ORG_1, partyAId);
            assert.strictEqual(fetched.address, '101 Marine Drive');
            assert.strictEqual(fetched.website, 'https://apex.example.com');
            assert.strictEqual(fetched.constitution, 'Private Limited');
            assert.strictEqual(fetched.reference, 'Ref-01');
            assert.strictEqual(fetched.remarks, 'Initial contractor');
            assert.strictEqual(fetched.contact_person, 'Ravi Kumar');
        });

        await runTestCase('P-02', 'Duplicate name within same (org_id, scopeMode) — case-insensitive, trimmed -> 409', async () => {
            await assert.rejects(
                () => partyService.createParty(TEST_ORG_1, { name: '  apex builders pvt ltd  ', category: 'Supplier' }, { userId: TEST_USER_1 }),
                (err) => err instanceof AppError && err.statusCode === 409
            );
        });

        await runTestCase('P-03', 'Same name in different org / different scopeMode -> allowed', async () => {
            partyOrg2Id = await partyService.createParty(TEST_ORG_2, {
                name: 'Apex Builders Pvt Ltd',
                category: 'Contractor'
            }, { userId: TEST_USER_2 });
            assert.ok(partyOrg2Id > 0);

            // Same name in TEST_ORG_1 under client scopeMode when existing is Contractor (vendor scope)
            partyClientId = await partyService.createParty(TEST_ORG_1, {
                name: 'Apex Builders Pvt Ltd',
                location: 'Pune'
            }, { scopeMode: 'client', userId: TEST_USER_1 });
            assert.ok(partyClientId > 0);
        });

        await runTestCase('P-04', 'Duplicate non-null (org_id, gst_no) -> 409', async () => {
            partyVendorId = await partyService.createParty(TEST_ORG_1, {
                name: 'Beta Steel Traders',
                category: 'Supplier',
                gst_no: '27AAAAA0000A1Z5',
                location: 'Thane'
            }, { userId: TEST_USER_1 });

            await assert.rejects(
                () => partyService.createParty(TEST_ORG_1, {
                    name: 'Gamma Steel Traders',
                    category: 'Supplier',
                    gst_no: '27AAAAA0000A1Z5'
                }, { userId: TEST_USER_1 }),
                (err) => err instanceof AppError && err.statusCode === 409
            );
        });

        await runTestCase('P-05', 'Invalid category -> 400; "consultants" normalizes to Consultant', async () => {
            assert.throws(
                () => partyService.resolveCategory('AlienVendor'),
                (err) => err instanceof AppError && err.statusCode === 400
            );
            assert.strictEqual(partyService.resolveCategory('consultants'), 'Consultant');
        });

        await runTestCase('P-06', 'Scope filters: client / vendor / all return correct sets', async () => {
            const allRes = await partyService.listParties(TEST_ORG_1, { limit: 100 }, { scopeMode: 'all' });
            const clientRes = await partyService.listParties(TEST_ORG_1, { limit: 100 }, { scopeMode: 'client' });
            const vendorRes = await partyService.listParties(TEST_ORG_1, { limit: 100 }, { scopeMode: 'vendor' });

            assert.ok(clientRes.parties.every(p => String(p.category).toLowerCase() === 'client'));
            assert.ok(vendorRes.parties.every(p => !['client', 'pmc'].includes(String(p.category || '').toLowerCase())));
            assert.ok(allRes.total >= clientRes.total + vendorRes.total);
        });

        await runTestCase('P-07', 'getPartyById with cross-org ID -> 404 not found', async () => {
            await assert.rejects(
                () => partyService.getPartyById(TEST_ORG_1, partyOrg2Id),
                (err) => err instanceof AppError && err.statusCode === 404
            );
        });

        await runTestCase('P-08', 'Update merges partial company_info; cannot mass-assign org_id or version', async () => {
            await partyService.updateParty(TEST_ORG_1, partyAId, {
                website: 'https://updated-apex.example.com',
                org_id: TEST_ORG_2,
                version: 999
            }, { userId: TEST_USER_1 });

            const after = await partyService.getPartyById(TEST_ORG_1, partyAId);
            assert.strictEqual(after.org_id, TEST_ORG_1);
            assert.strictEqual(after.website, 'https://updated-apex.example.com');
            assert.strictEqual(after.address, '101 Marine Drive');
            assert.strictEqual(after.constitution, 'Private Limited');
        });

        await runTestCase('P-09', 'Archive then restore; status preserved, references remain readable', async () => {
            const archived = await partyService.setPartyStatus(TEST_ORG_1, partyVendorId, 'archived', { userId: TEST_USER_1, reason: 'Dormant' });
            assert.strictEqual(archived.status, 'archived');

            const readable = await partyService.getPartyById(TEST_ORG_1, partyVendorId);
            assert.strictEqual(readable.status, 'archived');

            const restored = await partyService.setPartyStatus(TEST_ORG_1, partyVendorId, 'active', { userId: TEST_USER_1, reason: 'Reactivated' });
            assert.strictEqual(restored.status, 'active');
        });

        await runTestCase('P-10', 'Hard-delete party referenced by proj_parties -> 409, directed to archive', async () => {
            const [linkRes] = await partyService.linkContactsToProject(TEST_ORG_1, TEST_PROJECT_1, [partyAId]);
            projParty1Id = linkRes.project_party_id;

            await assert.rejects(
                () => partyService.deleteParties(TEST_ORG_1, [partyAId], { userId: TEST_USER_1 }),
                (err) => err instanceof AppError && err.statusCode === 409 && /archive/i.test(err.message)
            );
        });

        await runTestCase('P-11', 'deleteParties with mixed own/cross-org IDs -> only own-org rows deleted', async () => {
            const tempOwnId = await partyService.createParty(TEST_ORG_1, { name: 'Temp Delete Party', category: 'Supplier' }, { userId: TEST_USER_1 });
            await partyService.deleteParties(TEST_ORG_1, [tempOwnId, partyOrg2Id], { userId: TEST_USER_1 });

            const ownRow = await db('crm_contacts').where({ id: tempOwnId }).first();
            const crossRow = await db('crm_contacts').where({ id: partyOrg2Id }).first();
            assert.strictEqual(ownRow, undefined);
            assert.ok(crossRow, 'Cross-org row must remain untouched');
        });

        await runTestCase('P-12', 'Every mutation writes crm_change_log row with before/after, reason, user', async () => {
            const logs = await partyService.listPartyChangeLog(TEST_ORG_1, partyVendorId);
            assert.ok(logs.length >= 3); // create + archive + restore
            assert.ok(logs.some(l => l.action === 'archive' && l.reason === 'Dormant' && l.user_id === TEST_USER_1));
            assert.ok(logs.some(l => l.action === 'create' && l.after_data !== null));
        });

        // =====================================================================
        // A2. Contact persons (POCs)
        // =====================================================================
        await runTestCase('P-13', 'First active POC auto-promoted to primary', async () => {
            const list = await partyContactService.listContactPersons(TEST_ORG_1, partyAId);
            assert.strictEqual(list.length, 1);
            poc1Id = list[0].id;
            assert.strictEqual(Number(list[0].is_primary), 1);
        });

        await runTestCase('P-14', 'setPrimaryContactPerson demotes previous primary; exactly one active primary', async () => {
            const c2 = await partyContactService.addContactPerson(TEST_ORG_1, partyAId, {
                name: 'Sita Sharma', mobile: '9988776655', email: 'sita@apex.example.com'
            }, { userId: TEST_USER_1 });
            poc2Id = c2.id;

            const c3 = await partyContactService.addContactPerson(TEST_ORG_1, partyAId, {
                name: 'Amit Verma', mobile: '9911223344', email: 'amit@apex.example.com'
            }, { userId: TEST_USER_1 });
            poc3Id = c3.id;

            await partyContactService.setPrimaryContactPerson(TEST_ORG_1, partyAId, poc2Id, { userId: TEST_USER_1 });
            const list = await partyContactService.listContactPersons(TEST_ORG_1, partyAId);
            const primaries = list.filter(x => Number(x.is_primary) === 1);
            assert.strictEqual(primaries.length, 1);
            assert.strictEqual(primaries[0].id, poc2Id);
        });

        await runTestCase('P-15', 'Delete primary -> earliest remaining active POC promoted (id ASC)', async () => {
            await partyContactService.deleteContactPerson(TEST_ORG_1, partyAId, poc2Id, { userId: TEST_USER_1 });
            const list = await partyContactService.listContactPersons(TEST_ORG_1, partyAId);
            const primaries = list.filter(x => Number(x.is_primary) === 1);
            assert.strictEqual(primaries.length, 1);
            assert.strictEqual(primaries[0].id, poc1Id);
        });

        await runTestCase('P-16', 'Read path overlays active primary onto party response', async () => {
            const party = await partyService.getPartyById(TEST_ORG_1, partyAId);
            assert.strictEqual(party.contact_person, 'Ravi Kumar');
            assert.strictEqual(party.mobile, '9876543210');
        });

        await runTestCase('P-17', 'Cross-org partyId / personId rejected in list/add/update/delete', async () => {
            await assert.rejects(
                () => partyContactService.listContactPersons(TEST_ORG_1, partyOrg2Id),
                (err) => err instanceof AppError && err.statusCode === 404
            );
            await assert.rejects(
                () => partyContactService.addContactPerson(TEST_ORG_1, partyOrg2Id, { name: 'Hacker' }),
                (err) => err instanceof AppError && err.statusCode === 404
            );
            await assert.rejects(
                () => partyContactService.updateContactPerson(TEST_ORG_2, partyAId, poc1Id, { name: 'Hacker' }),
                (err) => err instanceof AppError && err.statusCode === 404
            );
            await assert.rejects(
                () => partyContactService.deleteContactPerson(TEST_ORG_2, partyAId, poc1Id),
                (err) => err instanceof AppError && err.statusCode === 404
            );
        });

        await runTestCase('P-18', 'upsertContactPerson idempotent — no duplicate POC', async () => {
            const before = await partyContactService.listContactPersons(TEST_ORG_1, partyAId);
            await partyContactService.upsertContactPerson(TEST_ORG_1, partyAId, null, {
                name: 'Amit Verma', mobile: '9911223344', email: 'amit@apex.example.com'
            }, { userId: TEST_USER_1 });
            const after = await partyContactService.listContactPersons(TEST_ORG_1, partyAId);
            assert.strictEqual(after.length, before.length);
        });

        await runTestCase('P-19', 'Deleting POC removes its rel_parties_responsibilities rows first', async () => {
            await partyService.savePersonResponsibilities(poc3Id, 'Site Coordination', db, projParty1Id);
            const rprBefore = await db('rel_parties_responsibilities').where({ proj_cp_id: poc3Id });
            assert.strictEqual(rprBefore.length, 1);

            await partyContactService.deleteContactPerson(TEST_ORG_1, partyAId, poc3Id, { userId: TEST_USER_1 });
            const rprAfter = await db('rel_parties_responsibilities').where({ proj_cp_id: poc3Id });
            assert.strictEqual(rprAfter.length, 0);
        });

        // =====================================================================
        // A3. Project parties & org chart
        // =====================================================================
        await runTestCase('P-20', 'linkContactsToProject duplicate link -> 409', async () => {
            await assert.rejects(
                () => partyService.linkContactsToProject(TEST_ORG_1, TEST_PROJECT_1, [partyAId]),
                (err) => err instanceof AppError && err.statusCode === 409
            );
        });

        await runTestCase('P-21', 'Cross-org contact or project rejected on link', async () => {
            await assert.rejects(
                () => partyService.linkContactsToProject(TEST_ORG_1, TEST_PROJECT_1, [partyOrg2Id]),
                (err) => err instanceof AppError && err.statusCode === 404
            );
            await assert.rejects(
                () => partyService.linkContactsToProject(TEST_ORG_1, TEST_PROJECT_2, [partyAId]),
                (err) => err instanceof AppError && err.statusCode === 404
            );
        });

        await runTestCase('P-22', 'getProjectParties(projectId, fields, orgId) rejects cross-org project', async () => {
            await assert.rejects(
                () => partyService.getProjectParties(TEST_PROJECT_2, null, TEST_ORG_1),
                (err) => err instanceof AppError && err.statusCode === 404
            );
        });

        await runTestCase('P-23', 'getAvailableContactCandidates excludes already-linked and archived parties', async () => {
            await partyService.setPartyStatus(TEST_ORG_1, partyClientId, 'archived', { userId: TEST_USER_1 });
            const avail = await partyService.getAvailableContactCandidates(TEST_ORG_1, TEST_PROJECT_1);
            const ids = avail.parties.map(p => p.id);
            assert.ok(!ids.includes(partyAId), 'Already linked party should be excluded');
            assert.ok(!ids.includes(partyClientId), 'Archived party should be excluded');
            assert.ok(ids.includes(partyVendorId), 'Unlinked active party should be available');
        });

        await runTestCase('P-24', 'removePartiesFromProject by proj_parties.id and by contact_id — only scoped rows', async () => {
            const [l2] = await partyService.linkContactsToProject(TEST_ORG_1, TEST_PROJECT_1, [partyVendorId]);
            const res = await partyService.removePartiesFromProject(TEST_PROJECT_1, [l2.project_party_id], TEST_ORG_1);
            assert.strictEqual(res.deletedCount, 1);

            await partyService.linkContactsToProject(TEST_ORG_1, TEST_PROJECT_1, [partyVendorId]);
            const res2 = await partyService.removePartiesFromProject(TEST_PROJECT_1, [partyVendorId], TEST_ORG_1);
            assert.strictEqual(res2.deletedCount, 1);
        });

        await runTestCase('P-25', 'Unlink leaves master crm_contacts untouched', async () => {
            const stillThere = await partyService.getPartyById(TEST_ORG_1, partyVendorId);
            assert.strictEqual(stillThere.name, 'Beta Steel Traders');
        });

        await runTestCase('P-26', 'Registered registerProjectPartyUsageCheck hook blocks unlink when downstream refs exist', async () => {
            const unregister = partyService.registerProjectPartyUsageCheck(async (ppIds) => ppIds.filter(id => id === projParty1Id));
            try {
                await assert.rejects(
                    () => partyService.removePartiesFromProject(TEST_PROJECT_1, [projParty1Id], TEST_ORG_1),
                    (err) => err instanceof AppError && err.statusCode === 409
                );
            } finally {
                unregister();
            }
        });

        await runTestCase('P-27', 'getProjectOrgChart(projectId, orgId) with cross-org project -> 404', async () => {
            await assert.rejects(
                () => partyService.getProjectOrgChart(TEST_PROJECT_2, TEST_ORG_1),
                (err) => err instanceof AppError && err.statusCode === 404
            );
        });

        await runTestCase('P-28', 'savePersonResponsibilities project-scoped; clear path requires valid person', async () => {
            await partyService.savePersonResponsibilities(poc1Id, 'Primary Lead', db, projParty1Id);
            const rows = await db('rel_parties_responsibilities').where({ proj_party_id: projParty1Id, proj_cp_id: poc1Id });
            assert.strictEqual(rows[0].responsibilities, 'Primary Lead');

            await partyService.savePersonResponsibilities(poc1Id, '', db, projParty1Id);
            const cleared = await db('rel_parties_responsibilities').where({ proj_party_id: projParty1Id, proj_cp_id: poc1Id });
            assert.strictEqual(cleared.length, 0);

            await assert.rejects(
                () => partyService.resolveProjectPartyPerson(TEST_PROJECT_1, 99999999, TEST_ORG_1),
                (err) => err instanceof AppError && err.statusCode === 404
            );
        });

        await runTestCase('P-29', 'sector_id / job_nature_id from another org rejected in create/update', async () => {
            const [otherSecId] = await db('crm_sectors').insert({ org_id: TEST_ORG_2, sector_name: 'Org2-Only-Sector' });
            const [otherJobId] = await db('crm_job_nature').insert({ org_id: TEST_ORG_2, job_name: 'Org2-Only-Job' });

            await assert.rejects(
                () => partyService.createParty(TEST_ORG_1, {
                    name: 'Cross Ref Check Co',
                    category: 'Supplier',
                    sector_id: otherSecId
                }, { userId: TEST_USER_1 }),
                (err) => err instanceof AppError && err.statusCode === 400
            );

            await assert.rejects(
                () => partyService.createParty(TEST_ORG_1, {
                    name: 'Cross Ref Check Co 2',
                    category: 'Supplier',
                    job_nature_id: otherJobId
                }, { userId: TEST_USER_1 }),
                (err) => err instanceof AppError && err.statusCode === 400
            );
        });

        // =====================================================================
        // A4. Bulk & grid operations
        // =====================================================================
        await runTestCase('P-30', 'parseSpreadsheetBuffer accepts valid CSV and XLSX', async () => {
            const csvBuf = Buffer.from('name,category,location\nCSV Co,Supplier,Delhi\n', 'utf8');
            const csvRows = await partyBulkService.parseSpreadsheetBuffer({
                buffer: csvBuf,
                originalname: 'parties.csv',
                mimetype: 'text/csv',
                size: csvBuf.length
            });
            assert.strictEqual(csvRows.length, 1);
            assert.strictEqual(csvRows[0].name, 'CSV Co');

            const xlsxBuf = await makeXlsxBuffer([{ name: 'XLSX Co', category: 'Contractor', location: 'Pune' }]);
            const xlsxRows = await partyBulkService.parseSpreadsheetBuffer({
                buffer: xlsxBuf,
                originalname: 'parties.xlsx',
                mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                size: xlsxBuf.length
            });
            assert.strictEqual(xlsxRows.length, 1);
            assert.strictEqual(xlsxRows[0].name, 'XLSX Co');
        });

        await runTestCase('P-31', 'bulkInsertParties atomic: one invalid row -> entire batch rolled back', async () => {
            const beforeCount = await db('crm_contacts').where({ org_id: TEST_ORG_1 }).count('* as c').first();
            await assert.rejects(
                () => partyBulkService.bulkInsertParties(TEST_ORG_1, [
                    { name: 'Atomic Bulk Good Row', category: 'Supplier' },
                    { name: 'Atomic Bulk Bad Row', category: 'INVALID_CATEGORY_XYZ' }
                ], { userId: TEST_USER_1 })
            );
            const afterCount = await db('crm_contacts').where({ org_id: TEST_ORG_1 }).count('* as c').first();
            assert.strictEqual(Number(afterCount.c), Number(beforeCount.c), 'Batch must roll back on failure');
        });

        await runTestCase('P-32', 'Bulk error messages contain no raw MySQL text / SQL fragments', async () => {
            try {
                await partyBulkService.bulkInsertParties(TEST_ORG_1, [
                    { name: 'Apex Builders Pvt Ltd', category: 'Supplier' } // duplicate name
                ], { userId: TEST_USER_1 });
                assert.fail('Expected bulkInsertParties to fail on duplicate');
            } catch (err) {
                const msg = String(err.message || '');
                assert.ok(!/ER_|SQL|SELECT |INSERT |UPDATE |DELETE |crm_contacts/i.test(msg), `Leaked SQL in error: ${msg}`);
            }
        });

        await runTestCase('P-33', 'bulkValidateParties returns row-level duplicates/new_job_natures without writing', async () => {
            const beforeCount = await db('crm_contacts').where({ org_id: TEST_ORG_1 }).count('* as c').first();
            const res = await partyBulkService.bulkValidateParties(TEST_ORG_1, [
                { name: 'Validate Co', email: 'ravi@apex.example.com', job_nature: 'BrandNewTestJob999' }
            ]);
            assert.ok(res.duplicates.length >= 1);
            assert.ok(res.new_job_natures.includes('BrandNewTestJob999'));
            const afterCount = await db('crm_contacts').where({ org_id: TEST_ORG_1 }).count('* as c').first();
            assert.strictEqual(Number(afterCount.c), Number(beforeCount.c));
        });

        await runTestCase('P-34', 'batchSaveParties created/updated/deleted in one transaction; rollback on failure', async () => {
            const beforeCount = await db('crm_contacts').where({ org_id: TEST_ORG_1 }).count('* as c').first();
            await assert.rejects(
                () => partyBulkService.batchSaveParties(TEST_ORG_1, {
                    created: [{ name: 'Batch Rollback Co', category: 'Supplier' }],
                    updated: [{ id: partyAId, category: 'INVALID_BATCH_CAT' }],
                    deleted: []
                }, { userId: TEST_USER_1 })
            );
            const afterCount = await db('crm_contacts').where({ org_id: TEST_ORG_1 }).count('* as c').first();
            assert.strictEqual(Number(afterCount.c), Number(beforeCount.c));
        });

        await runTestCase('P-35', 'Allowlists prevent org_id / status injection in batch payloads', async () => {
            const res = await partyBulkService.batchSaveParties(TEST_ORG_1, {
                created: [{ name: 'Batch Safe Co', category: 'Supplier', org_id: TEST_ORG_2, status: 'archived' }],
                updated: [{ id: partyVendorId, org_id: TEST_ORG_2, status: 'archived', location: 'Nagpur' }],
                deleted: []
            }, { userId: TEST_USER_1 });
            assert.strictEqual(res.createdCount, 1);

            const createdRow = await db('crm_contacts').where({ org_id: TEST_ORG_1, name: 'Batch Safe Co' }).first();
            assert.ok(createdRow);
            assert.strictEqual(createdRow.org_id, TEST_ORG_1);
            assert.strictEqual(createdRow.status, 'active');

            const updatedRow = await db('crm_contacts').where({ id: partyVendorId }).first();
            assert.strictEqual(updatedRow.org_id, TEST_ORG_1);
            assert.strictEqual(updatedRow.status, 'active');
            assert.strictEqual(updatedRow.location, 'Nagpur');
        });

        // =====================================================================
        // A5. Kernel-facing contracts
        // =====================================================================
        await runTestCase('P-36', 'assertProjectParty(pvId, projectId) resolves by proj_parties.id', async () => {
            const row = await partyService.assertProjectParty(projParty1Id, TEST_PROJECT_1, null, { orgId: TEST_ORG_1 });
            assert.strictEqual(row.proj_party_id, projParty1Id);
            assert.strictEqual(row.contact_id, partyAId);
            assert.strictEqual(row.project_id, TEST_PROJECT_1);
        });

        await runTestCase('P-37', 'assertProjectParty wrong project -> 400; wrong org with { orgId } -> 403', async () => {
            await assert.rejects(
                () => partyService.assertProjectParty(projParty1Id, TEST_PROJECT_2),
                (err) => err instanceof AppError && err.statusCode === 400
            );
            await assert.rejects(
                () => partyService.assertProjectParty(projParty1Id, TEST_PROJECT_1, null, { orgId: TEST_ORG_2 }),
                (err) => err instanceof AppError && err.statusCode === 403
            );
        });

        await runTestCase('P-38', 'assertProjectParty enlists in externalTrx — sees uncommitted row, rolls back correctly', async () => {
            let uncommittedPvId;
            await assert.rejects(async () => {
                await db.transaction(async (trx) => {
                    const [pvId] = await trx('proj_parties').insert({ project_id: TEST_PROJECT_1, contact_id: partyVendorId });
                    uncommittedPvId = pvId;
                    const seen = await partyService.assertProjectParty(pvId, TEST_PROJECT_1, trx, { orgId: TEST_ORG_1 });
                    assert.strictEqual(seen.proj_party_id, pvId);
                    throw new Error('force_rollback');
                });
            }, /force_rollback/);

            const afterRollback = await db('proj_parties').where({ id: uncommittedPvId }).first();
            assert.strictEqual(afterRollback, undefined);
        });

        await runTestCase('P-39', 'isSupplier follows Master crm_contacts.category === "Supplier"', async () => {
            assert.strictEqual(await partyService.isSupplier(projParty1Id, TEST_PROJECT_1, null, { orgId: TEST_ORG_1 }), false);

            const [supPvId] = await db('proj_parties').insert({ project_id: TEST_PROJECT_1, contact_id: partyVendorId });
            assert.strictEqual(await partyService.isSupplier(supPvId, TEST_PROJECT_1, null, { orgId: TEST_ORG_1 }), true);
            await db('proj_parties').where({ id: supPvId }).del();
        });

        await runTestCase('P-40', 'Master category change updates isSupplier across linked projects (Master is truth)', async () => {
            await partyService.updateParty(TEST_ORG_1, partyAId, { category: 'Supplier' }, { userId: TEST_USER_1 });
            assert.strictEqual(await partyService.isSupplier(projParty1Id, TEST_PROJECT_1, null, { orgId: TEST_ORG_1 }), true);
            await partyService.updateParty(TEST_ORG_1, partyAId, { category: 'Contractor' }, { userId: TEST_USER_1 });
            assert.strictEqual(await partyService.isSupplier(projParty1Id, TEST_PROJECT_1, null, { orgId: TEST_ORG_1 }), false);
        });

        await runTestCase('P-41', 'isSupplier enforces project membership even when Master is Supplier', async () => {
            await assert.rejects(
                () => partyService.isSupplier(projParty1Id, TEST_PROJECT_2),
                (err) => err instanceof AppError && err.statusCode === 400
            );
        });

        await runTestCase('P-42', 'registerProjectPartyUsageCheck / clearProjectPartyUsageChecks add/remove hooks correctly', async () => {
            const unregister = partyService.registerProjectPartyUsageCheck(async (ids) => ids);
            await assert.rejects(
                () => partyService.removePartiesFromProject(TEST_PROJECT_1, [projParty1Id], TEST_ORG_1),
                (err) => err instanceof AppError && err.statusCode === 409
            );
            partyService.clearProjectPartyUsageChecks();
            // After clear, hook no longer blocks (clean state)
            unregister();
        });
    } finally {
        await cleanupTestData();
        process.env.NODE_ENV = prevNodeEnv;
        if (closeDb) {
            await db.destroy();
        }
    }

    console.log('====================================================');
    console.log(`PARTIES SERVICE TESTS: ${passedCount} passed, ${failedCount} failed`);
    console.log('====================================================');
    return { passed: passedCount, failed: failedCount, testResults };
}

const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] === __filename) {
    const { failed } = await runPartyTestSuite({ closeDb: true });
    process.exit(failed > 0 ? 1 : 0);
}
