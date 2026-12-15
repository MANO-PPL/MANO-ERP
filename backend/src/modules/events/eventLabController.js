import db from '../../config/database.js';
import * as eventService from './eventService.js';
import { EventError, EventErrorCodes } from './eventErrors.js';
import { handleEventError as handleError } from './eventController.js';
import * as catalogService from '../catalog/catalogService.js';
import * as locationService from '../locations/locationService.js';
import * as partyService from '../parties/partyService.js';

function getOrgId(req) {
    const raw = req?.user?.org_id;
    const orgId = Number(raw);
    if (!raw || Number.isNaN(orgId) || orgId <= 0) {
        const err = new Error('Access denied: Valid organization context (positive integer org_id) is required');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }
    return orgId;
}

async function verifyProjectInOrg(projectId, orgId) {
    if (!projectId) {
        throw new EventError(EventErrorCodes.EVT_INVALID_DATA, 'projectId is required');
    }
    const proj = await db('proj_projects').where({ id: projectId }).select('id', 'org_id').first();
    if (!proj || Number(proj.org_id) !== Number(orgId)) {
        throw new EventError(EventErrorCodes.EVT_SCOPE_MISMATCH, 'Project not found or belongs to a different organization');
    }
    return proj;
}

export async function listProjects(req, res) {
    try {
        const orgId = getOrgId(req);
        const projects = await db('proj_projects')
            .where({ org_id: orgId })
            .orderBy('id', 'desc')
            .select('id', 'name', 'project_code', 'status');
        res.json({ success: true, data: projects });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getProjectEntities(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.query.projectId);
        await verifyProjectInOrg(projectId, orgId);

        const [{ parties }, resources, activities, locationTree, units] = await Promise.all([
            partyService.getProjectParties(projectId, undefined, orgId),
            catalogService.listResources({ orgId, projectId }),
            catalogService.listActivities({ orgId, projectId }),
            locationService.getTree(projectId, { includeArchived: false }),
            catalogService.listUnits(orgId),
        ]);

        // Add supplier flag for each project party using partyService.isSupplier
        // Clients are never part of the event kernel, so they are not offered as parties
        const eventParties = parties.filter(p => String(p.category || '').toLowerCase() !== 'client');
        const partiesWithSupplier = await Promise.all(
            eventParties.map(async p => ({
                ...p,
                is_supplier: await partyService.isSupplier(p.id, projectId, null, { orgId }),
            }))
        );

        res.json({
            success: true,
            data: {
                parties: partiesWithSupplier,
                resources,
                activities,
                locationTree,
                units,
            },
        });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getEventTypes(req, res) {
    try {
        getOrgId(req);
        const data = await eventService.getEventTypes();
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function listEvents(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.query.projectId);
        await verifyProjectInOrg(projectId, orgId);
        const data = await eventService.listEvents(projectId, req.query, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getEvent(req, res) {
    try {
        const orgId = getOrgId(req);
        const data = await eventService.getEvent(Number(req.params.id), orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getRawEvent(req, res) {
    try {
        const orgId = getOrgId(req);
        const eventId = Number(req.params.id);
        const eventRow = await db('evt_event').where({ id: eventId, org_id: orgId }).first();
        if (!eventRow) {
            throw new EventError(EventErrorCodes.EVT_NOT_FOUND, 'Event not found');
        }
        const lineRows = await db('evt_event_line').where({ event_id: eventId }).orderBy('line_no', 'asc');
        res.json({ success: true, data: { event: eventRow, lines: lineRows } });
    } catch (err) {
        handleError(res, err);
    }
}

export async function createDraft(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.body.projectId);
        await verifyProjectInOrg(projectId, orgId);
        const data = await eventService.createDraft({
            ...req.body,
            orgId,
            projectId,
            userId: req.user.id,
        });
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function updateDraft(req, res) {
    try {
        const orgId = getOrgId(req);
        const data = await eventService.updateDraft(Number(req.params.id), req.body, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function deleteDraft(req, res) {
    try {
        const orgId = getOrgId(req);
        const data = await eventService.deleteDraft(Number(req.params.id), orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function validateDraft(req, res) {
    try {
        const orgId = getOrgId(req);
        const data = await eventService.validateDraft(Number(req.params.id), orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function postEvent(req, res) {
    try {
        const orgId = getOrgId(req);
        const data = await eventService.postEvent(Number(req.params.id), { userId: req.user.id, orgId });
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function reverseEvent(req, res) {
    try {
        const orgId = getOrgId(req);
        const data = await eventService.reverseEvent(Number(req.params.id), {
            reason: req.body?.reason,
            userId: req.user.id,
            orgId,
        });
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function correctEvent(req, res) {
    try {
        const orgId = getOrgId(req);
        const data = await eventService.correctEvent(Number(req.params.id), {
            reason: req.body?.reason,
            userId: req.user.id,
            orgId,
        });
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getStockPosition(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.query.projectId);
        await verifyProjectInOrg(projectId, orgId);
        const data = await eventService.getStockPosition(projectId, req.query, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getSupplierTotals(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.query.projectId);
        await verifyProjectInOrg(projectId, orgId);
        const data = await eventService.getSupplierTotals(projectId, req.query, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getPartyPassbook(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.query.projectId);
        await verifyProjectInOrg(projectId, orgId);
        const data = await eventService.getPartyPassbook(
            projectId,
            req.query.partyId ? Number(req.query.partyId) : null,
            req.query.resourceId ? Number(req.query.resourceId) : null,
            orgId
        );
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getProgressTotals(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.query.projectId);
        await verifyProjectInOrg(projectId, orgId);
        const data = await eventService.getProgressTotals(projectId, req.query, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function getUsageTotals(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.query.projectId);
        await verifyProjectInOrg(projectId, orgId);
        const data = await eventService.getUsageTotals(projectId, req.query, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function checkIntegrity(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.query.projectId);
        await verifyProjectInOrg(projectId, orgId);
        const data = await eventService.checkIntegrity(projectId, orgId);
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function runTests(req, res) {
    try {
        if (process.env.NODE_ENV === 'production') {
            return res.status(403).json({
                error: { code: 'FORBIDDEN', message: 'Integration test runner is disabled in production' }
            });
        }
        const targetCase = req.body?.caseNum || req.query?.caseNum || null;
        console.log(`[EventLab] 🧪 Integration test suite triggered by user #${req.user?.id} [Target: ${targetCase || 'all'}]`);
        const { runEventTestSuite } = await import('./eventTests.js');
        const report = await runEventTestSuite({ targetCase, closeDb: false });
        res.json({ success: true, data: report });
    } catch (err) {
        handleError(res, err);
    }
}

export async function listLineTypes(req, res) {
    try {
        getOrgId(req);
        const data = await eventService.listAllLineTypes();
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function createEventType(req, res) {
    try {
        getOrgId(req);
        const data = await eventService.createCustomEventType(req.body);
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function deleteEventType(req, res) {
    try {
        getOrgId(req);
        const data = await eventService.deleteCustomEventType(Number(req.params.id));
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function createLineType(req, res) {
    try {
        getOrgId(req);
        const data = await eventService.createCustomLineType(req.body);
        res.status(201).json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function attachLineType(req, res) {
    try {
        getOrgId(req);
        const data = await eventService.attachLineTypeToEventType(Number(req.params.id), Number(req.body?.lineTypeId));
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function seedSample(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.body?.projectId || req.query?.projectId);
        await verifyProjectInOrg(projectId, orgId);
        const { seedEventDev } = await import('../../../scripts/seed-event-dev.js');
        const data = await seedEventDev(orgId, projectId, { userId: req.user?.id || 1, closeDb: false });
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function unseedSample(req, res) {
    try {
        const orgId = getOrgId(req);
        const projectId = Number(req.body?.projectId || req.query?.projectId);
        const includeAll = String(req.query?.all || req.body?.all || '') === 'true';
        await verifyProjectInOrg(projectId, orgId);
        const { unseedEventDev } = await import('../../../scripts/seed-event-dev.js');
        const data = await unseedEventDev(orgId, projectId, { userId: req.user?.id || 1, includeAll, closeDb: false });
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}

export async function detachLineType(req, res) {
    try {
        getOrgId(req);
        const data = await eventService.detachLineTypeFromEventType(Number(req.params.id), Number(req.params.lineTypeId));
        res.json({ success: true, data });
    } catch (err) {
        handleError(res, err);
    }
}
