const { getPool } = require('../db/chatDb');
const whatsappCloud = require('../services/whatsappCloudService');
const { sendReviewTemplate } = require('../services/whatsappService');

const getMessagePreview = (type, content) => {
    if (type === 'image') return '📷 Image';
    if (type === 'document') {
        const parts = String(content || '').split('|');
        return `📄 ${parts[1] || 'Document'}`;
    }
    if (type === 'contacts') return '👤 Contact';
    return String(content || '').slice(0, 120);
};

const isScopedCRE = (req) => (req.user?.role || '').toUpperCase() === 'CLIENT_RELATIONSHIP_EXECUTIVE';

const canAccessContact = (req, contact) => {
    if (!contact) return false;
    if (isScopedCRE(req)) {
        return contact.cre_id === req.user.id;
    }
    return true;
};

exports.getChats = async (req, res) => {
    try {
        const db = getPool();
        const { unread, campaignId } = req.query;

        const params = [];
        const joins = [];
        const where = [`NULLIF(TRIM(c.phone), '') IS NOT NULL`];

        if (isScopedCRE(req)) {
            params.push(req.user.id);
            where.push(`c.cre_id = $${params.length}`);
        }

        if (campaignId && String(campaignId).trim() !== '') {
            params.push(parseInt(campaignId, 10));
            joins.push(`INNER JOIN campaign_contacts cc ON cc.contact_id = c.id AND cc.campaign_id = $${params.length}`);
        }

        const unreadFilterClause = unread === 'true'
            ? `HAVING COALESCE(SUM(CASE WHEN m.direction = 'inbound' AND m.is_read = false THEN 1 ELSE 0 END), 0) > 0`
            : '';

        const sql = `
            SELECT
                c.id,
                c.name,
                c.phone,
                c.last_message,
                c.last_message_at,
                c.bot_state,
                c.bot_data,
                c.bot_enabled,
                COALESCE(SUM(CASE WHEN m.direction = 'inbound' AND m.is_read = false THEN 1 ELSE 0 END), 0)::int AS unread_count
            FROM contacts c
            ${joins.join('\n')}
            LEFT JOIN chat_messages m ON m.contact_id = c.id
            WHERE ${where.join(' AND ')}
            GROUP BY c.id
            ${unreadFilterClause}
            ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC
        `;

        const result = await db.query(sql, params);
        res.json(result.rows);
    } catch (error) {
        console.error('[LiveChat] getChats error:', error);
        res.status(500).json({ error: 'Failed to load chats' });
    }
};

exports.getCampaigns = async (req, res) => {
    try {
        const db = getPool();
        const result = await db.query('SELECT id, name, created_at FROM campaigns ORDER BY id DESC');
        res.json(result.rows);
    } catch (error) {
        console.error('[LiveChat] getCampaigns error:', error);
        res.status(500).json({ error: 'Failed to load campaigns' });
    }
};

exports.getMessages = async (req, res) => {
    try {
        const db = getPool();
        const contactId = parseInt(req.params.contactId, 10);
        if (Number.isNaN(contactId)) {
            return res.status(400).json({ error: 'Invalid contactId' });
        }

        if (isScopedCRE(req)) {
            const cRes = await db.query('SELECT id, cre_id FROM contacts WHERE id = $1', [contactId]);
            if (!canAccessContact(req, cRes.rows[0])) {
                return res.status(403).json({ error: 'Access denied' });
            }
        }

        const sql = `
            SELECT
                m.*,
                parent.content AS parent_content,
                parent.type AS parent_type,
                parent.direction AS parent_direction
            FROM chat_messages m
            LEFT JOIN chat_messages parent
                ON m.parent_message_id IS NOT NULL
                AND m.parent_message_id = parent.message_id
            WHERE m.contact_id = $1
            ORDER BY m.created_at ASC, m.id ASC
        `;

        const result = await db.query(sql, [contactId]);
        res.json(result.rows);
    } catch (error) {
        console.error('[LiveChat] getMessages error:', error);
        res.status(500).json({ error: 'Failed to load messages' });
    }
};

exports.sendMessage = async (req, res) => {
    try {
        const db = getPool();
        const { contactId, body, parentMessageId = null } = req.body;
        const parsedContactId = parseInt(contactId, 10);

        if (Number.isNaN(parsedContactId) || !body || !String(body).trim()) {
            return res.status(400).json({ error: 'contactId and message body are required' });
        }

        const contactRes = await db.query('SELECT id, phone, name, cre_id FROM contacts WHERE id = $1', [parsedContactId]);
        const contact = contactRes.rows[0];
        if (!contact || !contact.phone) {
            return res.status(404).json({ error: 'Contact with valid phone not found' });
        }
        if (!canAccessContact(req, contact)) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const cleanBody = String(body).trim();
        const waRes = await whatsappCloud.sendTextMessage({
            to: contact.phone,
            body: cleanBody,
            parentMessageId
        });

        const status = waRes.success ? 'sent' : 'failed';
        const messageId = waRes.messageId || `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        const insertRes = await db.query(
            `INSERT INTO chat_messages (contact_id, direction, type, content, status, message_id, parent_message_id, is_read)
             VALUES ($1, 'outbound', 'text', $2, $3, $4, $5, true)
             RETURNING *`,
            [parsedContactId, cleanBody, status, messageId, parentMessageId]
        );

        await db.query(
            `UPDATE contacts SET last_message = $1, last_message_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
            [getMessagePreview('text', cleanBody), parsedContactId]
        );

        if (!waRes.success) {
            return res.status(502).json({
                error: waRes.error?.error?.message || 'WhatsApp API send failed',
                message: insertRes.rows[0]
            });
        }

        res.status(201).json(insertRes.rows[0]);
    } catch (error) {
        console.error('[LiveChat] sendMessage error:', error);
        res.status(500).json({ error: 'Failed to send message' });
    }
};

