import catchAsync from '../../utils/catchAsync.js';
import AppError from '../../utils/AppError.js';
import partyService from './partyService.js';
import partyBulkService from './partyBulkService.js';
import partyContactService from './partyContactService.js';

const parsePositiveId = (value, field) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) {
        throw new AppError(`${field} must be a positive integer`, 400);
    }
    return id;
};

const resolveScopeMode = (req) => req.query.party_type || req.body?.party_type || 'all';
const labelForScope = (scopeMode) => (scopeMode === 'client' ? 'Client' : scopeMode === 'vendor' ? 'Vendor' : 'Party');

/** GET /api/parties — List Master parties (filtered by party_type: all | client | vendor). */
export const listParties = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const { parties, total, page, limit } = await partyService.listParties(req.user.org_id, req.query, { scopeMode });
    if (scopeMode === 'client') return res.json({ success: true, clients: parties, parties, total, page, limit });
    if (scopeMode === 'vendor') return res.json({ success: true, vendors: parties, parties, total, page, limit });
    res.json({ success: true, parties, total, page, limit });
});

/** GET /api/parties/:id — Fetch a single Master party with contact persons and interactions. */
export const getParty = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const id = parsePositiveId(req.params.id, `${labelForScope(scopeMode)} ID`);
    const party = await partyService.getPartyById(req.user.org_id, id, { scopeMode });
    if (scopeMode === 'client') return res.json({ success: true, client: party, party });
    if (scopeMode === 'vendor') return res.json({ success: true, vendor: party, party });
    res.json({ success: true, party });
});

/** POST /api/parties — Create a new Master party. */
export const createParty = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const newId = await partyService.createParty(req.user.org_id, {
        ...req.body,
        interacted_by: req.user?.id
    }, { scopeMode, userId: req.user?.id });
    res.status(201).json({ success: true, message: `${labelForScope(scopeMode)} created successfully`, id: newId });
});

/** PUT /api/parties/:id — Update an existing Master party. */
export const updateParty = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const id = parsePositiveId(req.params.id, `${labelForScope(scopeMode)} ID`);
    await partyService.updateParty(req.user.org_id, id, {
        ...req.body,
        interacted_by: req.user?.id
    }, { scopeMode, userId: req.user?.id });
    res.json({ success: true, message: `${labelForScope(scopeMode)} updated successfully` });
});

/** POST /api/parties/:id/archive — Archive a Master party. */
export const archiveParty = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const id = parsePositiveId(req.params.id, 'Party ID');
    const party = await partyService.setPartyStatus(req.user.org_id, id, 'archived', {
        scopeMode,
        userId: req.user?.id,
        reason: req.body?.reason || null
    });
    res.json({ success: true, message: 'Party archived successfully', party });
});

/** POST /api/parties/:id/restore — Restore an archived Master party. */
export const restoreParty = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const id = parsePositiveId(req.params.id, 'Party ID');
    const party = await partyService.setPartyStatus(req.user.org_id, id, 'active', {
        scopeMode,
        userId: req.user?.id,
        reason: req.body?.reason || null
    });
    res.json({ success: true, message: 'Party restored successfully', party });
});

/** GET /api/parties/:id/changelog — List audit log entries for a Master party. */
export const getPartyChangeLog = catchAsync(async (req, res) => {
    const id = parsePositiveId(req.params.id, 'Party ID');
    const logs = await partyService.listPartyChangeLog(req.user.org_id, id);
    res.json({ success: true, logs });
});

/** DELETE /api/parties/:id — Delete a single Master party. */
export const deleteParty = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const id = parsePositiveId(req.params.id, `${labelForScope(scopeMode)} ID`);
    await partyService.deleteParties(req.user.org_id, [id], {
        scopeMode,
        requireMatch: true,
        reason: req.body?.reason || req.query?.reason || null,
        userId: req.user?.id
    });
    res.json({ success: true, message: `${labelForScope(scopeMode)} deleted successfully` });
});

/** DELETE /api/parties — Bulk delete Master parties by ids. */
export const deleteParties = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const { ids, reason } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
        throw new AppError(`Please provide an array of ${labelForScope(scopeMode).toLowerCase()} IDs`, 400);
    }
    await partyService.deleteParties(req.user.org_id, ids, {
        scopeMode,
        requireMatch: scopeMode === 'vendor',
        reason: reason || null,
        userId: req.user?.id
    });
    res.json({ success: true, message: `${labelForScope(scopeMode)}s deleted successfully` });
});

export const bulkUpload = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const rowsData = await partyBulkService.parseSpreadsheetBuffer(req.file);
    const report = await partyBulkService.bulkInsertParties(req.user.org_id, rowsData, {
        scopeMode,
        userId: req.user?.id
    });
    res.json({ success: true, report });
});

