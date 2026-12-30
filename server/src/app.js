require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { authenticateFileAccess } = require('./middleware/authMiddleware');
const { resolveSafeUploadPath } = require('./utils/uploadConfig');
const { MEDIA_DIR } = require('./services/whatsappCloudService');
const { ensureChatTables } = require('./db/chatDb');

const app = express();

// Middleware
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

// Authenticated & Hardened File Downloads (/uploads/:filename)
app.get('/uploads/:filename', authenticateFileAccess, (req, res) => {
    const resolved = resolveSafeUploadPath(req.params.filename);
    if (!resolved) {
        return res.status(400).json({ message: 'Invalid or disallowed file request' });
    }

    if (!fs.existsSync(resolved.filePath)) {
        return res.status(404).json({ message: 'File not found' });
    }

    res.set({
        'Content-Type': resolved.contentType,
        'Content-Disposition': `attachment; filename="${resolved.safeName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, no-store'
    });

    return res.sendFile(resolved.filePath);
});

app.use('/uploads', authenticateFileAccess, (req, res) => {
    return res.status(403).json({ message: 'Access denied' });
});

// Static media for WhatsApp Live Chat inbound images/documents
app.use('/media', express.static(MEDIA_DIR));

// Routes
const authRoutes = require('./routes/authRoutes');
const projectRoutes = require('./routes/projectRoutes');
const employeeRoutes = require('./routes/employeeRoutes');
const taskRoutes = require('./routes/taskRoutes');
const clientRoutes = require('./routes/clientRoutes');
// const userRoutes = require('./routes/userRoutes'); // Removed non-existent route
const messageRoutes = require('./routes/messageRoutes');
const projectDataRoutes = require('./routes/projectDataRoutes');
const adminRoutes = require('./routes/adminRoutes'); // New Admin Routes
const walkinRoutes = require('./routes/walkinRoutes');
const monthlyReportRoutes = require('./routes/monthlyReportRoutes');
const chatRoutes = require('./routes/chatRoutes');
const webhookRoutes = require('./routes/webhookRoutes');


const { initScheduler: initBackupScheduler } = require('./services/backupService');
const { initScheduler: initTaskScheduler } = require('./services/schedulerService');
const { initKeepAlive } = require('./services/keepAliveService');

// Init Schedulers & Ensure Live Chat Tables
initBackupScheduler();
initTaskScheduler();
initKeepAlive();
ensureChatTables().catch((err) => console.error('[LiveChat] Failed to ensure chat tables on startup:', err.message));

app.use('/api/auth', authRoutes);
// app.use('/api/users', userRoutes); // Removed
app.use('/api/projects', projectRoutes);
app.use('/api/employees', employeeRoutes); // Keep existing employee routes
app.use('/api/client', clientRoutes); // Keep existing client routes
app.use('/api/tasks', (req, res, next) => { console.log('Route /api/tasks access'); next(); }, taskRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/project-data', projectDataRoutes);
app.use('/api/admin', adminRoutes); // Register Admin Routes
app.use('/api/emails', require('./routes/emailRoutes')); // Register Email Routes
app.use('/api/upload', require('./routes/uploadRoutes'));
app.use('/api/notifications', require('./routes/notificationRoutes'));
app.use('/api/tickets', require('./routes/ticketRoutes'));
app.use('/api/activities', require('./routes/activityRoutes'));
app.use('/api/walkins', walkinRoutes);
app.use('/api/monthly-reports', monthlyReportRoutes);
app.use('/api/chats', chatRoutes);
app.use('/api/webhook', webhookRoutes);


app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', message: 'Cookscape Backend is running' });
});

app.get('/api/env-debug', (req, res) => {
    res.json({
        VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY ? 'PRESENT' : 'MISSING',
        VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY ? 'PRESENT' : 'MISSING',
        PORT: process.env.PORT,
        NODE_ENV: process.env.NODE_ENV
    });
});

app.get('/api/health/smtp', async (req, res) => {
    const net = require('net');
    const dns = require('dns').promises;
    const { createTransporter } = require('./services/emailService');

    const host = 'smtp.gmail.com';
    const ports = [465, 587, 25, 2525];

    // 1. DNS Test
    const dnsStatus = await (async () => {
        try {
            const result = await dns.lookup(host);
            return { status: 'ok', address: result.address };
        } catch (err) {
            return { status: 'error', message: err.message };
        }
    })();

    // 2. Multi-Port TCP Test
    const portTests = await Promise.all(ports.map(port => new Promise((resolve) => {
        const socket = new net.Socket();
        const start = Date.now();
        socket.setTimeout(5000); // 5s is enough to see a block

        socket.on('connect', () => {
            const duration = Date.now() - start;
            socket.destroy();
            resolve({ port, status: 'OPEN', duration: `${duration}ms` });
        });

        socket.on('timeout', () => {
            socket.destroy();
            resolve({ port, status: 'BLOCKED (TIMEOUT)' });
        });

        socket.on('error', (err) => {
            socket.destroy();
            resolve({ port, status: 'BLOCKED (REFUSED)', error: err.message });
        });

        socket.connect(port, host);
    })));

    try {
        const transporter = createTransporter();
        const verifyPromise = transporter ? transporter.verify() : Promise.reject('No transporter');
        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Handshake timeout')), 10000));

        let smtpHandshake = 'SKIP';
        try {
            await Promise.race([verifyPromise, timeoutPromise]);
            smtpHandshake = 'SUCCESS';
        } catch (e) {
            smtpHandshake = `FAILED: ${e.message}`;
        }

        res.json({
            status: smtpHandshake === 'SUCCESS' ? 'ok' : 'error',
            render_tier_check: "Possible Blockage Detected",
            dns: dnsStatus,
            network_ports: portTests,
            smtp_handshake: smtpHandshake,
            environment: {
                SMTP_USER: process.env.SMTP_USER ? 'Set' : 'Missing',
                SMTP_PORT: process.env.SMTP_PORT || 'Default (465)'
            }
        });
    } catch (error) {
        res.status(500).json({ status: 'error', error: error.message });
    }
});

// Error handling
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({ error: 'Something went wrong!' });
});

// Serve Static Frontend (Production)
// Serve Static Frontend (Production)
// Serve static files from the React app (assuming build output is in ../../dist due to current folder structure: root/server/src/app.js)
const buildPath = path.join(__dirname, '../../dist');
app.use(express.static(buildPath));

// Catch-all handler for any request that doesn't match an API route
// Server Restart Triggered: VAPID Key Alignment
app.get('*', (req, res) => {
    // Ticket Comments Fix
    res.sendFile(path.join(buildPath, 'index.html'));
});

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