exports.reactToMessage = async (req, res) => {
    try {
        const db = getPool();
        const { contactId, messageId, emoji } = req.body;
        const parsedContactId = parseInt(contactId, 10);

        if (Number.isNaN(parsedContactId) || !messageId) {
            return res.status(400).json({ error: 'contactId and messageId are required' });
        }

        const contactRes = await db.query('SELECT id, phone, cre_id FROM contacts WHERE id = $1', [parsedContactId]);
        const contact = contactRes.rows[0];
        if (!contact || !contact.phone) {
            return res.status(404).json({ error: 'Contact not found' });
        }
        if (!canAccessContact(req, contact)) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const waRes = await whatsappCloud.sendReaction({
            to: contact.phone,
            messageId,
            emoji: emoji || ''
        });

        if (!waRes.success) {
            return res.status(502).json({ error: waRes.error?.error?.message || 'Failed to send reaction' });
        }

        const updated = await db.query(
            `UPDATE chat_messages SET reaction = $1 WHERE message_id = $2 AND contact_id = $3 RETURNING *`,
            [emoji || null, messageId, parsedContactId]
        );

        res.json(updated.rows[0] || { success: true, reaction: emoji || null });
    } catch (error) {
        console.error('[LiveChat] reactToMessage error:', error);
        res.status(500).json({ error: 'Failed to update reaction' });
    }
};

exports.editMessage = async (req, res) => {
    try {
        const db = getPool();
        const id = parseInt(req.params.id, 10);
        const { content } = req.body;

        if (Number.isNaN(id) || !content || !String(content).trim()) {
            return res.status(400).json({ error: 'Valid message id and content are required' });
        }

        const existingRes = await db.query(
            `SELECT m.*, c.cre_id AS contact_cre_id
             FROM chat_messages m
             JOIN contacts c ON c.id = m.contact_id
             WHERE m.id = $1`,
            [id]
        );
        const existing = existingRes.rows[0];
        if (!existing) {
            return res.status(404).json({ error: 'Message not found' });
        }
        if (isScopedCRE(req) && existing.contact_cre_id !== req.user.id) {
            return res.status(403).json({ error: 'Access denied' });
        }
        if (existing.direction !== 'outbound' || existing.type !== 'text' || existing.is_deleted) {
            return res.status(400).json({ error: 'Only non-deleted outbound text messages can be edited' });
        }

        const updated = await db.query(
            `UPDATE chat_messages SET content = $1, is_edited = true WHERE id = $2 RETURNING *`,
            [String(content).trim(), id]
        );

        res.json(updated.rows[0]);
    } catch (error) {
        console.error('[LiveChat] editMessage error:', error);
        res.status(500).json({ error: 'Failed to edit message' });
    }
};

exports.deleteMessage = async (req, res) => {
    try {
        const db = getPool();
        const id = parseInt(req.params.id, 10);
        const mode = (req.query.mode || req.body?.mode || 'everyone').toLowerCase();

        if (Number.isNaN(id)) {
            return res.status(400).json({ error: 'Invalid message id' });
        }

        if (isScopedCRE(req)) {
            const ownerRes = await db.query(
                `SELECT c.cre_id FROM chat_messages m JOIN contacts c ON c.id = m.contact_id WHERE m.id = $1`,
                [id]
            );
            if (!ownerRes.rows[0]) {
                return res.status(404).json({ error: 'Message not found' });
            }
            if (ownerRes.rows[0].cre_id !== req.user.id) {
                return res.status(403).json({ error: 'Access denied' });
            }
        }

        if (mode === 'me') {
            const deleted = await db.query('DELETE FROM chat_messages WHERE id = $1 RETURNING id', [id]);
            if (deleted.rowCount === 0) {
                return res.status(404).json({ error: 'Message not found' });
            }
            return res.json({ deleted: true, mode: 'me', id });
        }

        const updated = await db.query(
            `UPDATE chat_messages SET is_deleted = true, content = '🚫 This message was deleted', reaction = NULL WHERE id = $1 RETURNING *`,
            [id]
        );
        if (updated.rowCount === 0) {
            return res.status(404).json({ error: 'Message not found' });
        }

        res.json({ deleted: true, mode: 'everyone', message: updated.rows[0] });
    } catch (error) {
        console.error('[LiveChat] deleteMessage error:', error);
        res.status(500).json({ error: 'Failed to delete message' });
    }
};

