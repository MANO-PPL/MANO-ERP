import catchAsync from '../../utils/catchAsync.js';
import AppError from '../../utils/AppError.js';
import interactionService from './interactionService.js';

const parsePositiveId = (value, field) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) {
        throw new AppError(`${field} must be a positive integer`, 400);
    }
    return id;
};

export const listInteractions = catchAsync(async (req, res) => {
    const query = { ...req.query };
    if (req.params.id) query.contact_id = parsePositiveId(req.params.id, 'Party ID');
    const rawCpId = req.query.cp_id || req.query.contact_person_id;
    if (rawCpId) {
        query.cp_id = parsePositiveId(rawCpId, 'Contact person ID');
    }
    const result = await interactionService.listInteractions(req.user.org_id, query);
    res.json({ success: true, ...result });
});

export const addInteraction = catchAsync(async (req, res) => {
    const contactId = req.params.id
        ? parsePositiveId(req.params.id, 'Party ID')
        : (req.body.contact_id ? parsePositiveId(req.body.contact_id, 'Party ID') : null);
    const rawCpId = req.body.cp_id || req.body.contact_person_id;
    const cpId = rawCpId ? parsePositiveId(rawCpId, 'Contact person ID') : null;

    if (!cpId && !contactId) {
        throw new AppError('cp_id is required', 400);
    }

    const newId = await interactionService.createInteraction(req.user.org_id, {
        ...req.body,
        contact_id: contactId,
        cp_id: cpId,
        interacted_by: req.user?.id
    });
    res.status(201).json({ success: true, message: 'Interaction added successfully', id: newId });
});

const extractInteractionTarget = (req) => {
    const contactId = req.params.id
        ? parsePositiveId(req.params.id, 'Party ID')
        : (req.query.contact_id ? parsePositiveId(req.query.contact_id, 'Party ID') : null);
    const rawCpId = req.query.cp_id || req.query.contact_person_id;
    const cpId = rawCpId ? parsePositiveId(rawCpId, 'Contact person ID') : null;
    const interactionId = parsePositiveId(req.params.interactionId, 'Interaction ID');
    return { contactId, cpId, interactionId };
};

export const deleteInteraction = catchAsync(async (req, res) => {
    const { contactId, cpId, interactionId } = extractInteractionTarget(req);
    await interactionService.deleteInteraction(req.user.org_id, { contactId, cpId }, interactionId);
    res.json({ success: true, message: 'Interaction deleted successfully' });
});

const handleStatusChange = (nextStatus, message) =>
    catchAsync(async (req, res) => {
        const { contactId, cpId, interactionId } = extractInteractionTarget(req);
        await interactionService.updateInteractionStatus(
            req.user.org_id,
            { contactId, cpId },
            interactionId,
            nextStatus
        );
        res.json({ success: true, message });
    });

export const archiveInteraction = handleStatusChange('archived', 'Interaction archived successfully');
export const restoreInteraction = handleStatusChange('active', 'Interaction restored successfully');

export default {
    listInteractions,
    addInteraction,
    deleteInteraction,
    archiveInteraction,
    restoreInteraction
};