export const bulkValidate = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const rows = req.body.parties || req.body.clients || req.body.vendors;
    if (!rows || !Array.isArray(rows)) {
        throw new AppError('Invalid data', 400);
    }
    const validation = await partyBulkService.bulkValidateParties(req.user.org_id, rows, { scopeMode });
    res.json({ success: true, validation });
});

export const bulkJson = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const rows = req.body.parties || req.body.clients || req.body.vendors;
    if (!rows || !Array.isArray(rows) || rows.length === 0) {
        throw new AppError('Invalid data provided', 400);
    }
    const report = await partyBulkService.bulkInsertParties(req.user.org_id, rows, {
        scopeMode,
        userId: req.user?.id
    });
    res.json({ success: true, report });
});

export const batchSave = catchAsync(async (req, res) => {
    const scopeMode = resolveScopeMode(req);
    const { created = [], updated = [], deleted = [] } = req.body;
    const result = await partyBulkService.batchSaveParties(
        req.user.org_id,
        { created, updated, deleted },
        { scopeMode, userId: req.user?.id }
    );
    res.json({
        success: true,
        message: `${labelForScope(scopeMode)}s batch save completed successfully`,
        ...result
    });
});

/** GET /api/parties/:id/contacts — List active contact persons for a Master party. */
export const listPartyContactPersons = catchAsync(async (req, res) => {
    const partyId = parsePositiveId(req.params.id, 'Party ID');
    const contacts = await partyContactService.listContactPersons(req.user.org_id, partyId);
    res.json({ success: true, contacts });
});

function normalizePersonPayload(body = {}) {
    const payload = { ...body };
    if (body.contact_person !== undefined && body.name === undefined) payload.name = body.contact_person;
    if (body.responsibilities !== undefined && body.department === undefined) payload.department = body.responsibilities;
    if (body.mobile_no !== undefined && body.mobile === undefined) payload.mobile = body.mobile_no;
    return payload;
}

/** POST /api/parties/:id/contacts — Add a contact person to a Master party. */
export const addPartyContactPerson = catchAsync(async (req, res) => {
    const partyId = parsePositiveId(req.params.id, 'Party ID');
    const contact = await partyContactService.addContactPerson(
        req.user.org_id,
        partyId,
        normalizePersonPayload(req.body),
        { userId: req.user?.id }
    );
    res.status(201).json({ success: true, id: contact.id, contact });
});

/** PUT /api/parties/:id/contacts/:personId — Update a contact person on a Master party. */
export const updatePartyContactPerson = catchAsync(async (req, res) => {
    const partyId = parsePositiveId(req.params.id, 'Party ID');
    const personId = parsePositiveId(req.params.personId, 'Contact person ID');
    const contact = await partyContactService.updateContactPerson(
        req.user.org_id,
        partyId,
        personId,
        normalizePersonPayload(req.body),
        { userId: req.user?.id }
    );
    res.json({ success: true, contact, affectedRows: 1 });
});

/** PATCH /api/parties/:id/contacts/:personId/primary — Mark a contact person as primary for the party. */
export const setPrimaryPartyContactPerson = catchAsync(async (req, res) => {
    const partyId = parsePositiveId(req.params.id, 'Party ID');
    const personId = parsePositiveId(req.params.personId, 'Contact person ID');
    const contact = await partyContactService.setPrimaryContactPerson(req.user.org_id, partyId, personId, {
        userId: req.user?.id
    });
    res.json({ success: true, contact });
});

/** DELETE /api/parties/:id/contacts/:personId — Delete a contact person and any linked responsibilities. */
export const deletePartyContactPerson = catchAsync(async (req, res) => {
    const partyId = parsePositiveId(req.params.id, 'Party ID');
    const personId = parsePositiveId(req.params.personId, 'Contact person ID');

    await partyService.savePersonResponsibilities(personId, null);
    await partyContactService.deleteContactPerson(req.user.org_id, partyId, personId, {
        userId: req.user?.id,
        reason: req.body?.reason || req.query?.reason || null
    });
    res.json({ success: true, message: 'Contact person deleted successfully', affectedRows: 1 });
});

/** GET /api/projects/:id/org — Fetch project organization chart data. */
export const getOrgChart = catchAsync(async (req, res) => {
    const projectId = parsePositiveId(req.params.id, 'project_id');
    const data = await partyService.getProjectOrgChart(projectId);
    res.json({ success: true, ...data });
});

