const axios = require('axios');
const { getPool } = require('../db/chatDb');

/**
 * WhatsApp Service for Unified Cookscape
 * Integrated with Meta Graph API (WhatsApp Cloud API)
 */

// Retrieve credentials dynamically to ensure compatibility with .env variable names
const getCredentials = () => {
    const token = process.env.WHATSAPP_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN;
    const phoneId = process.env.PHONE_NUMBER_ID || process.env.WHATSAPP_PHONE_NUMBER_ID;
    return { token, phoneId };
};

const sanitizeTemplateText = (value, fallback) => {
    const cleaned = String(value || '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
    return cleaned || fallback;
};

/**
 * Sends the vistors_review template to a customer
 * @param {string} phoneNumber - Customer phone number (with country code, no +)
 * @param {string} clientName - Customer name ({{1}})
 * @param {string} employeeName - Employee name ({{2}})
 * @param {string} employeeRole - Employee role ({{3}})
 */
exports.sendReviewTemplate = async (
    phoneNumber,
    clientName,
    employeeName = 'Cookscape Team',
    employeeRole = 'Client Relationship Executive',
    creId = null
) => {
    const { token, phoneId } = getCredentials();

    if (!token || !phoneId) {
        console.error('[WhatsApp] Missing credentials in .env (WHATSAPP_TOKEN or WHATSAPP_ACCESS_TOKEN / PHONE_NUMBER_ID or WHATSAPP_PHONE_NUMBER_ID)');
        return { success: false, error: 'Missing credentials' };
    }

    // Clean phone number: remove +, spaces, dashes, and leading zeros.
    let cleanPhone = String(phoneNumber || '').replace(/\D/g, '').replace(/^0+/, '');
    
    // Check for dummy numbers
    const DUMMY_NUMBERS = ['0000000000', '1234567890', '9876543210'];
    if (DUMMY_NUMBERS.includes(cleanPhone) || cleanPhone.length < 10) {
        console.error(`[WhatsApp] Blocked dummy/invalid number: ${cleanPhone}`);
        return { success: false, error: 'Dummy/Invalid Phone Number' };
    }

    if (cleanPhone.length === 10) {
        cleanPhone = '91' + cleanPhone;
    }

    const safeClientName = sanitizeTemplateText(clientName, 'Valued Client');
    const safeEmployeeName = sanitizeTemplateText(employeeName, 'Cookscape Team');
    const safeEmployeeRole = sanitizeTemplateText(employeeRole, 'Client Relationship Executive');

    const url = `https://graph.facebook.com/v22.0/${phoneId}/messages`;

    const data = {
        messaging_product: "whatsapp",
        to: cleanPhone,
        type: "template",
        template: {
            name: "vistors_review",
            language: {
                code: "en"
            },
            components: [
                {
                    type: "header",
                    parameters: [
                        {
                            type: "image",
                            image: {
                                link: "https://wa.orbixdesigns.com/media/qr_cookscape.png"
                            }
                        }
                    ]
                },
                {
                    type: "body",
                    parameters: [
                        {
                            type: "text",
                            text: safeClientName
                        },
                        {
                            type: "text",
                            text: safeEmployeeName
                        },
                        {
                            type: "text",
                            text: safeEmployeeRole
                        },
                        {
                            type: "text",
                            text: "https://g.page/r/Ce50ZRbtKYtnEAE/review"
                        }
                    ]
                }
            ]
        }
    };

    try {
        const response = await axios.post(url, data, {
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            }
        });

        console.log(`[WhatsApp] Template sent to ${cleanPhone}:`, response.data);

        // Log vistors_review template message into Live Chat tables
        try {
            const db = getPool();
            const contactRes = await db.query(
                `INSERT INTO contacts (name, phone, bot_enabled, cre_id)
                 VALUES ($1, $2, true, $3)
                 ON CONFLICT (phone) DO UPDATE
                 SET name = COALESCE(NULLIF(contacts.name, ''), EXCLUDED.name),
                     cre_id = COALESCE(contacts.cre_id, EXCLUDED.cre_id),
                     updated_at = CURRENT_TIMESTAMP
                 RETURNING id`,
                [safeClientName, cleanPhone, creId || null]
            );
            const contactId = contactRes.rows[0]?.id;
            const waMessageId = response.data?.messages?.[0]?.id || `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const summary = `[Template: vistors_review]\nClient: ${safeClientName}\nHandled by: ${safeEmployeeName} (${safeEmployeeRole})\nReview Link: https://g.page/r/Ce50ZRbtKYtnEAE/review`;

            if (contactId) {
                await db.query(
                    `INSERT INTO chat_messages (contact_id, direction, type, content, status, message_id, is_read)
                     VALUES ($1, 'outbound', 'text', $2, 'sent', $3, true)
                     ON CONFLICT (message_id) DO NOTHING`,
                    [contactId, summary, waMessageId]
                );
                await db.query(
                    `UPDATE contacts SET last_message = $1, last_message_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
                    [`📋 vistors_review sent`, contactId]
                );
            }
        } catch (dbErr) {
            console.warn('[WhatsApp] Failed to log template to Live Chat DB:', dbErr.message);
        }

        return { success: true, data: response.data };
    } catch (error) {
        console.error(`[WhatsApp] Error sending template to ${cleanPhone}:`, error.response?.data || error.message);
        return { success: false, error: error.response?.data || error.message };
    }
};

/**
 * Sends a plain text message (no template) to a phone number.
 * @param {string} phoneNumber - Recipient phone number (with country code, no +)
 * @param {string} message - Message body content
 */
exports.sendPlainTextMessage = async (phoneNumber, message) => {
    const { token, phoneId } = getCredentials();

    if (!token || !phoneId) {
        console.error('[WhatsApp] Missing credentials in .env (WHATSAPP_TOKEN or WHATSAPP_ACCESS_TOKEN / PHONE_NUMBER_ID or WHATSAPP_PHONE_NUMBER_ID)');
        return { success: false, error: 'Missing credentials' };
    }

    // Clean phone number: remove +, spaces, dashes, and leading zeros.
    let cleanPhone = String(phoneNumber || '').replace(/\D/g, '').replace(/^0+/, '');
    
    if (cleanPhone.length === 10) {
        cleanPhone = '91' + cleanPhone;
    }

    const url = `https://graph.facebook.com/v22.0/${phoneId}/messages`;

    const data = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanPhone,
        type: "text",
        text: {
            preview_url: false,
            body: message
        }
    };

    try {
        const response = await axios.post(url, data, {
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            }
        });

        console.log(`[WhatsApp] Plain text sent to ${cleanPhone}:`, response.data);
        return { success: true, data: response.data };
    } catch (error) {
        console.error(`[WhatsApp] Error sending text to ${cleanPhone}:`, error.response?.data || error.message);
        return { success: false, error: error.response?.data || error.message };
    }
};
