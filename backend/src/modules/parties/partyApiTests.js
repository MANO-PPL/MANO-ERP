import assert from 'assert';
import http from 'http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { fileURLToPath } from 'url';
import db from '../../config/database.js';
import partyRoutes from './partyRoutes.js';
import projectRoutes from '../projects/projectRoutes.js';
import * as partyService from './partyService.js';
import partyContactService from './partyContactService.js';
import errorHandler from '../../middleware/errorHandler.js';

const TEST_ORG_1 = 9995;
const TEST_ORG_2 = 9996;
const TEST_PROJECT_1 = 8895;
const TEST_PROJECT_2 = 8896;

const USERS = {
    adminOrg1: { id: 99921, org_id: TEST_ORG_1, code: 'PA_99921', name: 'Party Admin 1', email: 'pa1@test.com', user_type: 'admin', system_permissions: null },
    readOnlyEmp: { id: 99922, org_id: TEST_ORG_1, code: 'PC_99922', name: 'Party ReadOnly Emp', email: 'pc1@test.com', user_type: 'employee', system_permissions: JSON.stringify({ clients: 'view' }) },
    empUnassigned: { id: 99923, org_id: TEST_ORG_1, code: 'PE_99923', name: 'Party Emp Unassigned', email: 'pe1@test.com', user_type: 'employee', system_permissions: JSON.stringify({}) },
    adminOrg2: { id: 99924, org_id: TEST_ORG_2, code: 'PA_99924', name: 'Party Admin 2', email: 'pa2@test.com', user_type: 'admin', system_permissions: null }
};

let server;
let serverOrigin;

function signToken(user) {
    const secret = process.env.JWT_SECRET || 'party_test_jwt_secret';
    process.env.JWT_SECRET = secret;
    return jwt.sign({ id: user.id, org_id: user.org_id, user_type: user.user_type }, secret, { expiresIn: '1h' });
}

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
        await db('proj_members').whereIn('project_id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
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
        await db('proj_projects').whereIn('id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
        await db('iam_users').whereIn('id', Object.values(USERS).map(u => u.id)).delete();
        await db('org_organizations').whereIn('id', [TEST_ORG_1, TEST_ORG_2]).delete();
    } catch (err) {
        console.error('Error during cleanupTestData:', err);
    } finally {
        try {
            await db.raw('SET FOREIGN_KEY_CHECKS = 1');
        } catch (_) { }
    }
}

async function seedFixtures() {
    await db('org_organizations').insert([
        { id: TEST_ORG_1, org_name: 'Party API Org 1', org_code: 'PARTY_API_9995', status: 'active' },
        { id: TEST_ORG_2, org_name: 'Party API Org 2', org_code: 'PARTY_API_9996', status: 'active' }
    ]);
    await db('iam_users').insert(
        Object.values(USERS).map((u, idx) => ({
            id: u.id,
            org_id: u.org_id,
            user_code: u.code,
            user_name: u.name,
            user_password: 'test_hash_not_used',
            email: u.email,
            phone_no: `99999002${idx}`,
            user_type: u.user_type,
            system_permissions: u.system_permissions
        }))
    );
    await db('proj_projects').insert([
        { id: TEST_PROJECT_1, org_id: TEST_ORG_1, name: 'Party API Project 1', status: 'active' },
        { id: TEST_PROJECT_2, org_id: TEST_ORG_2, name: 'Party API Project 2', status: 'active' }
    ]);
}

async function startServer() {
    return new Promise((resolve) => {
        const app = express();
        app.use(express.json());
        app.use('/api/parties', partyRoutes);
        app.use('/api/projects', projectRoutes);
        app.use(errorHandler);

        server = http.createServer(app);
        server.listen(0, '127.0.0.1', () => {
            const port = server.address().port;
            serverOrigin = `http://127.0.0.1:${port}`;
            resolve();
        });
    });
}

async function stopServer() {
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
}

