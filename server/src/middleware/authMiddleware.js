const jwt = require('jsonwebtoken');
const getJwtSecret = () => process.env.JWT_SECRET || 'super_secret_jwt_key';
const AUTH_COOKIE_NAME = 'cookscape_session';

const parseCookies = (cookieHeader) => {
    if (!cookieHeader || typeof cookieHeader !== 'string') return {};
    return cookieHeader.split(';').reduce((acc, part) => {
        const idx = part.indexOf('=');
        if (idx === -1) return acc;
        const key = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        if (key) {
            try {
                acc[key] = decodeURIComponent(val);
            } catch {
                acc[key] = val;
            }
        }
        return acc;
    }, {});
};

const extractToken = (req, { allowCookie = false } = {}) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        return authHeader.split(' ')[1];
    }
    if (allowCookie) {
        const cookies = parseCookies(req.headers.cookie);
        if (cookies[AUTH_COOKIE_NAME]) {
            return cookies[AUTH_COOKIE_NAME];
        }
    }
    return null;
};

exports.setAuthCookie = (res, req, token, maxAgeMs = 30 * 24 * 60 * 60 * 1000) => {
    const isSecure = Boolean(req?.secure || req?.headers?.['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production');
    res.cookie(AUTH_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecure,
        path: '/',
        maxAge: maxAgeMs
    });
};

exports.clearAuthCookie = (res, req) => {
    const isSecure = Boolean(req?.secure || req?.headers?.['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production');
    res.clearCookie(AUTH_COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecure,
        path: '/'
    });
};

// Main authentication middleware (Bearer header)
exports.authenticate = (req, res, next) => {
    const token = extractToken(req, { allowCookie: false });
    if (!token) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const decoded = jwt.verify(token, getJwtSecret());
        req.user = decoded; // { id, role, name, ... }
        next();
    } catch (error) {
        return res.status(401).json({ message: 'Invalid or expired token' });
    }
};

// Upload/file download authentication middleware (accepts Bearer header OR HttpOnly session cookie)
exports.authenticateFileAccess = (req, res, next) => {
    const token = extractToken(req, { allowCookie: true });
    if (!token) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const decoded = jwt.verify(token, getJwtSecret());
        req.user = decoded;
        next();
    } catch (error) {
        return res.status(401).json({ message: 'Invalid or expired token' });
    }
};

// Role-based authorization middleware
exports.authorize = (...roles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: 'Authentication first' });
        }

        // Use consistent casing (upperCase roles in schema)
        const userRole = (req.user.role || '').toUpperCase();
        const allowedRoles = roles.map(r => r.toUpperCase());

        if (!allowedRoles.includes(userRole)) {
            return res.status(403).json({ message: 'Access denied: insufficient permissions' });
        }
        next();
    };
};
