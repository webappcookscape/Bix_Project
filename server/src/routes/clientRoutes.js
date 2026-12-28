const express = require('express');
const router = express.Router();
const clientController = require('../controllers/clientController');
const { authenticate } = require('../middleware/authMiddleware');

router.post('/login', clientController.login);
router.get('/:projectId', authenticate, clientController.getProjectDetails);

module.exports = router;
