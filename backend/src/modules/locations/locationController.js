import db from '../../config/database.js';
import * as locationService from './locationService.js';
import { LocationError, handleLocationError as handleError } from './locationErrors.js';
import { isAdmin } from '../../utils/userUtils.js';
import { assertProjectAccess as sharedAssertProjectAccess } from '../../middleware/auth.js';

// =========================================================================
// Tenant & Project Authorization Guards
// =========================================================================

function getAuthOrgId(req) {
    const orgId = Number(req.user?.org_id);
    if (!orgId || Number.isNaN(orgId)) {
        const err = new Error('Unauthorized: Authenticated user has no organization context');
        err.statusCode = 401;
        err.code = 'UNAUTHORIZED';
        throw err;
    }
    return orgId;
}

function assertNotClient(req, actionLabel = 'modify location resources') {
    if (isAdmin(req.user)) return;
    let perms = req.user?.system_permissions;
    if (typeof perms === 'string') {
        try { perms = JSON.parse(perms); } catch { perms = {}; }
    }
    const role = perms?.projects ?? perms?.locations ?? null;
    if (role !== null && role !== undefined) {
        const r = String(role).toLowerCase().trim();
        if (r === 'none' || r === 'view' || r === '0' || r === '1') {
            const err = new Error(`Forbidden: You do not have permission to ${actionLabel}.`);
            err.statusCode = 403;
            err.code = 'FORBIDDEN';
            throw err;
        }
    }
}

async function assertProjectAccess(req, projectId, requiredLevel = 'view') {
    if (!projectId || Number.isNaN(Number(projectId))) {
        const err = new Error('projectId is required');
        err.statusCode = 400;
        err.code = 'BAD_REQUEST';
        throw err;
    }
    return sharedAssertProjectAccess(req, Number(projectId), { requiredLevel, verifyProjectOrg: true });
}

async function assertLocationAccess(req, locationId, requiredLevel = 'view') {
    const location = await locationService.getLocation(Number(locationId));
    if (!location) {
        throw new LocationError('LOC_NOT_FOUND', 'Location not found');
    }
    await assertProjectAccess(req, location.project_id, requiredLevel);
    return location;
}

async function assertTypeOwnership(req, typeId, requiredLevel = 'view') {
    const orgId = getAuthOrgId(req);
    if (requiredLevel === 'edit') {
        assertNotClient(req, 'modify location types');
    }
    const type = await db('loc_type').where({ id: Number(typeId) }).first();
    if (!type) {
        throw new LocationError('LOC_NOT_FOUND', 'Location type not found');
    }
    if (Number(type.org_id) !== orgId) {
        const err = new Error('Forbidden: Location type does not belong to your organization.');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }
    return type;
}

// =========================================================================
// Types Controllers
// =========================================================================

export async function listTypes(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const types = await locationService.listTypes(orgId);
        res.json({ success: true, data: types });
    } catch (err) {
        handleError(res, err);
    }
}

export async function createType(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        assertNotClient(req, 'create location types');
        const type = await locationService.createType({
            orgId,
            code: req.body.code,
            name: req.body.name,
            sortOrder: req.body.sortOrder || req.body.sort_order || 0
        });
        res.status(201).json({ success: true, data: type });
    } catch (err) {
        handleError(res, err);
    }
}

export async function updateType(req, res) {
    try {
        await assertTypeOwnership(req, req.params.id, 'edit');
        const type = await locationService.updateType(Number(req.params.id), req.body);
        res.json({ success: true, data: type });
    } catch (err) {
        handleError(res, err);
    }
}

export async function deleteType(req, res) {
    try {
        await assertTypeOwnership(req, req.params.id, 'edit');
        const result = await locationService.deleteType(Number(req.params.id));
        res.json({ success: true, data: result });
    } catch (err) {
        handleError(res, err);
    }
}

export async function seedTypes(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        assertNotClient(req, 'seed location types');
        const types = await locationService.seedDefaultTypes(orgId);
        res.json({ success: true, data: types });
    } catch (err) {
        handleError(res, err);
    }
}

// =========================================================================
// Locations Controllers
// =========================================================================

export async function createLocation(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = Number(req.body.projectId);
        await assertProjectAccess(req, projectId, 'edit');
        const createdBy = req.user?.id || req.user?.user_id || null;
        const location = await locationService.createLocation({
            ...req.body,
            projectId,
            orgId,
            createdBy
        });
        res.status(201).json({ success: true, data: location });
    } catch (err) {
        handleError(res, err);
    }
}

