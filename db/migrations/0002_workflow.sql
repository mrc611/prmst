BEGIN;

CREATE TABLE crm.users (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('superuser', 'admin', 'manager')),
    must_change_password boolean NOT NULL DEFAULT true,
    active boolean NOT NULL DEFAULT true
);

CREATE TABLE crm.sessions (
    token_hash bytea PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES crm.users (id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON crm.sessions (user_id);

CREATE TABLE crm.audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id bigint REFERENCES crm.users (id),
    action text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE crm.contacts ADD COLUMN owner_id bigint REFERENCES crm.users (id);
ALTER TABLE crm.deals ADD COLUMN owner_id bigint REFERENCES crm.users (id);
ALTER TABLE crm.contacts ADD COLUMN do_not_call boolean NOT NULL DEFAULT false;

CREATE TABLE crm.calls (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    contact_id bigint NOT NULL REFERENCES crm.contacts (id),
    deal_id bigint REFERENCES crm.deals (id),
    actor_id bigint NOT NULL REFERENCES crm.users (id),
    outcome text NOT NULL CHECK (outcome IN ('agreed', 'no_date', 'unanswered', 'declined')),
    note text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE crm.callbacks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    contact_id bigint NOT NULL REFERENCES crm.contacts (id),
    deal_id bigint REFERENCES crm.deals (id),
    owner_id bigint NOT NULL REFERENCES crm.users (id),
    due_on date NOT NULL,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled'))
);
CREATE UNIQUE INDEX callbacks_one_open_idx
    ON crm.callbacks (contact_id, (coalesce(deal_id, 0))) WHERE status = 'open';

COMMIT;
