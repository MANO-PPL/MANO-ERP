import db from '../../config/database.js';
import * as catalogService from './catalogService.js';
import { CatalogError, CatalogErrorCodes, mapCatalogErrorCodeToHttpStatus } from './catalogErrors.js';
import { isAdmin } from '../../utils/userUtils.js';
import { assertProjectAccess as sharedAssertProjectAccess } from '../../middleware/auth.js';
import mediaService from '../shared/mediaService.js';

// =========================================================================
// Central Error Mapper & Response Handler (Step 4)
// =========================================================================

export function mapCatalogErrorToHttpStatus(err) {
    if (err?.code && Object.values(CatalogErrorCodes).includes(err.code)) {
        return mapCatalogErrorCodeToHttpStatus(err.code);
    }
    return err?.statusCode || 500;
}

export function handleCatalogError(res, err) {
    if (err instanceof CatalogError || err?.name === 'CatalogError' || (err?.code && String(err.code).startsWith('CAT_'))) {
        const statusCode = mapCatalogErrorToHttpStatus(err);
        return res.status(statusCode).json({
            success: false,
            code: err.code,
            message: err.message,
            error: {
                code: err.code,
                message: err.message,
                details: err.details || {},
            },
        });
    }

    if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062) {
        return res.status(409).json({
            success: false,
            code: CatalogErrorCodes.CAT_DUPLICATE_CODE,
            message: 'Duplicate entry detected',
            error: {
                code: CatalogErrorCodes.CAT_DUPLICATE_CODE,
                message: 'Duplicate entry detected',
            },
        });
    }

    if (err.statusCode && err.statusCode < 500) {
        return res.status(err.statusCode).json({
            success: false,
            code: err.code || 'REQUEST_ERROR',
            message: err.message,
            error: {
                code: err.code || 'REQUEST_ERROR',
                message: err.message,
            },
        });
    }

    console.error('[Catalog Controller] Unexpected error:', err);
    return res.status(500).json({
        success: false,
        code: 'INTERNAL_SERVER_ERROR',
        message: err.message || 'An unexpected error occurred',
        error: {
            code: 'INTERNAL_SERVER_ERROR',
            message: err.message || 'An unexpected error occurred',
        },
    });
}

// =========================================================================
// Permission & Project Scoping Guards (Step 5)
// =========================================================================

export function assertMasterWritePermission(req, module = 'resources') {
    if (isAdmin(req.user)) return true;

    let permissions = req.user?.system_permissions;
    if (typeof permissions === 'string') {
        try { permissions = JSON.parse(permissions); } catch (_) { permissions = {}; }
    }
    const hasExplicitResourcesPerm = permissions?.resources !== undefined && permissions?.resources !== null && permissions?.resources !== '';
    const role = hasExplicitResourcesPerm
        ? permissions.resources
        : module === 'units'
        ? (permissions?.units ?? permissions?.catalog ?? permissions?.materials ?? permissions?.['Material Management'] ?? 'none')
        : (permissions?.catalog ?? permissions?.materials ?? permissions?.['Material Management'] ?? 'none');

    if (role !== null && role !== undefined && role !== 'none' && role !== 0) {
        const roleStr = String(role).toLowerCase().trim();
        const numericRole = Number(roleStr);
        if (
            roleStr === 'admin' ||
            roleStr === 'full' ||
            roleStr === 'edit' ||
            roleStr === 'write' ||
            (!Number.isNaN(numericRole) && numericRole >= 2)
        ) {
            return true;
        }
    }

    const err = new Error(`Forbidden: You do not have 'edit' access to ${module}.`);
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
}

export async function assertProjectAccess(req, projectId, requiredLevel = 'view') {
    if (!projectId) return true;
    return sharedAssertProjectAccess(req, projectId, { requiredLevel, verifyProjectOrg: true });
}

