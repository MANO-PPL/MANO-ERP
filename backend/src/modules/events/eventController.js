import * as eventService from './eventService.js';
import { EventError } from './eventErrors.js';
import { assertProjectAccess } from '../../middleware/auth.js';

export function handleEventError(res, err) {
    if (err instanceof EventError || err?.name === 'EventError') {
        return res.status(err.statusCode).json({
            success: false,
            error: {
                code: err.code,
                message: err.message,
                details: err.details || {},
            },
        });
    }
    if (err?.statusCode && err.statusCode < 500) {
        return res.status(err.statusCode).json({
            success: false,
            error: {
                code: err.code || 'REQUEST_ERROR',
                message: err.message,
            },
        });
    }
    console.error('[Event Controller] Unexpected error:', err);
    return res.status(500).json({
        success: false,
        error: {
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Something went wrong on the server.',
        },
    });
}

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

export async function getEventTypes(req, res) {
    try {
        getAuthOrgId(req);
        const data = await eventService.getEventTypes();
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function listEvents(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = Number(req.query.projectId);
        await assertProjectAccess(req, projectId, { requiredLevel: 'view', verifyProjectOrg: true });
        const data = await eventService.listEvents(projectId, req.query, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function getEvent(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const data = await eventService.getEvent(Number(req.params.id), orgId);
        await assertProjectAccess(req, data.project_id, { requiredLevel: 'view', verifyProjectOrg: true });
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function createDraft(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = Number(req.body.projectId);
        await assertProjectAccess(req, projectId, { requiredLevel: 'edit', verifyProjectOrg: true });
        const data = await eventService.createDraft({
            ...req.body,
            orgId,
            projectId,
            userId: req.user?.id,
        });
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function updateDraft(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const eventId = Number(req.params.id);
        const existing = await eventService.getEvent(eventId, orgId);
        await assertProjectAccess(req, existing.project_id, { requiredLevel: 'edit', verifyProjectOrg: true });
        const data = await eventService.updateDraft(eventId, req.body, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function deleteDraft(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const eventId = Number(req.params.id);
        const existing = await eventService.getEvent(eventId, orgId);
        await assertProjectAccess(req, existing.project_id, { requiredLevel: 'edit', verifyProjectOrg: true });
        const data = await eventService.deleteDraft(eventId, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function validateDraft(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const eventId = Number(req.params.id);
        const existing = await eventService.getEvent(eventId, orgId);
        await assertProjectAccess(req, existing.project_id, { requiredLevel: 'view', verifyProjectOrg: true });
        const data = await eventService.validateDraft(eventId, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function postEvent(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const eventId = Number(req.params.id);
        const existing = await eventService.getEvent(eventId, orgId);
        await assertProjectAccess(req, existing.project_id, { requiredLevel: 'edit', verifyProjectOrg: true });
        const data = await eventService.postEvent(eventId, { userId: req.user?.id, orgId });
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function reverseEvent(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const eventId = Number(req.params.id);
        const existing = await eventService.getEvent(eventId, orgId);
        await assertProjectAccess(req, existing.project_id, { requiredLevel: 'edit', verifyProjectOrg: true });
        const data = await eventService.reverseEvent(eventId, {
            reason: req.body?.reason,
            userId: req.user?.id,
            orgId,
        });
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function correctEvent(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const eventId = Number(req.params.id);
        const existing = await eventService.getEvent(eventId, orgId);
        await assertProjectAccess(req, existing.project_id, { requiredLevel: 'edit', verifyProjectOrg: true });
        const data = await eventService.correctEvent(eventId, {
            reason: req.body?.reason,
            userId: req.user?.id,
            orgId,
        });
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function getStockPosition(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = Number(req.query.projectId);
        await assertProjectAccess(req, projectId, { requiredLevel: 'view', verifyProjectOrg: true });
        const data = await eventService.getStockPosition(projectId, req.query, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function getSupplierTotals(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = Number(req.query.projectId);
        await assertProjectAccess(req, projectId, { requiredLevel: 'view', verifyProjectOrg: true });
        const data = await eventService.getSupplierTotals(projectId, req.query, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function getPartyPassbook(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = Number(req.query.projectId);
        await assertProjectAccess(req, projectId, { requiredLevel: 'view', verifyProjectOrg: true });
        const data = await eventService.getPartyPassbook(
            projectId,
            Number(req.query.partyId),
            Number(req.query.resourceId),
            orgId
        );
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function getProgressTotals(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = Number(req.query.projectId);
        await assertProjectAccess(req, projectId, { requiredLevel: 'view', verifyProjectOrg: true });
        const data = await eventService.getProgressTotals(projectId, req.query, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}

export async function getUsageTotals(req, res) {
    try {
        const orgId = getAuthOrgId(req);
        const projectId = Number(req.query.projectId);
        await assertProjectAccess(req, projectId, { requiredLevel: 'view', verifyProjectOrg: true });
        const data = await eventService.getUsageTotals(projectId, req.query, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleEventError(res, err);
    }
}
