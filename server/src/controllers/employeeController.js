const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const prisma = new PrismaClient();

// Get only Business Heads
exports.getBusinessHeads = async (req, res) => {
    try {
        const bhs = await prisma.user.findMany({
            where: {
                role: {
                    in: ['MANAGER', 'BUSINESS_HEAD']
                },
                status: 'ACTIVE'
            },
            select: {
                id: true,
                name: true,
                role: true
            }
        });
        res.json(bhs);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Get only CREs
exports.getCREs = async (req, res) => {
    try {
        const cres = await prisma.user.findMany({
            where: {
                role: 'CLIENT_RELATIONSHIP_EXECUTIVE',
                status: 'ACTIVE'
            },
            select: {
                id: true,
                name: true
            }
        });
        res.json(cres);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Get all employees (excluding deleted)
exports.getEmployees = async (req, res) => {
    try {
        const employees = await prisma.user.findMany({
            where: {
                status: {
                    not: 'DELETED'
                }
            },
            select: {
                id: true,
                name: true,
                email: true,
                department: true,
                role: true,
                status: true,
                phone: true,
                createdAt: true
            }
        });
        res.json(employees);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// Create new employee
exports.createEmployee = async (req, res) => {
    try {
        const { password, name, email, phone, department, role, status } = req.body;

        if (!name || !email) {
            return res.status(400).json({ message: 'Name and email are required.', error: 'Name and email are required.' });
        }

        const normalizedEmail = String(email).trim().toLowerCase();
        const normalizedRole = (role || 'EMPLOYEE').toUpperCase();
        const normalizedStatus = (status || 'ACTIVE').toUpperCase();

        // Hash password if provided, else use default 'cookscape123'
        const passwordHash = await bcrypt.hash(password || 'cookscape123', 10);

        // If a soft-deleted user exists with this email, reactivate instead of failing unique constraint
        const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
        if (existing) {
            if (existing.status === 'DELETED') {
                const reactivated = await prisma.user.update({
                    where: { id: existing.id },
                    data: {
                        name: String(name).trim(),
                        phone: phone ? String(phone).trim() : null,
                        department: department ? String(department).trim() : null,
                        role: normalizedRole,
                        status: normalizedStatus,
                        passwordHash
                    }
                });
                const { passwordHash: _, ...result } = reactivated;
                return res.status(201).json(result);
            }
            return res.status(400).json({
                message: `An employee with email ${normalizedEmail} already exists.`,
                error: `An employee with email ${normalizedEmail} already exists.`
            });
        }

        const employee = await prisma.user.create({
            data: {
                name: String(name).trim(),
                email: normalizedEmail,
                phone: phone ? String(phone).trim() : null,
                department: department ? String(department).trim() : null,
                passwordHash,
                role: normalizedRole,
                status: normalizedStatus
            }
        });

        // Remove hash from response
        const { passwordHash: _, ...result } = employee;
        res.status(201).json(result);
    } catch (error) {
        if (error.code === 'P2002') {
            return res.status(400).json({ message: 'An employee with this email already exists.', error: 'An employee with this email already exists.' });
        }
        res.status(400).json({ message: error.message, error: error.message });
    }
};

// Update employee
exports.updateEmployee = async (req, res) => {
    try {
        const { password, name, email, phone, department, role, status } = req.body;
        const updateData = {};

        if (name !== undefined) updateData.name = String(name).trim();
        if (email !== undefined) updateData.email = String(email).trim().toLowerCase();
        if (phone !== undefined) updateData.phone = phone ? String(phone).trim() : null;
        if (department !== undefined) updateData.department = department ? String(department).trim() : null;
        if (role !== undefined) updateData.role = String(role).toUpperCase();
        if (status !== undefined) updateData.status = String(status).toUpperCase();

        if (password) {
            updateData.passwordHash = await bcrypt.hash(password, 10);
        }

        const employee = await prisma.user.update({
            where: { id: req.params.id },
            data: updateData
        });

        const { passwordHash: _, ...result } = employee;
        res.json(result);
    } catch (error) {
        if (error.code === 'P2002') {
            return res.status(400).json({ message: 'An employee with this email already exists.', error: 'An employee with this email already exists.' });
        }
        res.status(400).json({ message: error.message, error: error.message });
    }
};

// Delete employee (Soft Delete)
exports.deleteEmployee = async (req, res) => {
    try {
        await prisma.user.update({
            where: { id: req.params.id },
            data: { status: 'DELETED' }
        });
        res.json({ message: 'Employee marked as deleted' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};
// Bulk Create Employees
exports.bulkCreateEmployees = async (req, res) => {
    try {
        const users = req.body; // Array of user objects
        if (!Array.isArray(users) || users.length === 0) {
            return res.status(400).json({ error: "Invalid data format. Expected an array of users." });
        }

        const stats = { added: 0, skipped: 0, errors: [] };
        const newUsers = [];

        // 1. Identify Emails
        const inputEmails = users.filter(u => u.email).map(u => u.email);

        // 2. Find Existing Users
        const existingUsers = await prisma.user.findMany({
            where: { email: { in: inputEmails } },
            select: { email: true }
        });
        const existingEmailSet = new Set(existingUsers.map(u => u.email));

        // 3. Process Input
        for (const user of users) {
            if (!user.email || !user.name || !user.role) {
                stats.errors.push(`Row missing required fields: ${user.email || 'No Email'}`);
                continue;
            }

            if (existingEmailSet.has(user.email)) {
                stats.skipped++;
                continue;
            }

            // Hash Password
            const passwordHash = await bcrypt.hash(user.password || 'Orbix@123', 10);

            newUsers.push({
                name: user.name,
                email: user.email,
                role: user.role, // "EMPLOYEE", "MANAGER" etc.
                department: user.department || null,
                phone: user.phone || null,
                passwordHash,
                status: 'ACTIVE'
            });
        }

        // 4. Batch Insert
        if (newUsers.length > 0) {
            // SQLite supports createMany
            const result = await prisma.user.createMany({
                data: newUsers
            });
            stats.added = result.count;
        }

        res.json({ success: true, ...stats });

    } catch (error) {
        console.error("Bulk Import Error:", error);
        res.status(500).json({ error: "Bulk import failed: " + error.message });
    }
};
