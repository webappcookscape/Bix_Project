const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/authMiddleware');
const { createUploadMiddleware } = require('../utils/uploadConfig');

const uploadAny = createUploadMiddleware('any');

// Upload Endpoint (Authenticated + Strict Allowlist & Magic-Byte Validation)
router.post('/', authenticate, uploadAny, (req, res) => {
    try {
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ error: 'No files uploaded' });
        }

        const fileUrls = req.files.map(file => ({
            name: file.originalname,
            url: `/uploads/${file.filename}`, // Relative URL for frontend
            type: file.mimetype,
            size: (file.size / 1024).toFixed(1) + ' KB'
        }));

        res.json(fileUrls);
    } catch (error) {
        console.error('Upload error:', error);
        res.status(500).json({ error: 'File upload failed' });
    }
});

module.exports = router;
