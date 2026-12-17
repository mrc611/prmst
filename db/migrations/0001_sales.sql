BEGIN;

CREATE SCHEMA crm;

CREATE TABLE crm.companies (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CHECK (btrim(name) <> ''),
    inn text UNIQUE CHECK (inn ~ '^([0-9]{10}|[0-9]{12})$'),
    original_inn text,
    region text,
    source text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
);

CREATE TABLE crm.contacts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint REFERENCES crm.companies (id),
    name text NOT NULL CHECK (btrim(name) <> ''),
    position text,
    email text,
    source text,
    verified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz,
    UNIQUE (company_id, id)
);

CREATE INDEX contacts_company_idx ON crm.contacts (company_id);

CREATE TABLE crm.contact_phones (
    contact_id bigint NOT NULL REFERENCES crm.contacts (id),
    normalized_number text NOT NULL CHECK (normalized_number ~ '^\+[0-9]+$'),
    original_number text NOT NULL,
    extension text NOT NULL DEFAULT '',
    PRIMARY KEY (contact_id, normalized_number, extension)
);

CREATE INDEX contact_phones_number_idx ON crm.contact_phones (normalized_number);

CREATE TABLE crm.deals (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id bigint NOT NULL REFERENCES crm.companies (id),
    primary_contact_id bigint NOT NULL,
    title text NOT NULL CHECK (btrim(title) <> ''),
    equipment text,
    stage text NOT NULL DEFAULT 'new' CHECK (
        stage IN ('new', 'qualified', 'proposal_draft', 'proposal_sent', 'negotiation', 'won', 'lost')
    ),
    amount_rub numeric(14, 2) CHECK (amount_rub >= 0),
    loss_reason text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz,
    archived_at timestamptz,
    CHECK ((stage IN ('won', 'lost')) = (closed_at IS NOT NULL)),
    CHECK ((stage = 'lost') = (loss_reason IS NOT NULL)),
    CHECK (loss_reason IS NULL OR btrim(loss_reason) <> ''),
    UNIQUE (company_id, id),
    FOREIGN KEY (company_id, primary_contact_id) REFERENCES crm.contacts (company_id, id)
);

CREATE INDEX deals_company_idx ON crm.deals (company_id);

CREATE TABLE crm.deal_contacts (
    company_id bigint NOT NULL,
    deal_id bigint NOT NULL,
    contact_id bigint NOT NULL,
    PRIMARY KEY (deal_id, contact_id),
    FOREIGN KEY (company_id, deal_id) REFERENCES crm.deals (company_id, id),
    FOREIGN KEY (company_id, contact_id) REFERENCES crm.contacts (company_id, id)
);

COMMIT;