async function assertCatalogEntityOwnership(req, entityType, id, requiredLevel = 'view') {
    const authOrgId = Number(req.user?.org_id);
    if (!authOrgId || Number.isNaN(authOrgId)) {
        const err = new Error('Unauthorized: Authenticated user has no organization context');
        err.statusCode = 401;
        err.code = 'UNAUTHORIZED';
        throw err;
    }

    const existing = entityType === 'resource'
        ? await catalogService.getResource(id)
        : await catalogService.getActivity(id);
    const label = entityType === 'resource' ? 'Resource' : 'Activity';

    if (!existing || Number(existing.org_id) !== authOrgId) {
        throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, `${label} not found`);
    }

    if (existing.project_id) {
        await assertProjectAccess(req, existing.project_id, requiredLevel);
    } else if (requiredLevel === 'edit') {
        assertMasterWritePermission(req);
    }

    return existing;
}

// Helper to resolve unit identifier (numeric ID or unit code string)
async function resolveUnitId(unitIdent, orgId) {
    if (!unitIdent) return null;
    if (!isNaN(Number(unitIdent))) return Number(unitIdent);

    const unit = await db('cat_unit')
        .where({ code: String(unitIdent).trim() })
        .andWhere(q => {
            q.whereNull('org_id');
            if (orgId) q.orWhere('org_id', orgId);
        })
        .orderByRaw('org_id IS NOT NULL DESC')
        .first();

    if (!unit) {
        throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, `Unit "${unitIdent}" not found`);
    }
    return unit.id;
}

// =========================================================================
// 1. Categories, Units & Conversions
// =========================================================================

