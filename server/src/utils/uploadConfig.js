const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');

const UPLOAD_DIR = path.resolve(__dirname, '../../uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_FILES = 10;

// Strict allowlist of safe extensions, permitted MIME types, and served Content-Types.
// Explicitly excludes active/executable/scriptable formats (html, svg, js, php, exe, sh, xml, etc.).
const ALLOWED_FILE_TYPES = {
    '.jpg': {
        mimes: new Set(['image/jpeg', 'image/pjpeg']),
        contentType: 'image/jpeg',
        validator: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
    },
    '.jpeg': {
        mimes: new Set(['image/jpeg', 'image/pjpeg']),
        contentType: 'image/jpeg',
        validator: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
    },
    '.png': {
        mimes: new Set(['image/png']),
        contentType: 'image/png',
        validator: (buf) =>
            buf.length >= 8 &&
            buf[0] === 0x89 &&
            buf[1] === 0x50 &&
            buf[2] === 0x4e &&
            buf[3] === 0x47 &&
            buf[4] === 0x0d &&
            buf[5] === 0x0a &&
            buf[6] === 0x1a &&
            buf[7] === 0x0a
    },
    '.gif': {
        mimes: new Set(['image/gif']),
        contentType: 'image/gif',
        validator: (buf) =>
            buf.length >= 6 &&
            (buf.subarray(0, 6).toString('ascii') === 'GIF87a' ||
                buf.subarray(0, 6).toString('ascii') === 'GIF89a')
    },
    '.webp': {
        mimes: new Set(['image/webp']),
        contentType: 'image/webp',
        validator: (buf) =>
            buf.length >= 12 &&
            buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
            buf.subarray(8, 12).toString('ascii') === 'WEBP'
    },
    '.pdf': {
        mimes: new Set(['application/pdf']),
        contentType: 'application/pdf',
        validator: (buf) => buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-'
    },
    '.doc': {
        mimes: new Set(['application/msword', 'application/octet-stream']),
        contentType: 'application/msword',
        validator: (buf) =>
            buf.length >= 4 &&
            buf[0] === 0xd0 &&
            buf[1] === 0xcf &&
            buf[2] === 0x11 &&
            buf[3] === 0xe0
    },
    '.docx': {
        mimes: new Set([
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/zip',
            'application/octet-stream'
        ]),
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        validator: (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
    },
    '.xls': {
        mimes: new Set(['application/vnd.ms-excel', 'application/octet-stream']),
        contentType: 'application/vnd.ms-excel',
        validator: (buf) =>
            buf.length >= 4 &&
            buf[0] === 0xd0 &&
            buf[1] === 0xcf &&
            buf[2] === 0x11 &&
            buf[3] === 0xe0
    },
    '.xlsx': {
        mimes: new Set([
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/zip',
            'application/octet-stream'
        ]),
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        validator: (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
    },
    '.ppt': {
        mimes: new Set(['application/vnd.ms-powerpoint', 'application/octet-stream']),
        contentType: 'application/vnd.ms-powerpoint',
        validator: (buf) =>
            buf.length >= 4 &&
            buf[0] === 0xd0 &&
            buf[1] === 0xcf &&
            buf[2] === 0x11 &&
            buf[3] === 0xe0
    },
    '.pptx': {
        mimes: new Set([
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'application/zip',
            'application/octet-stream'
        ]),
        contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        validator: (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
    },
    '.txt': {
        mimes: new Set(['text/plain']),
        contentType: 'text/plain; charset=utf-8',
        validator: (buf) => isSafeTextBuffer(buf)
    },
    '.csv': {
        mimes: new Set(['text/csv', 'application/csv', 'application/vnd.ms-excel', 'text/plain']),
        contentType: 'text/csv; charset=utf-8',
        validator: (buf) => isSafeTextBuffer(buf)
    },
    '.dwg': {
        mimes: new Set([
            'image/vnd.dwg',
            'application/acad',
            'application/x-acad',
            'application/dwg',
            'application/octet-stream'
        ]),
        contentType: 'application/acad',
        validator: (buf) => buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'AC10'
    },
    '.obj': {
        mimes: new Set(['model/obj', 'text/plain', 'application/octet-stream']),
        contentType: 'text/plain; charset=utf-8',
        validator: (buf) => isSafeTextBuffer(buf)
    },
    '.gltf': {
        mimes: new Set(['model/gltf+json', 'application/json', 'application/octet-stream']),
        contentType: 'model/gltf+json',
        validator: (buf) => isSafeTextBuffer(buf)
    }
};

function hasExecutableSignature(buf) {
    if (!buf || buf.length < 2) return false;
    // MZ (Windows PE/EXE), ELF, Mach-O, Shebang (#!)
    if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
    if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true;
    if (buf[0] === 0x23 && buf[1] === 0x21) return true;
    return false;
}

function isSafeTextBuffer(buf) {
    if (!buf || buf.length === 0) return true;
    if (hasExecutableSignature(buf)) return false;
    // Reject binary null bytes and active HTML/script/PHP/SVG payloads
    if (buf.includes(0x00)) return false;
    const preview = buf.subarray(0, 4096).toString('utf8');
    const dangerousPattern = /<\s*(?:!doctype\s+html|html|head|body|script|iframe|object|embed|svg|link|meta|style|\?php)\b/i;
    return !dangerousPattern.test(preview);
}

function getSafeExtension(originalname) {
    if (typeof originalname !== 'string') return null;
    const base = path.basename(originalname).trim();
    const ext = path.extname(base).toLowerCase();
    return Object.prototype.hasOwnProperty.call(ALLOWED_FILE_TYPES, ext) ? ext : null;
}

function removeUploadedFiles(files) {
    for (const file of files) {
        if (file?.path) {
            try {
                if (fs.existsSync(file.path)) {
                    fs.unlinkSync(file.path);
                }
            } catch (err) {
                console.error('[Upload Security] Failed to clean up rejected file:', err.message);
            }
        }
    }
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
        const safeExt = getSafeExtension(file.originalname);
        if (!safeExt) {
            const err = new Error('Unsupported file extension');
            err.code = 'INVALID_FILE_TYPE';
            return cb(err);
        }
        const uniqueName = `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${safeExt}`;
        cb(null, uniqueName);
    }
});

const fileFilter = (req, file, cb) => {
    const safeExt = getSafeExtension(file.originalname);
    if (!safeExt) {
        const err = new Error('Unsupported file type. Only allowed images, documents, and CAD files are permitted.');
        err.code = 'INVALID_FILE_TYPE';
        return cb(err, false);
    }

    const rule = ALLOWED_FILE_TYPES[safeExt];
    const mime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
    if (!rule.mimes.has(mime)) {
        const err = new Error('File MIME type does not match allowed file extension.');
        err.code = 'INVALID_FILE_TYPE';
        return cb(err, false);
    }

    return cb(null, true);
};

const multerInstance = multer({
    storage,
    limits: {
        fileSize: MAX_FILE_SIZE,
        files: MAX_FILES
    },
    fileFilter
});

function validateSingleFileOnDisk(file) {
    const safeExt = getSafeExtension(file.filename || file.originalname);
    if (!safeExt) return false;
    const rule = ALLOWED_FILE_TYPES[safeExt];

    const fd = fs.openSync(file.path, 'r');
    try {
        const sample = Buffer.alloc(4096);
        const bytesRead = fs.readSync(fd, sample, 0, sample.length, 0);
        const buf = sample.subarray(0, bytesRead);
        return rule.validator(buf);
    } finally {
        fs.closeSync(fd);
    }
}

function createUploadMiddleware(mode = 'any', fieldName = 'file') {
    const handler = mode === 'single' ? multerInstance.single(fieldName) : multerInstance.any();

    return (req, res, next) => {
        handler(req, res, (err) => {
            if (err) {
                if (err instanceof multer.MulterError) {
                    const message =
                        err.code === 'LIMIT_FILE_SIZE'
                            ? 'File exceeds maximum allowed size of 10MB.'
                            : err.code === 'LIMIT_FILE_COUNT'
                                ? 'Too many files uploaded in a single request.'
                                : 'Invalid file upload request.';
                    return res.status(400).json({ error: message });
                }
                if (err.code === 'INVALID_FILE_TYPE') {
                    return res.status(400).json({ error: err.message });
                }
                return res.status(400).json({ error: 'File upload failed.' });
            }

            const uploadedFiles = [];
            if (req.file) uploadedFiles.push(req.file);
            if (Array.isArray(req.files)) uploadedFiles.push(...req.files);

            try {
                for (const file of uploadedFiles) {
                    if (!validateSingleFileOnDisk(file)) {
                        removeUploadedFiles(uploadedFiles);
                        return res.status(400).json({
                            error: 'Uploaded file content does not match its declared file type or contains disallowed content.'
                        });
                    }
                }
            } catch (validationErr) {
                removeUploadedFiles(uploadedFiles);
                return res.status(400).json({ error: 'Failed to validate uploaded file.' });
            }

            return next();
        });
    };
}

function resolveSafeUploadPath(filename) {
    if (typeof filename !== 'string' || !filename.trim()) return null;
    // Block directory traversal, path separators, null bytes, or hidden files
    if (
        filename.includes('\0') ||
        filename.includes('/') ||
        filename.includes('\\') ||
        filename.includes('..') ||
        filename.startsWith('.')
    ) {
        return null;
    }

    const safeExt = getSafeExtension(filename);
    if (!safeExt) return null;

    const resolved = path.resolve(UPLOAD_DIR, filename);
    if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
        return null;
    }

    return {
        filePath: resolved,
        ext: safeExt,
        contentType: ALLOWED_FILE_TYPES[safeExt].contentType,
        safeName: path.basename(resolved)
    };
}

module.exports = {
    UPLOAD_DIR,
    ALLOWED_FILE_TYPES,
    createUploadMiddleware,
    resolveSafeUploadPath
};
