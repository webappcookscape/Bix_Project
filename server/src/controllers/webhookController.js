const { getPool } = require('../db/chatDb');
const whatsappCloud = require('../services/whatsappCloudService');

exports.verifyWebhook = (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && token && token === process.env.VERIFY_TOKEN) {
        return res.status(200).send(challenge);
    }
    return res.sendStatus(403);
};

const getPreviewText = (type, content) => {
    if (type === 'image') return '📷 Image';
    if (type === 'document') {
        const parts = String(content || '').split('|');
        return `📄 ${parts[1] || 'Document'}`;
    }
    if (type === 'contacts') return '👤 Contact';
    return String(content || '').slice(0, 120);
};

async function upsertContact(db, phone, profileName) {
    const normalizedPhone = whatsappCloud.normalizePhone(phone);
    if (!normalizedPhone) return null;

    const existing = await db.query('SELECT * FROM contacts WHERE phone = $1', [normalizedPhone]);
    if (existing.rows[0]) {
        if (profileName && (!existing.rows[0].name || existing.rows[0].name === normalizedPhone)) {
            const updated = await db.query(
                'UPDATE contacts SET name = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *',
                [profileName, existing.rows[0].id]
            );
            return updated.rows[0];
        }
        return existing.rows[0];
    }

    const inserted = await db.query(
        `INSERT INTO contacts (name, phone, bot_enabled)
         VALUES ($1, $2, true)
         ON CONFLICT (phone) DO UPDATE SET name = COALESCE(NULLIF(contacts.name, ''), EXCLUDED.name)
         RETURNING *`,
        [profileName || normalizedPhone, normalizedPhone]
    );
    return inserted.rows[0];
}

async function maybeSendBotAutoReply(db, contact, inboundType, inboundContent) {
    if (!contact || !contact.bot_enabled) return;

    const settingRes = await db.query(`SELECT value FROM chat_settings WHERE key = 'bot_enabled'`);
    const globalEnabled = Boolean(settingRes.rows[0]?.value?.enabled);
    if (!globalEnabled) return;

    const replyText =
        `Thank you for messaging Cookscape Interiors! Our team has received your ${inboundType === 'text' ? 'message' : inboundType} and a Client Relationship Executive will assist you shortly.`;

    const waRes = await whatsappCloud.sendTextMessage({
        to: contact.phone,
        body: replyText
    });

    const msgId = waRes.messageId || `bot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await db.query(
        `INSERT INTO chat_messages (contact_id, direction, type, content, status, message_id, is_read)
         VALUES ($1, 'outbound', 'text', $2, $3, $4, true)
         ON CONFLICT (message_id) DO NOTHING`,
        [contact.id, replyText, waRes.success ? 'sent' : 'failed', msgId]
    );

    await db.query(
        `UPDATE contacts SET last_message = $1, last_message_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
        [getPreviewText('text', replyText), contact.id]
    );
}

async function processWebhookPayload(body) {
    const db = getPool();
    const entries = Array.isArray(body?.entry) ? body.entry : [];

    for (const entry of entries) {
        const changes = Array.isArray(entry?.changes) ? entry.changes : [];
        for (const change of changes) {
            const value = change?.value;
            if (!value) continue;

            // 1. Handle delivery/read statuses
            if (Array.isArray(value.statuses)) {
                for (const st of value.statuses) {
                    if (!st.id || !st.status) continue;
                    const allowed = new Set(['sent', 'delivered', 'read', 'failed']);
                    if (allowed.has(st.status)) {
                        await db.query(
                            `UPDATE chat_messages SET status = $1 WHERE message_id = $2`,
                            [st.status, st.id]
                        );
                    }
                }
            }

            // 2. Handle incoming messages
            if (Array.isArray(value.messages)) {
                const profileMap = {};
                if (Array.isArray(value.contacts)) {
                    for (const c of value.contacts) {
                        if (c.wa_id) {
                            profileMap[whatsappCloud.normalizePhone(c.wa_id)] = c.profile?.name || null;
                        }
                    }
                }

                for (const msg of value.messages) {
                    const senderPhone = whatsappCloud.normalizePhone(msg.from);
                    if (!senderPhone) continue;

                    // Reaction updates target message rather than inserting a new row
                    if (msg.type === 'reaction') {
                        const targetMsgId = msg.reaction?.message_id;
                        const emoji = msg.reaction?.emoji || null;
                        if (targetMsgId) {
                            await db.query(
                                `UPDATE chat_messages SET reaction = $1 WHERE message_id = $2`,
                                [emoji, targetMsgId]
                            );
                        }
                        continue;
                    }

                    const contact = await upsertContact(db, senderPhone, profileMap[senderPhone]);
                    if (!contact) continue;

                    let type = 'text';
                    let content = '';

                    if (msg.type === 'text') {
                        type = 'text';
                        content = msg.text?.body || '';
                    } else if (msg.type === 'image') {
                        type = 'image';
                        const downloaded = await whatsappCloud.downloadMedia(msg.image?.id);
                        content = downloaded ? downloaded.publicPath : (msg.image?.caption || '[Image]');
                    } else if (msg.type === 'document') {
                        type = 'document';
                        const origName = msg.document?.filename || 'Document';
                        const downloaded = await whatsappCloud.downloadMedia(msg.document?.id, origName);
                        content = downloaded ? `${downloaded.publicPath}|${origName}` : `|${origName}`;
                    } else if (msg.type === 'contacts') {
                        type = 'contacts';
                        content = JSON.stringify(msg.contacts || []);
                    } else if (msg.type === 'button') {
                        type = 'text';
                        content = msg.button?.text || msg.button?.payload || '[Button Reply]';
                    } else if (msg.type === 'interactive') {
                        type = 'text';
                        content =
                            msg.interactive?.button_reply?.title ||
                            msg.interactive?.list_reply?.title ||
                            '[Interactive Reply]';
                    } else {
                        type = 'text';
                        content = `[Unsupported message type: ${msg.type}]`;
                    }

                    const parentMessageId = msg.context?.id || null;
                    const messageId = msg.id || `in-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

                    await db.query(
                        `INSERT INTO chat_messages (contact_id, direction, type, content, status, message_id, parent_message_id, is_read)
                         VALUES ($1, 'inbound', $2, $3, 'received', $4, $5, false)
                         ON CONFLICT (message_id) DO NOTHING`,
                        [contact.id, type, content, messageId, parentMessageId]
                    );

                    await db.query(
                        `UPDATE contacts SET last_message = $1, last_message_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
                        [getPreviewText(type, content), contact.id]
                    );

                    await maybeSendBotAutoReply(db, contact, type, content);
                }
            }
        }
    }
}

exports.receiveWebhook = (req, res) => {
    // Always respond 200 quickly to Meta
    res.sendStatus(200);

    processWebhookPayload(req.body).catch((err) => {
        console.error('[Webhook] Processing error:', err);
    });
};