/** GET /api/projects/:id/parties — List parties linked to a project with contact persons. */
export const listProjectParties = catchAsync(async (req, res) => {
    const projectId = parsePositiveId(req.params.id, 'project_id');
    const result = await partyService.getProjectParties(projectId, req.query.fields, req.user.org_id);
    res.json({ success: true, ...result });
});

/** GET /api/projects/:id/parties/available — List Master CRM parties not yet linked to the project. */
export const listAvailableProjectParties = catchAsync(async (req, res) => {
    const projectId = parsePositiveId(req.params.id, 'project_id');
    const result = await partyService.getAvailableContactCandidates(req.user.org_id, projectId, req.query);
    res.json({ success: true, ...result });
});

/** POST /api/projects/:id/parties — Link Master CRM parties to a project. */
export const addProjectParties = catchAsync(async (req, res) => {
    const projectId = parsePositiveId(req.params.id, 'project_id');
    const body = req.body || {};
    const parties = Array.isArray(body.parties)
        ? body.parties
        : (body.contact_id !== undefined ? [body.contact_id] : []);
    if (parties.length === 0) {
        throw new AppError('contact_id or parties array is required and must not be empty', 400);
    }

    const linked = await partyService.linkContactsToProject(req.user.org_id, projectId, parties);
    const ppIds = linked.map(item => item.project_party_id);
    res.status(201).json({
        success: true,
        message: 'Parties added to project',
        pp_ids: ppIds,
        count: ppIds.length,
    });
});

/** DELETE /api/projects/:id/parties — Unlink parties from a project by pp_ids. */
export const removeProjectParties = catchAsync(async (req, res) => {
    const projectId = parsePositiveId(req.params.id, 'project_id');
    const { pp_ids } = req.body || {};
    if (!pp_ids || !Array.isArray(pp_ids) || pp_ids.length === 0) {
        throw new AppError('pp_ids array is required and must not be empty', 400);
    }

    const result = await partyService.removePartiesFromProject(projectId, pp_ids);
    res.json({
        success: true,
        message: 'Parties removed from project',
        deleted_count: result.deletedCount,
        deleted_pp_ids: result.deletedPvIds,
        ...(result.notFoundPvIds.length > 0 && { not_found_pp_ids: result.notFoundPvIds }),
    });
});

/** GET /api/projects/:id/parties/:contactId/members — List active contact persons for a linked project party with assignment status. */
export const listProjectPartyMembers = catchAsync(async (req, res) => {
    const projectId = parsePositiveId(req.params.id, 'project_id');
    const contactId = parsePositiveId(req.params.contactId, 'contact_id');
    const members = await partyService.getProjectPartyMembers(req.user.org_id, projectId, contactId);
    res.json({ success: true, members, count: members.length });
});

/** PUT /api/projects/:id/parties/:contactId/members — Assign/unassign team members for a linked project party. */
export const saveProjectPartyMembers = catchAsync(async (req, res) => {
    const projectId = parsePositiveId(req.params.id, 'project_id');
    const contactId = parsePositiveId(req.params.contactId, 'contact_id');
    const personIds = Array.isArray(req.body?.person_ids) ? req.body.person_ids : [];
    const result = await partyService.setProjectPartyMembers(req.user.org_id, projectId, contactId, personIds);
    res.json({ success: true, message: 'Team members updated successfully', ...result });
});

/** PUT /api/projects/:id/parties/persons/:personId/responsibilities — Save or clear project responsibilities for a contact person. */
export const updateProjectPersonResponsibilities = catchAsync(async (req, res) => {
    const projectId = parsePositiveId(req.params.id, 'project_id');
    const personId = parsePositiveId(req.params.personId, 'Contact person ID');
    const { projPartyId } = await partyService.resolveProjectPartyPerson(projectId, personId, req.user.org_id);
    const responsibilities = req.body?.responsibilities ?? null;
    await partyService.savePersonResponsibilities(personId, responsibilities, undefined, projPartyId);
    res.json({ success: true, message: 'Responsibilities updated successfully' });
});

export default {
    listParties,
    getParty,
    createParty,
    updateParty,
    archiveParty,
    restoreParty,
    getPartyChangeLog,
    deleteParty,
    deleteParties,
    bulkUpload,
    bulkValidate,
    bulkJson,
    batchSave,
    listPartyContactPersons,
    addPartyContactPerson,
    updatePartyContactPerson,
    setPrimaryPartyContactPerson,
    deletePartyContactPerson,
    getOrgChart,
    listProjectParties,
    listAvailableProjectParties,
    addProjectParties,
    removeProjectParties,
    listProjectPartyMembers,
    saveProjectPartyMembers,
    updateProjectPersonResponsibilities
};
