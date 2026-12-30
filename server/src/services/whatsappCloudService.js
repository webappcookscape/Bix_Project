const axios = require('axios');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const GRAPH_VERSION = 'v22.0';
const MEDIA_DIR = path.resolve(__dirname, '../../public/media');

if (!fs.existsSync(MEDIA_DIR)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
}

const getCredentials = () => ({
    token: process.env.WHATSAPP_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN,
    phoneId: process.env.PHONE_NUMBER_ID || process.env.WHATSAPP_PHONE_NUMBER_ID
});

const normalizePhone = (phoneNumber) => {
    let clean = String(phoneNumber || '').replace(/\D/g, '').replace(/^0+/, '');
    if (clean.length === 10) {
        clean = '91' + clean;
    }
    return clean;
};

const MIME_TO_EXT = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'application/pdf': '.pdf',
    'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-excel': '.xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'text/plain': '.txt',
    'text/csv': '.csv'
};

/**
 * Sends a free-form WhatsApp text message (with optional quoted reply context) via Graph API v22.0.
 */
exports.sendTextMessage = async ({ to, body, parentMessageId = null }) => {
    const { token, phoneId } = getCredentials();
    if (!token || !phoneId) {
        return { success: false, error: 'Missing WhatsApp API credentials' };
    }

    const cleanPhone = normalizePhone(to);
    if (!cleanPhone || cleanPhone.length < 10) {
        return { success: false, error: 'Invalid recipient phone number' };
    }

    const payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone,
        type: 'text',
        text: {
            preview_url: false,
            body: String(body || '').trim()
        }
    };

    if (parentMessageId) {
        payload.context = { message_id: parentMessageId };
    }

    try {
        const res = await axios.post(
            `https://graph.facebook.com/${GRAPH_VERSION}/${phoneId}/messages`,
            payload,
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json'
                }
            }
        );
        return {
            success: true,
            messageId: res.data?.messages?.[0]?.id || null,
            data: res.data
        };
    } catch (error) {
        const errData = error.response?.data || error.message;
        console.error('[WhatsApp v22] Send text error:', errData);
        return { success: false, error: errData };
    }
};

/**
 * Sends or removes (emoji = '') a WhatsApp reaction via Graph API v22.0.
 */
exports.sendReaction = async ({ to, messageId, emoji }) => {
    const { token, phoneId } = getCredentials();
    if (!token || !phoneId) {
        return { success: false, error: 'Missing WhatsApp API credentials' };
    }

    const cleanPhone = normalizePhone(to);
    if (!cleanPhone || !messageId) {
        return { success: false, error: 'Invalid reaction target' };
    }

    const payload = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone,
        type: 'reaction',
        reaction: {
            message_id: messageId,
            emoji: emoji || ''
        }
    };

    try {
        const res = await axios.post(
            `https://graph.facebook.com/${GRAPH_VERSION}/${phoneId}/messages`,
            payload,
            {
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json'
                }
            }
        );
        return { success: true, data: res.data };
    } catch (error) {
        const errData = error.response?.data || error.message;
        console.error('[WhatsApp v22] Send reaction error:', errData);
        return { success: false, error: errData };
    }
};

/**
 * Downloads inbound WhatsApp media (image/document) via Graph API v22.0 into server/public/media.
 */
exports.downloadMedia = async (mediaId, originalFilename = null) => {
    const { token } = getCredentials();
    if (!token || !mediaId) return null;

    try {
        const metaRes = await axios.get(
            `https://graph.facebook.com/${GRAPH_VERSION}/${mediaId}`,
            { headers: { Authorization: `Bearer ${token}` } }
        );

        const mediaUrl = metaRes.data?.url;
        const mimeType = (metaRes.data?.mime_type || '').split(';')[0].trim().toLowerCase();
        if (!mediaUrl) return null;

        const fileRes = await axios.get(mediaUrl, {
            responseType: 'arraybuffer',
            headers: { Authorization: `Bearer ${token}` }
        });

        const safeOriginalExt = originalFilename ? path.extname(path.basename(originalFilename)).toLowerCase() : '';
        const ext = safeOriginalExt || MIME_TO_EXT[mimeType] || '.bin';
        const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
        const filePath = path.join(MEDIA_DIR, filename);

        fs.writeFileSync(filePath, Buffer.from(fileRes.data));

        return {
            filename,
            originalName: originalFilename || filename,
            publicPath: `/media/${filename}`,
            mimeType
        };
    } catch (error) {
        console.error('[WhatsApp v22] Media download failed:', error.response?.data || error.message);
        return null;
    }
};

exports.MEDIA_DIR = MEDIA_DIR;
exports.normalizePhone = normalizePhone;