export async function updateLocation(req, res) {
    try {
        await assertLocationAccess(req, req.params.id, 'edit');
        const location = await locationService.updateLocation(Number(req.params.id), req.body);
        res.json({ success: true, data: location });
    } catch (err) {
        handleError(res, err);
    }
}

export async function moveLocation(req, res) {
    try {
        await assertLocationAccess(req, req.params.id, 'edit');
        const { newParentId, sortOrder } = req.body;
        const location = await locationService.moveLocation(
            Number(req.params.id),
            newParentId ? Number(newParentId) : null,
            sortOrder !== undefined ? Number(sortOrder) : null
        );
        res.json({ success: true, data: location });
    } catch (err) {
        handleError(res, err);
    }
}

export async function archiveLocation(req, res) {
    try {
        await assertLocationAccess(req, req.params.id, 'edit');
        const cascade = req.body.cascade === true;
        const location = await locationService.archiveLocation(Number(req.params.id), { cascade });
        res.json({ success: true, data: location });
    } catch (err) {
        handleError(res, err);
    }
}

export async function restoreLocation(req, res) {
    try {
        await assertLocationAccess(req, req.params.id, 'edit');
        const location = await locationService.restoreLocation(Number(req.params.id));
        res.json({ success: true, data: location });
    } catch (err) {
        handleError(res, err);
    }
}

export async function deleteLocation(req, res) {
    try {
        await assertLocationAccess(req, req.params.id, 'edit');
        const result = await locationService.deleteLocation(Number(req.params.id));
        res.json({ success: true, data: result });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getLocation(req, res) {
    try {
        const location = await assertLocationAccess(req, req.params.id, 'view');
        res.json({ success: true, data: location });
    } catch (err) {
        handleError(res, err);
    }
}

export async function listChildren(req, res) {
    try {
        const projectId = Number(req.query.projectId);
        const parentId = req.query.parentId ? Number(req.query.parentId) : null;
        await assertProjectAccess(req, projectId, 'view');
        const children = await locationService.listChildren(projectId, parentId);
        res.json({ success: true, data: children });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getTree(req, res) {
    try {
        const projectId = Number(req.query.projectId);
        const includeArchived = req.query.includeArchived === 'true';
        const maxDepth = req.query.maxDepth ? Number(req.query.maxDepth) : null;

        await assertProjectAccess(req, projectId, 'view');

        const tree = await locationService.getTree(projectId, { includeArchived, maxDepth });
        res.json({ success: true, data: tree });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getSubtree(req, res) {
    try {
        const id = Number(req.params.id);
        await assertLocationAccess(req, id, 'view');
        const includeArchived = req.query.includeArchived === 'true';
        const maxDepth = req.query.maxDepth ? Number(req.query.maxDepth) : null;

        const subtree = await locationService.getSubtree(id, { includeArchived, maxDepth });
        res.json({ success: true, data: subtree });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getDescendantIds(req, res) {
    try {
        const id = Number(req.params.id);
        await assertLocationAccess(req, id, 'view');
        const ids = await locationService.getDescendantIds(id);
        res.json({ success: true, data: ids });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getAncestors(req, res) {
    try {
        const id = Number(req.params.id);
        await assertLocationAccess(req, id, 'view');
        const ancestors = await locationService.getAncestors(id);
        res.json({ success: true, data: ancestors });
    } catch (err) {
        handleError(res, err);
    }
}

export async function ensurePath(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = Number(req.body.projectId);
        await assertProjectAccess(req, projectId, 'edit');
        const { segments } = req.body;
        const leaf = await locationService.ensurePath(projectId, segments, orgId);
        res.json({ success: true, data: leaf });
    } catch (err) {
        handleError(res, err);
    }
}

export async function checkIntegrity(req, res) {
    try {
        const projectId = Number(req.query.projectId);
        await assertProjectAccess(req, projectId, 'view');
        const violations = await locationService.checkIntegrity(projectId);
        res.json({ success: true, data: violations });
    } catch (err) {
        handleError(res, err);
    }
}

export async function rebuildPaths(req, res) {
    try {
        const projectId = Number(req.body.projectId);
        await assertProjectAccess(req, projectId, 'edit');
        const result = await locationService.rebuildPaths(projectId);
        res.json({ success: true, data: result });
    } catch (err) {
        handleError(res, err);
    }
}
