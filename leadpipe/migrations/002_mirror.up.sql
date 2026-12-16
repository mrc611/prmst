-- 002_mirror: состояние хостов и зеркало.

create table if not exists host_state (
    host       text primary key,
    state      text not null default 'clean',
    until      timestamptz,
    persona_id text,
    proxy      text,
    updated_at timestamptz not null default now()
);

create table if not exists mirror_source (
    slug   text primary key,
    origin text not null
);

create table if not exists mirror_snapshot (
    id         bigserial primary key,
    slug       text not null,
    url        text not null,
    object_key text not null,
    hash       text not null,
    created_at timestamptz not null default now()
);
create index if not exists mirror_snapshot_slug_idx on mirror_snapshot(slug, created_at desc);
