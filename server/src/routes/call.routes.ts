import { Router } from 'express';
import { deleteCallLog, listCalls } from '../controllers/call.controller';
import { protect } from '../middleware/auth.middleware';

const router = Router();

router.use(protect);

router.get('/', listCalls);
router.delete('/:id', deleteCallLog);

export default router;
