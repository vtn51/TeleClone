import { Router } from 'express';
import {
  addGroupMembers,
  clearConversationMessages,
  createGroup,
  createOrGetPrivateConversation,
  deleteConversation,
  getConversationById,
  getConversations,
  getOrCreateSavedMessages,
  leaveGroup,
  pinMessageInConversation,
  removeGroupMember,
  toggleArchiveConversation,
  toggleGroupAdmin,
  toggleMuteConversation,
  togglePinConversation,
  updateGroup,
} from '../controllers/conversation.controller';
import { protect } from '../middleware/auth.middleware';
import { validateBody } from '../middleware/validate.middleware';
import { imageUpload } from '../config/upload';
import {
  addGroupMembersSchema,
  createPrivateConversationSchema,
  pinMessageSchema,
  updateGroupSchema,
} from '../utils/validators';

const router = Router();

router.use(protect);

router.get('/', getConversations);
router.post('/saved', getOrCreateSavedMessages);
router.post('/private', validateBody(createPrivateConversationSchema), createOrGetPrivateConversation);
router.post('/group', imageUpload.single('groupImage'), createGroup);
router.get('/:id', getConversationById);
router.put('/:id', imageUpload.single('groupImage'), validateBody(updateGroupSchema), updateGroup);
router.post('/:id/members', validateBody(addGroupMembersSchema), addGroupMembers);
router.delete('/:id/members/:userId', removeGroupMember);
router.post('/:id/admins/:userId', toggleGroupAdmin);
router.delete('/:id/admins/:userId', toggleGroupAdmin);
router.post('/:id/leave', leaveGroup);
router.delete('/:id', deleteConversation);
router.patch('/:id/pin', togglePinConversation);
router.patch('/:id/pin-message', validateBody(pinMessageSchema), pinMessageInConversation);
router.delete('/:id/messages', clearConversationMessages);
router.patch('/:id/archive', toggleArchiveConversation);
router.patch('/:id/mute', toggleMuteConversation);

export default router;
