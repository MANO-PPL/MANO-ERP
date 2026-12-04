import assert from 'assert';
import express from 'express';
import db from '../../config/database.js';
import locationRoutes from './locationRoutes.js';
import * as locationService from './locationService.js';

const TEST_ORG_1 = 9981;
const TEST_ORG_2 = 9982;
const TEST_PROJECT_1 = 8871;
const TEST_PROJECT_2 = 8872;

const ADMIN_ORG1 = { id: 99801, org_id: TEST_ORG_1, user_type: 'admin', assigned_projects: [TEST_PROJECT_1] };
// Give ADMIN_ORG2 assigned_projects: [TEST_PROJECT_1] so Test 4 specifically exercises the proj_projects.org_id check
const ADMIN_ORG2 = { id: 99802, org_id: TEST_ORG_2, user_type: 'admin', assigned_projects: [TEST_PROJECT_1] };
const UNASSIGNED_USER = { id: 99803, org_id: TEST_ORG_1, user_type: 'employee', assigned_projects: [TEST_PROJECT_2] };
const CLIENT_USER = { id: 99804, org_id: TEST_ORG_1, user_type: 'employee', assigned_projects: [TEST_PROJECT_1], system_permissions: JSON.stringify({ projects: 'view' }) };

async function cleanup() {
    await db.raw('SET FOREIGN_KEY_CHECKS = 0');
    await db('loc_location').whereIn('project_id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
    await db('loc_type').whereIn('org_id', [TEST_ORG_1, TEST_ORG_2]).delete();
    await db('proj_projects').whereIn('id', [TEST_PROJECT_1, TEST_PROJECT_2]).delete();
    await db('org_organizations').whereIn('id', [TEST_ORG_1, TEST_ORG_2]).delete();
    await db.raw('SET FOREIGN_KEY_CHECKS = 1');
}

async function request(baseUrl, path, { method = 'GET', user = null, body = null } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (user) headers['x-test-user'] = JSON.stringify(user);
    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
}

export async function runLocationApiTests({ closeDb = false } = {}) {
    process.env.NODE_ENV = 'test';
    process.env.ENABLE_TEST_AUTH = 'true';

    const app = express();
    app.use(express.json());
    app.use('/api/locations', locationRoutes);

    const server = app.listen(0);
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/locations`;

    let passed = 0;
    let failed = 0;

    async function test(name, fn) {
        try {
            await fn();
            console.log(`✅ [PASS] ${name}`);
            passed++;
        } catch (err) {
            console.error(`❌ [FAIL] ${name}`, err);
            failed++;
        }
    }

    try {
        await cleanup();
        await db('org_organizations').insert({
            id: TEST_ORG_1,
            org_name: 'Location API Test Org 1',
            org_code: 'LOC_API_TEST_9981',
            status: 'active',
        });
        await db('proj_projects').insert({
            id: TEST_PROJECT_1,
            org_id: TEST_ORG_1,
            name: 'Location API Test Project',
            status: 'active',
        });

        const type1 = await locationService.createType({ orgId: TEST_ORG_1, code: 'api_tower', name: 'API Tower' });
        const loc1 = await locationService.createLocation({
            orgId: TEST_ORG_1,
            projectId: TEST_PROJECT_1,
            typeId: type1.id,
            name: 'API Root Tower',
        });

        await test('1. Missing org_id is rejected with 401', async () => {
            const res = await request(baseUrl, '/types?orgId=1', { user: { id: 1, user_type: 'admin' } });
            assert.strictEqual(res.status, 401);
        });

        await test('2. orgId in query and body is ignored in favor of req.user.org_id', async () => {
            const typesRes = await request(baseUrl, '/types?orgId=1', { user: ADMIN_ORG1 });
            assert.strictEqual(typesRes.status, 200);
            assert.ok(typesRes.json.data.every(t => Number(t.org_id) === TEST_ORG_1));

            const createRes = await request(baseUrl, '/', {
                method: 'POST',
                user: ADMIN_ORG1,
                body: { orgId: 1, projectId: TEST_PROJECT_1, typeId: type1.id, name: 'Ignored OrgId Tower' },
            });
            assert.strictEqual(createRes.status, 201);
        });

        await test('3. Unassigned user is blocked from project reads and writes with 403', async () => {
            const treeRes = await request(baseUrl, `/tree?projectId=${TEST_PROJECT_1}`, { user: UNASSIGNED_USER });
            assert.strictEqual(treeRes.status, 403);

            const getRes = await request(baseUrl, `/${loc1.id}`, { user: UNASSIGNED_USER });
            assert.strictEqual(getRes.status, 403);

            const postRes = await request(baseUrl, '/', {
                method: 'POST',
                user: UNASSIGNED_USER,
                body: { projectId: TEST_PROJECT_1, typeId: type1.id, name: 'Blocked' },
            });
            assert.strictEqual(postRes.status, 403);
        });

        await test('4. Cross-org :id access is blocked by proj_projects.org_id check with 403', async () => {
            const res = await request(baseUrl, `/${loc1.id}`, { user: ADMIN_ORG2 });
            assert.strictEqual(res.status, 403);
        });

        await test('5. Client user has read access (200) but is blocked from writes (403)', async () => {
            const treeRes = await request(baseUrl, `/tree?projectId=${TEST_PROJECT_1}`, { user: CLIENT_USER });
            assert.strictEqual(treeRes.status, 200);

            const getRes = await request(baseUrl, `/${loc1.id}`, { user: CLIENT_USER });
            assert.strictEqual(getRes.status, 200);

            const postRes = await request(baseUrl, '/', {
                method: 'POST',
                user: CLIENT_USER,
                body: { projectId: TEST_PROJECT_1, typeId: type1.id, name: 'Client Write' },
            });
            assert.strictEqual(postRes.status, 403);

            const putRes = await request(baseUrl, `/${loc1.id}`, {
                method: 'PUT',
                user: CLIENT_USER,
                body: { name: 'Client Rename' },
            });
            assert.strictEqual(putRes.status, 403);

            const delRes = await request(baseUrl, `/${loc1.id}`, {
                method: 'DELETE',
                user: CLIENT_USER,
            });
            assert.strictEqual(delRes.status, 403);
        });

        await test('6. x-test-user bypass is rejected with 401 when ENABLE_TEST_AUTH is not true', async () => {
            process.env.ENABLE_TEST_AUTH = 'false';
            try {
                const res = await request(baseUrl, '/types', { user: ADMIN_ORG1 });
                assert.strictEqual(res.status, 401);
            } finally {
                process.env.ENABLE_TEST_AUTH = 'true';
            }
        });

        console.log(`📊 LOCATION API SECURITY RESULTS: ${passed}/${passed + failed} PASSED, ${failed} FAILED`);
        return { total: passed + failed, passed, failed };
    } finally {
        server.close();
        await cleanup();
        if (closeDb) await db.destroy();
    }
}

if (process.argv[1] && process.argv[1].endsWith('locationApiTests.js')) {
    runLocationApiTests({ closeDb: true })
        .then(r => process.exit(r.failed > 0 ? 1 : 0))
        .catch(err => {
            console.error(err);
            process.exit(1);
        });
}
