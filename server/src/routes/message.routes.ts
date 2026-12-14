import { Router } from 'express';
import {
  deleteMessage,
  editMessage,
  forwardMessage,
  getMessages,
  markConversationRead,
  reactToMessage,
  sendMessage,
  uploadMessageFiles,
  votePoll,
} from '../controllers/message.controller';
import { protect } from '../middleware/auth.middleware';
import { validateBody } from '../middleware/validate.middleware';
import { attachmentUpload } from '../config/upload';
import {
  editMessageSchema,
  forwardMessageSchema,
  reactMessageSchema,
  sendMessageSchema,
  votePollSchema,
} from '../utils/validators';

const router = Router();

router.use(protect);

router.post('/upload', attachmentUpload.array('files', 10), uploadMessageFiles);
router.post('/', validateBody(sendMessageSchema), sendMessage);
router.post('/read/:conversationId', markConversationRead);
router.get('/:conversationId', getMessages);
router.patch('/:id', validateBody(editMessageSchema), editMessage);
router.delete('/:id', deleteMessage);
router.post('/:id/react', validateBody(reactMessageSchema), reactToMessage);
router.post('/:id/vote', validateBody(votePollSchema), votePoll);
router.post('/:id/forward', validateBody(forwardMessageSchema), forwardMessage);

export default router;
