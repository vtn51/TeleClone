import { Router } from 'express';
import { deleteCallLog, getIceServers, listCalls } from '../controllers/call.controller';
import { protect } from '../middleware/auth.middleware';

const router = Router();

router.use(protect);

router.get('/ice-servers', getIceServers);
router.get('/', listCalls);
router.delete('/:id', deleteCallLog);

export default router;
