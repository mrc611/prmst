BEGIN;

ALTER TABLE crm.companies
    ADD COLUMN details jsonb NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN phones text[] NOT NULL DEFAULT '{}',
    ADD COLUMN owner_id bigint REFERENCES crm.users(id);

CREATE INDEX calls_deal_notes_idx ON crm.calls (deal_id, id DESC) WHERE outcome = 'note';
CREATE INDEX contacts_owner_idx ON crm.contacts (owner_id) WHERE archived_at IS NULL;

COMMIT;