exports.markAsRead = async (req, res) => {
    try {
        const db = getPool();
        const contactId = parseInt(req.params.contactId, 10);
        if (Number.isNaN(contactId)) {
            return res.status(400).json({ error: 'Invalid contactId' });
        }

        if (isScopedCRE(req)) {
            const cRes = await db.query('SELECT id, cre_id FROM contacts WHERE id = $1', [contactId]);
            if (!canAccessContact(req, cRes.rows[0])) {
                return res.status(403).json({ error: 'Access denied' });
            }
        }

        await db.query(
            `UPDATE chat_messages SET is_read = true WHERE contact_id = $1 AND direction = 'inbound' AND is_read = false`,
            [contactId]
        );

        res.json({ success: true });
    } catch (error) {
        console.error('[LiveChat] markAsRead error:', error);
        res.status(500).json({ error: 'Failed to mark messages as read' });
    }
};

exports.getBotStatus = async (req, res) => {
    try {
        const db = getPool();
        const result = await db.query(`SELECT value FROM chat_settings WHERE key = 'bot_enabled'`);
        const enabled = Boolean(result.rows[0]?.value?.enabled);
        res.json({ enabled });
    } catch (error) {
        console.error('[LiveChat] getBotStatus error:', error);
        res.status(500).json({ error: 'Failed to fetch bot status' });
    }
};

exports.setBotStatus = async (req, res) => {
    try {
        const db = getPool();
        const enabled = Boolean(req.body?.enabled);
        await db.query(
            `INSERT INTO chat_settings (key, value, updated_at)
             VALUES ('bot_enabled', $1::jsonb, CURRENT_TIMESTAMP)
             ON CONFLICT (key) DO UPDATE SET value = $1::jsonb, updated_at = CURRENT_TIMESTAMP`,
            [JSON.stringify({ enabled })]
        );
        res.json({ enabled });
    } catch (error) {
        console.error('[LiveChat] setBotStatus error:', error);
        res.status(500).json({ error: 'Failed to update bot status' });
    }
};

exports.upsertContact = async (req, res) => {
    try {
        const db = getPool();
        const { name, phone } = req.body;
        const cleanPhone = whatsappCloud.normalizePhone(phone);

        if (!cleanPhone || cleanPhone.length < 10) {
            return res.status(400).json({ error: 'Valid phone number is required' });
        }

        const cleanName = String(name || cleanPhone).trim();
        const creId = isScopedCRE(req) ? req.user.id : null;
        const result = await db.query(
            `INSERT INTO contacts (name, phone, bot_enabled, cre_id)
             VALUES ($1, $2, true, $3)
             ON CONFLICT (phone) DO UPDATE
             SET name = COALESCE(NULLIF($1, ''), contacts.name),
                 cre_id = COALESCE(contacts.cre_id, EXCLUDED.cre_id),
                 updated_at = CURRENT_TIMESTAMP
             RETURNING *, 0::int AS unread_count`,
            [cleanName, cleanPhone, creId]
        );

        res.status(201).json(result.rows[0]);
    } catch (error) {
        console.error('[LiveChat] upsertContact error:', error);
        res.status(500).json({ error: 'Failed to create contact' });
    }
};

exports.sendVisitorsReviewTemplate = async (req, res) => {
    try {
        const db = getPool();
        const { contactId, employeeName, employeeRole } = req.body;
        const parsedContactId = parseInt(contactId, 10);

        if (Number.isNaN(parsedContactId)) {
            return res.status(400).json({ error: 'Valid contactId is required' });
        }

        const contactRes = await db.query('SELECT id, name, phone, cre_id FROM contacts WHERE id = $1', [parsedContactId]);
        const contact = contactRes.rows[0];
        if (!contact || !contact.phone) {
            return res.status(404).json({ error: 'Contact with valid phone not found' });
        }
        if (!canAccessContact(req, contact)) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const empName = employeeName || req.user?.name || 'Cookscape Team';
        const empRole = employeeRole || ((req.user?.role || '').toUpperCase() === 'CLIENT_RELATIONSHIP_EXECUTIVE' ? 'CRE' : 'Cookscape Team');

        const result = await sendReviewTemplate(contact.phone, contact.name || 'Valued Client', empName, empRole);
        if (!result.success) {
            const errMsg = result.error?.error?.message || result.error?.message || (typeof result.error === 'string' ? result.error : 'Failed to send vistors_review template');
            return res.status(502).json({ error: errMsg });
        }

        const messagesRes = await db.query(
            `SELECT * FROM chat_messages WHERE contact_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
            [parsedContactId]
        );

        res.status(201).json({ success: true, message: messagesRes.rows[0] || null, data: result.data });
    } catch (error) {
        console.error('[LiveChat] sendVisitorsReviewTemplate error:', error);
        res.status(500).json({ error: 'Failed to send vistors_review template' });
    }
};
