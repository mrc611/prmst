-- 001_core: основная схема leadpipe v2.

create table if not exists org (
    id         bigserial primary key,
    name       text not null,
    domain     text not null unique,
    phone      text,
    email      text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists signal (
    id         bigserial primary key,
    org_id     bigint not null references org(id) on delete cascade,
    kind       text not null,
    url        text not null default '',
    payload    jsonb not null default '{}'::jsonb,
    hash       text not null,
    score      int not null default 0,
    created_at timestamptz not null default now(),
    unique (org_id, kind, hash)
);
create index if not exists signal_org_idx on signal(org_id);

create table if not exists contact (
    id           bigserial primary key,
    org_id       bigint references org(id) on delete set null,
    email        text,
    phone        text,
    domain       text,
    dedup_key    text not null unique,
    source       text not null default '',
    unsubscribed boolean not null default false,
    created_at   timestamptz not null default now()
);

create table if not exists lead (
    id         bigserial primary key,
    org_id     bigint references org(id) on delete set null,
    contact_id bigint references contact(id) on delete set null,
    payload    jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

create table if not exists url_hash (
    url        text primary key,
    hash       text not null,
    updated_at timestamptz not null default now()
);

create table if not exists request_log (
    id         bigserial primary key,
    host       text not null,
    url        text not null,
    persona_id text not null,
    proxy      text not null default '',
    tier       text not null default 'gray',
    referer    text not null default '',
    status     int not null,
    fetched_at timestamptz not null default now()
);
create index if not exists request_log_host_time_idx on request_log(host, fetched_at);
