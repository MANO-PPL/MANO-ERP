import express from 'express';
import { authenticateWithTestBypass, requireNonClientWrites } from '../../middleware/auth.js';
import { generalLimiter } from '../../middleware/authLimiter.js';
import * as eventController from './eventController.js';

const router = express.Router();

router.use(generalLimiter);
router.use(authenticateWithTestBypass);
router.use(requireNonClientWrites);

router.get('/types', eventController.getEventTypes);
router.get('/stock-position', eventController.getStockPosition);
router.get('/party-passbook', eventController.getPartyPassbook);
router.get('/supplier-totals', eventController.getSupplierTotals);
router.get('/progress-totals', eventController.getProgressTotals);
router.get('/usage-totals', eventController.getUsageTotals);

router.get('/', eventController.listEvents);
router.post('/', eventController.createDraft);
router.get('/:id', eventController.getEvent);
router.put('/:id', eventController.updateDraft);
router.delete('/:id', eventController.deleteDraft);
router.post('/:id/validate', eventController.validateDraft);
router.post('/:id/post', eventController.postEvent);
router.post('/:id/reverse', eventController.reverseEvent);
router.post('/:id/correct', eventController.correctEvent);

export default router;
