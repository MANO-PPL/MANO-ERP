import express from 'express';
import interactionController from './interactionController.js';
import { authenticateJWT, requireSystemPermission } from '../../middleware/auth.js';
import { generalLimiter } from '../../middleware/authLimiter.js';

const requireInteractionAccess = requireSystemPermission('parties');

// Standalone /api/interactions router
const router = express.Router();
router.use(generalLimiter);
router.use(authenticateJWT);
router.use(requireInteractionAccess);

router.get('/', interactionController.listInteractions);
router.post('/', interactionController.addInteraction);
router.post('/:interactionId/archive', interactionController.archiveInteraction);
router.post('/:interactionId/restore', interactionController.restoreInteraction);
router.delete('/:interactionId', interactionController.deleteInteraction);

export default router;

// Nested router for /api/parties/:id/interactions
export const partyInteractionRoutes = express.Router({ mergeParams: true });
partyInteractionRoutes.use(generalLimiter);
partyInteractionRoutes.use(authenticateJWT);
partyInteractionRoutes.use(requireInteractionAccess);
partyInteractionRoutes.get('/', interactionController.listInteractions);
partyInteractionRoutes.post('/', interactionController.addInteraction);
partyInteractionRoutes.post('/:interactionId/archive', interactionController.archiveInteraction);
partyInteractionRoutes.post('/:interactionId/restore', interactionController.restoreInteraction);
partyInteractionRoutes.delete('/:interactionId', interactionController.deleteInteraction);
