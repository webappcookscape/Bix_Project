const { createUploadMiddleware } = require('../utils/uploadConfig');

exports.uploadMiddleware = createUploadMiddleware('single', 'file');

exports.handleUpload = (req, res) => {
    if (!req.file) {
        return res.status(400).json({ message: 'No file uploaded' });
    }
    // Return relative path for frontend access
    const fileUrl = `/uploads/${req.file.filename}`;
    res.json({ url: fileUrl, filename: req.file.filename, originalName: req.file.originalname });
};
