const express = require('express');
const router = express.Router();
const uploadController = require('../controllers/uploadController');
const projectDataController = require('../controllers/projectDataController');
const { authenticate, authorize } = require('../middleware/authMiddleware');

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

const WRITE_ROLES = [
    'SUPER_ADMIN',
    'MANAGER',
    'BUSINESS_HEAD',
    'LEAD_OPERATION',
    'EMPLOYEE',
    'SITE_SUPERVISOR'
];

router.use(authenticate);

// Upload
router.post('/upload', authorize(...WRITE_ROLES), uploadController.uploadMiddleware, uploadController.handleUpload);

// Images
router.get('/:projectId/images', projectDataController.getImages);
router.post('/:projectId/images', authorize(...WRITE_ROLES), projectDataController.addImage);
router.delete('/images/:id', authorize(...WRITE_ROLES), projectDataController.deleteImage);

// Documents
router.get('/:projectId/documents', projectDataController.getDocuments);
router.post('/:projectId/documents', authorize(...WRITE_ROLES), projectDataController.addDocument);
router.delete('/documents/:id', authorize(...WRITE_ROLES), projectDataController.deleteDocument);

module.exports = router;
