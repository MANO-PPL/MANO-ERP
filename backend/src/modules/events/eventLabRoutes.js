import express from 'express';
import { authenticateWithTestBypass } from '../../middleware/auth.js';
import { requireDevLabClearance } from '../../middleware/devLabGuard.js';
import * as labController from './eventLabController.js';

const router = express.Router();

// Event Kernel Dev Lab routes require valid JWT AND multi-door clearance
router.use(authenticateWithTestBypass);
router.use(requireDevLabClearance);

router.get('/projects', labController.listProjects);
router.get('/project-entities', labController.getProjectEntities);
router.get('/types', labController.getEventTypes);
router.post('/types', labController.createEventType);
router.delete('/types/:id', labController.deleteEventType);
router.post('/types/:id/line-types', labController.attachLineType);
router.delete('/types/:id/line-types/:lineTypeId', labController.detachLineType);
router.get('/line-types', labController.listLineTypes);
router.post('/line-types', labController.createLineType);

router.get('/stock-position', labController.getStockPosition);
router.get('/party-passbook', labController.getPartyPassbook);
router.get('/supplier-totals', labController.getSupplierTotals);
router.get('/progress-totals', labController.getProgressTotals);
router.get('/usage-totals', labController.getUsageTotals);
router.get('/integrity', labController.checkIntegrity);
router.post('/seed-sample', labController.seedSample);
router.delete('/seed-sample', labController.unseedSample);
router.post('/run-tests', labController.runTests);

router.get('/', labController.listEvents);
router.post('/', labController.createDraft);
router.get('/:id', labController.getEvent);
router.get('/:id/raw', labController.getRawEvent);
router.put('/:id', labController.updateDraft);
router.delete('/:id', labController.deleteDraft);
router.post('/:id/validate', labController.validateDraft);
router.post('/:id/post', labController.postEvent);
router.post('/:id/reverse', labController.reverseEvent);
router.post('/:id/correct', labController.correctEvent);

export default router;
