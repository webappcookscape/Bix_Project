const express = require('express');
const router = express.Router();
const chatController = require('../controllers/chatController');
const { authenticate, authorize } = require('../middleware/authMiddleware');

const READ_ROLES = [
    'SUPER_ADMIN',
    'MANAGER',
    'VIEW_ONLY_ADMIN',
    'BUSINESS_HEAD',
    'CLIENT_RELATIONSHIP_EXECUTIVE',
    'LEAD_OPERATION'
];

const WRITE_ROLES = [
    'SUPER_ADMIN',
    'MANAGER',
    'BUSINESS_HEAD',
    'CLIENT_RELATIONSHIP_EXECUTIVE',
    'LEAD_OPERATION'
];

router.use(authenticate);

router.get('/bot-status', authorize(...READ_ROLES), chatController.getBotStatus);
router.post('/bot-status', authorize(...WRITE_ROLES), chatController.setBotStatus);
router.get('/campaigns', authorize(...READ_ROLES), chatController.getCampaigns);

router.get('/', authorize(...READ_ROLES), chatController.getChats);
router.post('/contacts', authorize(...WRITE_ROLES), chatController.upsertContact);
router.get('/:contactId/messages', authorize(...READ_ROLES), chatController.getMessages);
router.post('/send', authorize(...WRITE_ROLES), chatController.sendMessage);
router.post('/send-template', authorize(...WRITE_ROLES), chatController.sendVisitorsReviewTemplate);
router.post('/react', authorize(...WRITE_ROLES), chatController.reactToMessage);
router.put('/messages/:id', authorize(...WRITE_ROLES), chatController.editMessage);
router.delete('/messages/:id', authorize(...WRITE_ROLES), chatController.deleteMessage);
router.post('/:contactId/read', authorize(...WRITE_ROLES), chatController.markAsRead);

module.exports = router;