async function api(method, path, { user = USERS.adminOrg1, token = undefined, body = null, query = null, headers: extraHeaders = {} } = {}) {
    let url = `${serverOrigin}${path}`;
    if (query) {
        const sp = new URLSearchParams();
        for (const [k, v] of Object.entries(query)) {
            if (v !== undefined && v !== null) sp.append(k, String(v));
        }
        const qs = sp.toString();
        if (qs) url += `?${qs}`;
    }

    const headers = { ...extraHeaders };
    const resolvedToken = token !== undefined ? token : (user ? signToken(user) : null);
    if (resolvedToken) {
        headers.authorization = `Bearer ${resolvedToken}`;
    }

    const options = { method, headers };
    if (body instanceof FormData) {
        options.body = body;
    } else if (body && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) {
        headers['content-type'] = 'application/json';
        options.body = JSON.stringify(body);
    }

    const res = await fetch(url, options);
    let json = null;
    try {
        json = await res.json();
    } catch (_) { }
    return { status: res.status, headers: res.headers, body: json };
}

export async function runPartyApiTestSuite({ closeDb = false } = {}) {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevTestAuth = process.env.ENABLE_TEST_AUTH;
    const prevJwtSecret = process.env.JWT_SECRET;
    process.env.NODE_ENV = 'test';
    process.env.ENABLE_TEST_AUTH = 'false';
    if (!process.env.JWT_SECRET) process.env.JWT_SECRET = 'party_test_jwt_secret';

    console.log('====================================================');
    console.log('🧪 RUNNING PARTIES MODULE HTTP SECURITY TEST SUITE (A-01..A-14)');
    console.log('====================================================');

    let passedCount = 0;
    let failedCount = 0;

    async function test(name, fn) {
        const t0 = Date.now();
        try {
            await fn();
            console.log(`✅ [PASS] ${name} (${Date.now() - t0}ms)`);
            passedCount++;
        } catch (err) {
            console.error(`❌ [FAIL] ${name} (${Date.now() - t0}ms)`);
            console.error(err);
            failedCount++;
        }
    }

    try {
        await cleanupTestData();
        await seedFixtures();
        await startServer();

        const org1PartyId = await partyService.createParty(TEST_ORG_1, {
            name: 'API Security Party Org1',
            category: 'Supplier',
            contact_person: 'Org1 POC',
            mobile: '9000000001'
        }, { userId: USERS.adminOrg1.id });
        const org1Pocs = await partyContactService.listContactPersons(TEST_ORG_1, org1PartyId);
        const org1PocId = org1Pocs[0].id;

        const org2PartyId = await partyService.createParty(TEST_ORG_2, {
            name: 'API Security Party Org2',
            category: 'Contractor',
            contact_person: 'Org2 POC',
            mobile: '9000000002'
        }, { userId: USERS.adminOrg2.id });
        const org2Pocs = await partyContactService.listContactPersons(TEST_ORG_2, org2PartyId);
        const org2PocId = org2Pocs[0].id;

        const [{ project_party_id: proj1PartyId }] = await partyService.linkContactsToProject(TEST_ORG_1, TEST_PROJECT_1, [org1PartyId]);
        await partyService.linkContactsToProject(TEST_ORG_2, TEST_PROJECT_2, [org2PartyId]);

        await test('A-01: Missing or invalid JWT / invalid payload returns 401', async () => {
            const noAuth = await api('GET', '/api/parties', { user: null, token: null });
            assert.strictEqual(noAuth.status, 401);

            const badJwt = await api('GET', '/api/parties', { user: null, token: 'invalid.jwt.token' });
            assert.strictEqual(badJwt.status, 401);

            const missingIdToken = jwt.sign({ org_id: null }, process.env.JWT_SECRET);
            const noIdRes = await api('GET', '/api/parties', { user: null, token: missingIdToken });
            assert.strictEqual(noIdRes.status, 401);
        });

        await test('A-02: orgId in body/query is ignored — scoped to req.user.org_id', async () => {
            const createRes = await api('POST', '/api/parties', {
                user: USERS.adminOrg1,
                query: { org_id: TEST_ORG_2, orgId: TEST_ORG_2 },
                body: { name: 'Scoped Create Party', category: 'Supplier', org_id: TEST_ORG_2, orgId: TEST_ORG_2 }
            });
            assert.strictEqual(createRes.status, 201);
            const row = await db('crm_contacts').where({ id: createRes.body.id }).first();
            assert.strictEqual(row.org_id, TEST_ORG_1);

            const listRes = await api('GET', '/api/parties', {
                user: USERS.adminOrg1,
                query: { org_id: TEST_ORG_2, limit: 100 }
            });
            assert.strictEqual(listRes.status, 200);
            assert.ok(listRes.body.parties.every(p => p.org_id === TEST_ORG_1));
        });

        await test('A-03: Cross-org party ID on GET / PATCH / DELETE / changelog returns 404', async () => {
            assert.strictEqual((await api('GET', `/api/parties/${org2PartyId}`, { user: USERS.adminOrg1 })).status, 404);
            assert.strictEqual((await api('PATCH', `/api/parties/${org2PartyId}`, { user: USERS.adminOrg1, body: { location: 'X' } })).status, 404);
            assert.strictEqual((await api('DELETE', `/api/parties/${org2PartyId}`, { user: USERS.adminOrg1 })).status, 404);
            assert.strictEqual((await api('GET', `/api/parties/${org2PartyId}/changelog`, { user: USERS.adminOrg1 })).status, 404);
        });

        await test('A-04: Cross-org POC ID on contacts CRUD returns 404', async () => {
            assert.strictEqual((await api('GET', `/api/parties/${org2PartyId}/contacts`, { user: USERS.adminOrg1 })).status, 404);
            assert.strictEqual((await api('POST', `/api/parties/${org2PartyId}/contacts`, { user: USERS.adminOrg1, body: { name: 'X' } })).status, 404);
            assert.strictEqual((await api('PATCH', `/api/parties/${org2PartyId}/contacts/${org2PocId}`, { user: USERS.adminOrg1, body: { name: 'X' } })).status, 404);
            assert.strictEqual((await api('PATCH', `/api/parties/${org2PartyId}/contacts/${org2PocId}/primary`, { user: USERS.adminOrg1 })).status, 404);
            assert.strictEqual((await api('DELETE', `/api/parties/${org2PartyId}/contacts/${org2PocId}`, { user: USERS.adminOrg1 })).status, 404);
            // Own party ID + cross-org POC ID
            assert.strictEqual((await api('PATCH', `/api/parties/${org1PartyId}/contacts/${org2PocId}`, { user: USERS.adminOrg1, body: { name: 'X' } })).status, 404);
        });

        await test('A-05: Cross-org project org-chart read blocked (403/404)', async () => {
            const res = await api('GET', `/api/projects/${TEST_PROJECT_2}/org`, { user: USERS.adminOrg1 });
            assert.ok([403, 404].includes(res.status), `Expected 403 or 404, got ${res.status}`);
        });

        await test('A-06: Cross-org project-party unlink blocked (403/404)', async () => {
            const res = await api('DELETE', `/api/projects/${TEST_PROJECT_2}/parties`, {
                user: USERS.adminOrg1,
                body: { pp_ids: [org2PartyId] }
            });
            assert.ok([403, 404].includes(res.status), `Expected 403 or 404, got ${res.status}`);
        });

        await test('A-07: Read-only user (system_permissions view): GET -> 200; POST/PATCH/DELETE -> 403; no-perm user GET -> 403', async () => {
            assert.strictEqual((await api('GET', '/api/parties', { user: USERS.readOnlyEmp })).status, 200);
            assert.strictEqual((await api('POST', '/api/parties', { user: USERS.readOnlyEmp, body: { name: 'ReadOnly Blocked' } })).status, 403);
            assert.strictEqual((await api('PATCH', `/api/parties/${org1PartyId}`, { user: USERS.readOnlyEmp, body: { location: 'Blocked' } })).status, 403);
            assert.strictEqual((await api('DELETE', `/api/parties/${org1PartyId}`, { user: USERS.readOnlyEmp })).status, 403);
            assert.strictEqual((await api('GET', '/api/parties', { user: USERS.empUnassigned })).status, 403);
        });

        await test('A-08: Read-only user (system_permissions view): POC writes and interaction writes -> 403', async () => {
            assert.strictEqual((await api('POST', `/api/parties/${org1PartyId}/contacts`, { user: USERS.readOnlyEmp, body: { name: 'X' } })).status, 403);
            assert.strictEqual((await api('PATCH', `/api/parties/${org1PartyId}/contacts/${org1PocId}`, { user: USERS.readOnlyEmp, body: { name: 'X' } })).status, 403);
            assert.strictEqual((await api('POST', `/api/parties/${org1PartyId}/interactions`, {
                user: USERS.readOnlyEmp,
                body: { type: 'call', interaction_date: '2026-12-01', cp_id: org1PocId }
            })).status, 403);
        });

        await test('A-09: Unassigned user on project-party endpoints -> 403', async () => {
            const res = await api('GET', `/api/projects/${TEST_PROJECT_1}/parties`, { user: USERS.empUnassigned });
            assert.strictEqual(res.status, 403);
        });

        await test('A-10: Admin from another org on project-party endpoints -> 403', async () => {
            const res = await api('GET', `/api/projects/${TEST_PROJECT_1}/parties`, { user: USERS.adminOrg2 });
            assert.strictEqual(res.status, 403);
        });

        await test('A-11: Bulk upload wrong MIME / >5 MB / no file -> 400', async () => {
            const noFile = await api('POST', '/api/parties/bulk', { user: USERS.adminOrg1 });
            assert.strictEqual(noFile.status, 400);

            const wrongMimeForm = new FormData();
            wrongMimeForm.append('file', new Blob(['hello'], { type: 'application/pdf' }), 'bad.pdf');
            const wrongMime = await api('POST', '/api/parties/bulk', { user: USERS.adminOrg1, body: wrongMimeForm });
            assert.strictEqual(wrongMime.status, 400);

            const bigForm = new FormData();
            bigForm.append('file', new Blob([Buffer.alloc(5 * 1024 * 1024 + 64, 'a')], { type: 'text/csv' }), 'big.csv');
            const tooBig = await api('POST', '/api/parties/bulk', { user: USERS.adminOrg1, body: bigForm });
            assert.strictEqual(tooBig.status, 400);
        });

        await test('A-12: Bulk import error response contains no stack or sqlMessage', async () => {
            const res = await api('POST', '/api/parties/bulk-json', {
                user: USERS.adminOrg1,
                body: { parties: [{ name: 'API Security Party Org1', category: 'Supplier' }] }
            });
            assert.ok(res.status >= 400);
            const raw = JSON.stringify(res.body || {});
            assert.ok(!/sqlMessage|ER_|SELECT |INSERT |at .*\.js:/i.test(raw), `Leaked internals: ${raw}`);
        });

        await test('A-13: x-test-user with ENABLE_TEST_AUTH=false -> 401', async () => {
            const res = await api('GET', '/api/parties', {
                user: null,
                token: null,
                headers: { 'x-test-user': JSON.stringify({ id: USERS.adminOrg1.id, org_id: TEST_ORG_1, user_type: 'admin' }) }
            });
            assert.strictEqual(res.status, 401);
        });

        await test('A-14: Project party unlink blocked when usage hook reports references -> 409', async () => {
            const unregister = partyService.registerProjectPartyUsageCheck(async (ids) => ids.filter(id => id === proj1PartyId));
            try {
                const res = await api('DELETE', `/api/projects/${TEST_PROJECT_1}/parties`, {
                    user: USERS.adminOrg1,
                    body: { pp_ids: [proj1PartyId] }
                });
                assert.strictEqual(res.status, 409);
            } finally {
                unregister();
            }
        });
    } finally {
        await stopServer();
        await cleanupTestData();
        process.env.NODE_ENV = prevNodeEnv;
        if (prevTestAuth !== undefined) process.env.ENABLE_TEST_AUTH = prevTestAuth;
        else delete process.env.ENABLE_TEST_AUTH;
        if (prevJwtSecret !== undefined) process.env.JWT_SECRET = prevJwtSecret;
        else delete process.env.JWT_SECRET;
        if (closeDb) {
            await db.destroy();
        }
    }

    console.log('====================================================');
    console.log(`PARTIES HTTP API TESTS: ${passedCount} passed, ${failedCount} failed`);
    console.log('====================================================');
    return { passed: passedCount, failed: failedCount };
}

const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] === __filename) {
    const { failed } = await runPartyApiTestSuite({ closeDb: true });
    process.exit(failed > 0 ? 1 : 0);
}
