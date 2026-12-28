const express = require('express');
const router = express.Router();
const projectController = require('../controllers/projectController');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { createUploadMiddleware } = require('../utils/uploadConfig');

const upload = createUploadMiddleware('any');

const INTERNAL_ROLES = [
    'SUPER_ADMIN',
    'MANAGER',
    'VIEW_ONLY_ADMIN',
    'BUSINESS_HEAD',
    'CLIENT_RELATIONSHIP_EXECUTIVE',
    'LEAD_OPERATION',
    'EMPLOYEE',
    'SITE_SUPERVISOR'
];

const PROJECT_CREATORS = [
    'SUPER_ADMIN',
    'MANAGER',
    'BUSINESS_HEAD',
    'LEAD_OPERATION',
    'CLIENT_RELATIONSHIP_EXECUTIVE'
];

const PROJECT_MANAGERS = [
    'SUPER_ADMIN',
    'MANAGER',
    'BUSINESS_HEAD',
    'LEAD_OPERATION'
];

const PAYMENT_MANAGERS = [
    'SUPER_ADMIN',
    'MANAGER',
    'BUSINESS_HEAD'
];

// Public Magic Link lookup (returns only non-sensitive projectCode/name for client login prefill)
router.get('/magic-link/:code', projectController.verifyMagicLink);

// Require valid JWT authentication for all remaining project endpoints
router.use(authenticate);

router.get('/', authorize(...INTERNAL_ROLES), projectController.getProjects);
router.post('/', authorize(...PROJECT_CREATORS), upload, projectController.createProject); // Allow validated file uploads on create
router.post('/bulk', authorize(...PROJECT_MANAGERS, 'SITE_SUPERVISOR'), projectController.bulkCreateProjects);
router.post('/parse-location', authorize(...INTERNAL_ROLES), projectController.parseLocation);
router.get('/:id/access-link', authorize(...PROJECT_CREATORS), projectController.generateAccessLink);
router.get('/:id/payments', authorize(...PROJECT_MANAGERS, 'VIEW_ONLY_ADMIN'), projectController.getProjectPayments);
router.put('/:id/payment', authorize(...PAYMENT_MANAGERS), projectController.updateProjectPayment);
router.get('/:id', projectController.getProjectById);
router.put('/:id', authorize(...PROJECT_MANAGERS), upload, projectController.updateProject);
router.delete('/:id', authorize(...PAYMENT_MANAGERS), projectController.deleteProject);

module.exports = router;
