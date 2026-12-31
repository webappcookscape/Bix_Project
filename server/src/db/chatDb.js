const { Pool } = require('pg');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

let pool = null;

function getPool() {
    if (!pool) {
        pool = new Pool({
            connectionString: process.env.DATABASE_URL
        });
    }
    return pool;
}

const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS contacts (
    id SERIAL PRIMARY KEY,
    name TEXT,
    phone TEXT UNIQUE,
    last_message TEXT,
    last_message_at TIMESTAMP,
    bot_state TEXT,
    bot_data JSONB DEFAULT '{}'::jsonb,
    bot_enabled BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS last_message TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMP;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS bot_state TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS bot_data JSONB DEFAULT '{}'::jsonb;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS bot_enabled BOOLEAN DEFAULT true;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS cre_id TEXT;
CREATE INDEX IF NOT EXISTS idx_contacts_cre_id ON contacts(cre_id);

CREATE TABLE IF NOT EXISTS chat_messages (
    id SERIAL PRIMARY KEY,
    contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
    direction TEXT NOT NULL,
    type TEXT DEFAULT 'text',
    content TEXT,
    status TEXT DEFAULT 'sent',
    message_id TEXT UNIQUE,
    reaction TEXT,
    parent_message_id TEXT,
    is_read BOOLEAN DEFAULT false,
    is_edited BOOLEAN DEFAULT false,
    is_deleted BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_contact_id ON chat_messages(contact_id);
CREATE INDEX IF NOT EXISTS idx_chat_messages_message_id ON chat_messages(message_id);

CREATE TABLE IF NOT EXISTS chat_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO chat_settings (key, value)
VALUES ('bot_enabled', '{"enabled": false}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS campaigns (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS campaign_contacts (
    campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
    contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
    PRIMARY KEY (campaign_id, contact_id)
);
`;

async function ensureChatTables() {
    const db = getPool();
    await db.query(MIGRATION_SQL);

    // Backfill existing WalkinHubEntry visitors into contacts if not already present
    try {
        const tableCheck = await db.query(`
            SELECT tablename FROM pg_catalog.pg_tables
            WHERE schemaname = 'public' AND LOWER(tablename) = 'walkinhubentry'
            LIMIT 1
        `);
        const walkinTable = tableCheck.rows[0]?.tablename;
        if (walkinTable) {
            await db.query(`
                INSERT INTO contacts (name, phone, last_message, last_message_at, bot_enabled, cre_id)
                SELECT DISTINCT ON (norm_phone)
                    COALESCE(NULLIF(TRIM("clientName"), ''), norm_phone) AS name,
                    norm_phone AS phone,
                    CASE
                        WHEN "whatsappStatus" = 'SENT' THEN '📋 vistors_review sent'
                        ELSE 'Walk-in visitor'
                    END AS last_message,
                    COALESCE("whatsappSentAt", "createdAt", CURRENT_TIMESTAMP) AS last_message_at,
                    true AS bot_enabled,
                    "creId" AS cre_id
                FROM (
                    SELECT
                        "clientName",
                        "whatsappStatus",
                        "whatsappSentAt",
                        "createdAt",
                        "creId",
                        CASE
                            WHEN LENGTH(REGEXP_REPLACE(REGEXP_REPLACE(COALESCE("contactNumber", ''), '[^0-9]', '', 'g'), '^0+', '')) = 10
                            THEN '91' || REGEXP_REPLACE(REGEXP_REPLACE(COALESCE("contactNumber", ''), '[^0-9]', '', 'g'), '^0+', '')
                            ELSE REGEXP_REPLACE(REGEXP_REPLACE(COALESCE("contactNumber", ''), '[^0-9]', '', 'g'), '^0+', '')
                        END AS norm_phone
                    FROM "${walkinTable}"
                ) sub
                WHERE LENGTH(norm_phone) >= 10
                  AND norm_phone NOT IN ('0000000000', '1234567890', '9876543210')
                ORDER BY norm_phone, COALESCE("whatsappSentAt", "createdAt") DESC
                ON CONFLICT (phone) DO UPDATE
                SET cre_id = COALESCE(contacts.cre_id, EXCLUDED.cre_id);
            `);
        }
    } catch (err) {
        console.warn('[LiveChat Migration] WalkinHubEntry backfill skipped:', err.message);
    }
}

if (require.main === module) {
    ensureChatTables()
        .then(() => {
            console.log('[LiveChat Migration] contacts & chat_messages tables verified.');
            return getPool().end();
        })
        .catch((err) => {
            console.error('[LiveChat Migration] Failed:', err.message);
            process.exit(1);
        });
}

module.exports = {
    getPool,
    ensureChatTables
};