export async function listCategories(req, res) {
    try {
        const data = catalogService.listCategories();
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function listUnits(req, res) {
    try {
        const orgId = req.user?.org_id;
        const data = await catalogService.listUnits(orgId ? Number(orgId) : null);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function createUnit(req, res) {
    try {
        assertMasterWritePermission(req, 'units');
        // orgId always comes from authenticated context, never from body
        const orgId = req.user?.org_id;
        const data = await catalogService.createUnit({
            ...req.body,
            orgId: Number(orgId),
        });
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

async function assertUnitOwnership(req, unitId) {
    const authOrgId = Number(req.user?.org_id);
    if (!authOrgId || Number.isNaN(authOrgId)) {
        const err = new Error('Unauthorized: Authenticated user has no organization context');
        err.statusCode = 401;
        err.code = 'UNAUTHORIZED';
        throw err;
    }
    const unit = await db('cat_unit').where({ id: unitId }).first();
    if (!unit || (unit.org_id !== null && Number(unit.org_id) !== authOrgId)) {
        throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, 'Unit not found');
    }
    return unit;
}

export async function updateUnit(req, res) {
    try {
        assertMasterWritePermission(req, 'units');
        const id = Number(req.params.id);
        await assertUnitOwnership(req, id);
        const data = await catalogService.updateUnit(id, req.body);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function deleteUnit(req, res) {
    try {
        assertMasterWritePermission(req, 'units');
        const id = Number(req.params.id);
        await assertUnitOwnership(req, id);
        const data = await catalogService.deleteUnit(id);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function convertUnits(req, res) {
    try {
        const orgId = req.user?.org_id;
        const qty = req.query.qty ?? req.body?.qty;
        const rawFrom = req.query.from ?? req.query.fromUnitId ?? req.body?.from ?? req.body?.fromUnitId;
        const rawTo = req.query.to ?? req.query.toUnitId ?? req.body?.to ?? req.body?.toUnitId;
        const rawResource = req.query.resourceId ?? req.body?.resourceId;

        const fromUnitId = await resolveUnitId(rawFrom, orgId);
        const toUnitId = await resolveUnitId(rawTo, orgId);
        const resourceId = rawResource ? Number(rawResource) : null;

        const result = await catalogService.convert(
            qty,
            fromUnitId,
            toUnitId,
            resourceId
        );
        res.json({ success: true, data: { result } });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

// =========================================================================
// 2. Resources (Materials / Labour / Equipment)
// =========================================================================

export async function listResources(req, res) {
    try {
        const orgId = Number(req.user?.org_id);
        const projectId = req.query.projectId !== undefined && req.query.projectId !== ''
            ? (req.query.projectId === 'null' ? null : Number(req.query.projectId))
            : undefined;

        if (projectId) {
            await assertProjectAccess(req, projectId, 'view');
        }

        const data = await catalogService.listResources({
            orgId,
            scope: req.query.scope,
            projectId,
            kind: req.query.kind || undefined,
            category: req.query.category !== undefined && req.query.category !== '' ? req.query.category : undefined,
            status: req.query.status || undefined,
            search: req.query.q || req.query.search || undefined,
        });
        await mediaService.presignEntities(data, 'image_url');
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function getResource(req, res) {
    try {
        const data = await assertCatalogEntityOwnership(req, 'resource', Number(req.params.id), 'view');
        await mediaService.presignEntity(data, 'image_url');
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

function stripClientImageFields(body) {
    const { image_url, imageUrl, ...rest } = body || {};
    return rest;
}

export async function createResource(req, res) {
    try {
        const orgId = Number(req.user?.org_id);
        const projectId = req.body.projectId ? Number(req.body.projectId) : null;

        if (projectId) {
            await assertProjectAccess(req, projectId, 'edit');
        } else {
            assertMasterWritePermission(req);
        }

        const data = await catalogService.createResource({
            ...stripClientImageFields(req.body),
            orgId,
            projectId,
            userId: req.user?.id,
        });
        await mediaService.presignEntity(data, 'image_url');
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

async function handleEntityImageUpload(req, res, entityType) {
    const id = Number(req.params.id);
    const existing = await assertCatalogEntityOwnership(req, entityType, id, 'edit');

    if (!req.file || !req.file.buffer) {
        throw new CatalogError(CatalogErrorCodes.CAT_INVALID_VALUE, 'No image file uploaded');
    }

    const isResource = entityType === 'resource';
    const media = await mediaService.uploadImage({
        fileBuffer: req.file.buffer,
        orgId: req.user?.org_id,
        module: 'catalog',
        subfolder: isResource ? 'resources' : 'activities',
        entityId: `${isResource ? 'res' : 'act'}_${id}`,
        projectId: existing.project_id
    });

    if (existing.image_url && existing.image_url !== media.url) {
        const inUse = await catalogService.isMediaReferencedElsewhere(existing.image_url, id, entityType);
        if (!inUse) {
            await mediaService.deleteMedia(existing.image_url, { expectedOrgId: existing.org_id });
        }
    }

    const updater = isResource ? catalogService.updateResource : catalogService.updateActivity;
    const label = isResource ? 'Resource' : 'Activity';
    const data = await updater(id, {
        image_url: media.url,
        userId: req.user?.id,
        reason: `${label} image updated`
    });

    const presignedUrl = await mediaService.presignUrl(media.url);
    data.image_url = presignedUrl;

    res.json({ success: true, data, url: presignedUrl, image_url: presignedUrl });
}

async function handleEntityImageRemove(req, res, entityType) {
    const id = Number(req.params.id);
    const existing = await assertCatalogEntityOwnership(req, entityType, id, 'edit');

    if (existing.image_url) {
        const inUse = await catalogService.isMediaReferencedElsewhere(existing.image_url, id, entityType);
        if (!inUse) {
            await mediaService.deleteMedia(existing.image_url, { expectedOrgId: existing.org_id });
        }
    }

    const isResource = entityType === 'resource';
    const updater = isResource ? catalogService.updateResource : catalogService.updateActivity;
    const label = isResource ? 'Resource' : 'Activity';
    const data = await updater(id, {
        image_url: null,
        userId: req.user?.id,
        reason: `${label} image removed`
    });

    res.json({ success: true, data });
}

export async function updateResource(req, res) {
    try {
        await assertCatalogEntityOwnership(req, 'resource', Number(req.params.id), 'edit');

        const data = await catalogService.updateResource(Number(req.params.id), {
            ...stripClientImageFields(req.body),
            userId: req.user?.id,
        });
        await mediaService.presignEntity(data, 'image_url');
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function archiveResource(req, res) {
    try {
        await assertCatalogEntityOwnership(req, 'resource', Number(req.params.id), 'edit');

        const data = await catalogService.archiveResource(Number(req.params.id), {
            userId: req.user?.id,
            reason: req.body?.reason,
        });
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function restoreResource(req, res) {
    try {
        await assertCatalogEntityOwnership(req, 'resource', Number(req.params.id), 'edit');

        const data = await catalogService.restoreResource(Number(req.params.id), {
            userId: req.user?.id,
            reason: req.body?.reason,
        });
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function deleteResource(req, res) {
    try {
        await assertCatalogEntityOwnership(req, 'resource', Number(req.params.id), 'edit');

        const data = await catalogService.deleteResource(Number(req.params.id), {
            userId: req.user?.id,
            reason: req.body?.reason,
        });
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function uploadResourceImage(req, res) {
    try {
        await handleEntityImageUpload(req, res, 'resource');
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function removeResourceImage(req, res) {
    try {
        await handleEntityImageRemove(req, res, 'resource');
    } catch (err) {
        handleCatalogError(res, err);
    }
}

// ─── Resource Conversions ──────────────────────────────────────────────────

export async function listConversions(req, res) {
    try {
        const resourceId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'resource', resourceId, 'view');
        const data = await catalogService.listConversions(resourceId);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function setConversion(req, res) {
    try {
        const resourceId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'resource', resourceId, 'edit');

        const data = await catalogService.setConversion(
            resourceId,
            Number(req.body.fromUnitId),
            Number(req.body.toUnitId),
            req.body.factor,
            { userId: req.user?.id, reason: req.body.reason }
        );
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function removeConversion(req, res) {
    try {
        let conversionId = req.params.conversionId ? Number(req.params.conversionId) : null;

        if (!conversionId && req.params.id) {
            // Invoked as DELETE /resources/:id/conversions
            const resourceId = Number(req.params.id);
            if (req.query.conversionId || req.body?.conversionId) {
                conversionId = Number(req.query.conversionId || req.body?.conversionId);
            } else if ((req.query.fromUnitId || req.body?.fromUnitId) && (req.query.toUnitId || req.body?.toUnitId)) {
                const fromUnitId = Number(req.query.fromUnitId || req.body?.fromUnitId);
                const toUnitId = Number(req.query.toUnitId || req.body?.toUnitId);
                const row = await db('cat_resource_conversion')
                    .where({ resource_id: resourceId, from_unit_id: fromUnitId, to_unit_id: toUnitId })
                    .first();
                if (row) conversionId = row.id;
            }
        }

        if (!conversionId) {
            throw new CatalogError(CatalogErrorCodes.CAT_INVALID_VALUE, 'conversionId is required');
        }

        const convRow = await db('cat_resource_conversion').where({ id: conversionId }).first();
        if (!convRow) {
            throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, 'Conversion not found');
        }
        await assertCatalogEntityOwnership(req, 'resource', convRow.resource_id, 'edit');

        const data = await catalogService.removeConversion(conversionId, {
            userId: req.user?.id,
            reason: req.body?.reason || req.query?.reason,
        });
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

// =========================================================================
// 3. Rates
// =========================================================================

export async function listRates(req, res) {
    try {
        const resourceId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'resource', resourceId, 'view');
        const data = await catalogService.listRates(resourceId);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function getRate(req, res) {
    try {
        const resourceId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'resource', resourceId, 'view');
        const orgId = req.user?.org_id;
        const inUnit = req.query.inUnit ? await resolveUnitId(req.query.inUnit, orgId) : null;

        const data = await catalogService.getRate(
            resourceId,
            req.query.date,
            { inUnit }
        );
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function setRate(req, res) {
    try {
        const resourceId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'resource', resourceId, 'edit');

        const { rate, unitId, effectiveFrom, note } = req.body;
        const data = await catalogService.setRate(
            resourceId,
            rate,
            Number(unitId),
            effectiveFrom,
            note,
            { userId: req.user?.id }
        );
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function correctRate(req, res) {
    try {
        const rateId = Number(req.params.id || req.params.rateId);
        const rateRow = await db('cat_rate').where({ id: rateId }).first();
        if (!rateRow) {
            throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, 'Rate not found');
        }
        await assertCatalogEntityOwnership(req, 'resource', rateRow.resource_id, 'edit');

        const { patch, reason, ...rest } = req.body;
        const data = await catalogService.correctRate(
            rateId,
            patch || rest,
            reason,
            { userId: req.user?.id }
        );
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function removeRate(req, res) {
    try {
        const rateId = Number(req.params.id || req.params.rateId);
        const rateRow = await db('cat_rate').where({ id: rateId }).first();
        if (!rateRow) {
            throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, 'Rate not found');
        }
        await assertCatalogEntityOwnership(req, 'resource', rateRow.resource_id, 'edit');

        const reason = req.body?.reason || req.query?.reason;
        const data = await catalogService.removeRate(rateId, reason, {
            userId: req.user?.id,
        });
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

// =========================================================================
// 4. Activities
// =========================================================================

export async function listActivities(req, res) {
    try {
        const orgId = Number(req.user?.org_id);
        const projectId = req.query.projectId !== undefined && req.query.projectId !== ''
            ? (req.query.projectId === 'null' ? null : Number(req.query.projectId))
            : undefined;

        if (projectId) {
            await assertProjectAccess(req, projectId, 'view');
        }

        const data = await catalogService.listActivities({
            orgId,
            scope: req.query.scope,
            projectId,
            category: req.query.category !== undefined && req.query.category !== '' ? req.query.category : undefined,
            status: req.query.status || undefined,
            search: req.query.q || req.query.search || undefined,
        });
        await mediaService.presignEntities(data, 'image_url');
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function getActivity(req, res) {
    try {
        const data = await assertCatalogEntityOwnership(req, 'activity', Number(req.params.id), 'view');
        await mediaService.presignEntity(data, 'image_url');
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function createActivity(req, res) {
    try {
        const orgId = Number(req.user?.org_id);
        const projectId = req.body.projectId ? Number(req.body.projectId) : null;

        if (projectId) {
            await assertProjectAccess(req, projectId, 'edit');
        } else {
            assertMasterWritePermission(req);
        }

        const data = await catalogService.createActivity({
            ...stripClientImageFields(req.body),
            orgId,
            projectId,
            userId: req.user?.id,
        });
        await mediaService.presignEntity(data, 'image_url');
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function updateActivity(req, res) {
    try {
        await assertCatalogEntityOwnership(req, 'activity', Number(req.params.id), 'edit');

        const data = await catalogService.updateActivity(Number(req.params.id), {
            ...stripClientImageFields(req.body),
            userId: req.user?.id,
        });
        await mediaService.presignEntity(data, 'image_url');
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function archiveActivity(req, res) {
    try {
        await assertCatalogEntityOwnership(req, 'activity', Number(req.params.id), 'edit');

        const data = await catalogService.archiveActivity(Number(req.params.id), {
            userId: req.user?.id,
            reason: req.body?.reason,
        });
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function restoreActivity(req, res) {
    try {
        await assertCatalogEntityOwnership(req, 'activity', Number(req.params.id), 'edit');

        const data = await catalogService.restoreActivity(Number(req.params.id), {
            userId: req.user?.id,
            reason: req.body?.reason,
        });
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function deleteActivity(req, res) {
    try {
        await assertCatalogEntityOwnership(req, 'activity', Number(req.params.id), 'edit');

        const data = await catalogService.deleteActivity(Number(req.params.id), {
            userId: req.user?.id,
            reason: req.body?.reason,
        });
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function uploadActivityImage(req, res) {
    try {
        await handleEntityImageUpload(req, res, 'activity');
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function removeActivityImage(req, res) {
    try {
        await handleEntityImageRemove(req, res, 'activity');
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function viewMedia(req, res) {
    try {
        const orgId = Number(req.user?.org_id);
        if (!orgId || Number.isNaN(orgId)) {
            return res.status(401).json({ success: false, message: 'Unauthorized: Missing organization context' });
        }
        const rawUrl = req.query.url;
        if (!rawUrl || typeof rawUrl !== 'string') {
            return res.status(400).json({ success: false, message: 'URL query parameter required' });
        }
        if (!mediaService.isValidManagedMediaUrl(rawUrl, orgId)) {
            return res.status(403).json({ success: false, message: 'Forbidden: Invalid or unauthorized media URL' });
        }
        const presigned = await mediaService.presignUrl(rawUrl, 604800, { expectedOrgId: orgId });
        return res.redirect(presigned);
    } catch (err) {
        return res.status(500).json({ success: false, message: 'Failed to presign media URL' });
    }
}

// =========================================================================
// 5. Norms
// =========================================================================

export async function getNorms(req, res) {
    try {
        const activityId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'activity', activityId, 'view');
        const data = await catalogService.getNorms(activityId, req.query.date);
        await mediaService.presignEntities(data, 'resource_image_url');
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function setNorm(req, res) {
    try {
        const activityId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'activity', activityId, 'edit');

        const { resourceId, qtyPerUnit, unitId, effectiveFrom, note, wastagePct, wastage_pct } = req.body;
        const data = await catalogService.setNorm(
            activityId,
            Number(resourceId),
            qtyPerUnit,
            Number(unitId),
            effectiveFrom,
            note,
            { userId: req.user?.id, wastagePct: wastagePct ?? wastage_pct ?? 0 }
        );
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function correctNorm(req, res) {
    try {
        const normId = Number(req.params.id || req.params.normId);
        const normRow = await db('cat_activity_norm').where({ id: normId }).first();
        if (!normRow) {
            throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, 'Norm not found');
        }
        await assertCatalogEntityOwnership(req, 'activity', normRow.activity_id, 'edit');

        const { patch, reason, ...rest } = req.body;
        const data = await catalogService.correctNorm(
            normId,
            patch || rest,
            reason,
            { userId: req.user?.id }
        );
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function removeNorm(req, res) {
    try {
        const normId = Number(req.params.id || req.params.normId);
        const normRow = await db('cat_activity_norm').where({ id: normId }).first();
        if (!normRow) {
            throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, 'Norm not found');
        }
        await assertCatalogEntityOwnership(req, 'activity', normRow.activity_id, 'edit');

        const reason = req.body?.reason || req.query?.reason;
        const data = await catalogService.removeNorm(normId, reason, {
            userId: req.user?.id,
        });
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

// =========================================================================
// 6. Computation
// =========================================================================

export async function computeActivityCost(req, res) {
    try {
        const activityId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'activity', activityId, 'view');
        const data = await catalogService.computeActivityCost(activityId, req.query.date || req.body?.date);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function expectedUsage(req, res) {
    try {
        const activityId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'activity', activityId, 'view');
        const qty = req.query.qty ?? req.query.outputQty ?? req.body?.outputQty ?? req.body?.qty;
        const date = req.query.date ?? req.body?.date;
        const data = await catalogService.expectedUsage(activityId, qty, date);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

// =========================================================================
// 7. Import & Sync
// =========================================================================

export async function importResourceToProject(req, res) {
    try {
        const projectId = Number(req.params.projectId);
        await assertProjectAccess(req, projectId, 'edit');

        const { masterId, options } = req.body;
        const data = await catalogService.importResource(
            Number(masterId),
            projectId,
            { ...(options || {}), userId: req.user?.id }
        );
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function promoteResourceToMaster(req, res) {
    try {
        assertMasterWritePermission(req);
        const resourceId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'resource', resourceId, 'view');
        const options = req.body || {};
        const data = await catalogService.promoteResourceToMaster(
            resourceId,
            { ...(options || {}), orgId: req.user?.org_id, userId: req.user?.id }
        );
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function promoteActivityToMaster(req, res) {
    try {
        assertMasterWritePermission(req);
        const activityId = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'activity', activityId, 'view');
        const options = req.body || {};
        const data = await catalogService.promoteActivityToMaster(
            activityId,
            { ...(options || {}), orgId: req.user?.org_id, userId: req.user?.id }
        );
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function importActivityToProject(req, res) {
    try {
        const projectId = Number(req.params.projectId);
        await assertProjectAccess(req, projectId, 'edit');

        const { masterId, options } = req.body;
        const data = await catalogService.importActivity(
            Number(masterId),
            projectId,
            { ...(options || {}), userId: req.user?.id }
        );
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function getResourceSyncStatus(req, res) {
    try {
        const id = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'resource', id, 'view');
        const data = await catalogService.getResourceSyncStatus(id);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function getResourceSyncDiff(req, res) {
    try {
        const id = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'resource', id, 'view');
        const data = await catalogService.getResourceSyncDiff(id);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function acceptResourceSync(req, res) {
    try {
        const id = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'resource', id, 'edit');
        const data = await catalogService.acceptResourceSync(
            id,
            req.body.selection || req.body,
            { userId: req.user?.id, reason: req.body?.reason }
        );
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function getActivitySyncStatus(req, res) {
    try {
        const id = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'activity', id, 'view');
        const data = await catalogService.getActivitySyncStatus(id);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function getActivitySyncDiff(req, res) {
    try {
        const id = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'activity', id, 'view');
        const data = await catalogService.getActivitySyncDiff(id);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function acceptActivitySync(req, res) {
    try {
        const id = Number(req.params.id);
        await assertCatalogEntityOwnership(req, 'activity', id, 'edit');
        const data = await catalogService.acceptActivitySync(
            id,
            req.body.selection || req.body,
            { userId: req.user?.id, reason: req.body?.reason }
        );
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

// =========================================================================
// 8. Housekeeping
// =========================================================================

export async function getChangeLog(req, res) {
    try {
        const entity = req.query.entity || req.params.entity;
        const id = Number(req.query.id || req.params.id);

        if (!entity || !id) {
            throw new CatalogError(CatalogErrorCodes.CAT_INVALID_VALUE, 'Query parameters "entity" and "id" are required');
        }

        const authOrgId = Number(req.user?.org_id);
        if (!authOrgId || Number.isNaN(authOrgId)) {
            const err = new Error('Unauthorized: Authenticated user has no organization context');
            err.statusCode = 401;
            err.code = 'UNAUTHORIZED';
            throw err;
        }

        if (entity === 'resource' || entity === 'activity') {
            await assertCatalogEntityOwnership(req, entity, id, 'view');
        } else if (entity === 'rate') {
            const row = await db('cat_rate').where({ id }).first();
            if (!row) throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, 'Rate not found');
            await assertCatalogEntityOwnership(req, 'resource', row.resource_id, 'view');
        } else if (entity === 'norm') {
            const row = await db('cat_activity_norm').where({ id }).first();
            if (!row) throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, 'Norm not found');
            await assertCatalogEntityOwnership(req, 'activity', row.activity_id, 'view');
        } else if (entity === 'conversion') {
            const row = await db('cat_resource_conversion').where({ id }).first();
            if (!row) throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, 'Conversion not found');
            await assertCatalogEntityOwnership(req, 'resource', row.resource_id, 'view');
        } else if (entity === 'unit') {
            const unit = await db('cat_unit').where({ id }).first();
            if (!unit || (unit.org_id !== null && Number(unit.org_id) !== authOrgId)) {
                throw new CatalogError(CatalogErrorCodes.CAT_NOT_FOUND, 'Unit not found');
            }
        }

        const data = await catalogService.getChangeLog(entity, id);
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}

export async function checkIntegrity(req, res) {
    try {
        const orgId = Number(req.user?.org_id);
        const projectId = req.query.projectId ? Number(req.query.projectId) : null;
        if (projectId) {
            await assertProjectAccess(req, projectId, 'view');
        }
        const data = await catalogService.checkIntegrity({ orgId, projectId });
        res.json({ success: true, data });
    } catch (err) {
        handleCatalogError(res, err);
    }
}
