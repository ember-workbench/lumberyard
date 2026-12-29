// The SQL migrations, in order. Never change one that is released: add a new one.
// Each statement ends with `;` at the end of a line.

export const MIGRATIONS: readonly string[] = [
  `
create table users (
  id text primary key,
  login text not null,
  name text not null default '',
  avatar_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index users_login on users (lower(login));

create table threads (
  id text primary key,
  page text not null,
  anchor jsonb not null,
  state text not null check (state in ('open', 'resolved', 'outdated')),
  anchor_lost boolean not null default false,
  checked_hash text not null default '',
  author_id text not null references users (id),
  resolved_by_id text references users (id),
  created_at timestamptz not null,
  resolved_at timestamptz
);
create index threads_page on threads (page, created_at);

create table comments (
  id text primary key,
  thread_id text not null references threads (id),
  body text not null,
  deleted boolean not null default false,
  author_id text not null references users (id),
  created_at timestamptz not null,
  edited_at timestamptz
);
create index comments_thread on comments (thread_id, created_at);

create table documents (
  id text primary key,
  title text not null,
  kind text not null default 'note',
  project text not null,
  grp text not null default '',
  parent text,
  status text not null,
  owner_id text not null references users (id),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  publish jsonb not null,
  pr_repo text,
  pr_number integer,
  pr_branch text,
  base_hash text
);

create table comment_events (
  id text primary key,
  document_id text not null references documents (id),
  thread_id text not null,
  comment_id text not null,
  kind text not null,
  author_id text not null references users (id),
  created_at timestamptz not null
);
create index comment_events_document on comment_events (document_id, thread_id, created_at);

create table doc_updates (
  seq bigserial primary key,
  room text not null,
  doc text not null,
  data text not null
);
create index doc_updates_doc on doc_updates (room, doc, seq);

create table notifications (
  seq bigserial primary key,
  user_id text not null,
  id text not null,
  resource jsonb not null,
  read_at text,
  archived_at text,
  unique (user_id, id)
);
create index notifications_user on notifications (user_id, seq);
`,
  // 2: many tenants (ADR-0001). Each table of tenant data gets tenant_id, and row-level security
  // checks it for the role lumberyard_app. A tenant transaction (db.ts, tenantDb) takes that role
  // and sets app.tenant_id. The owner of the tables (the system queries) skips the policies.
  `
do $$ begin create role lumberyard_app nologin; exception when duplicate_object then null; end $$;
do $$ begin execute format('grant lumberyard_app to %I', current_user); exception when others then null; end $$;

create table tenants (
  id text primary key,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{0,38}$'),
  account text not null,
  account_id bigint unique,
  account_type text not null default 'Organization' check (account_type in ('Organization', 'User')),
  kind text not null default 'installed' check (kind in ('configured', 'installed')),
  installation_id bigint unique,
  public_read boolean not null default true,
  state text not null default 'active' check (state in ('active', 'suspended', 'uninstalled')),
  uninstalled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into tenants (id, slug, account, kind, account_type) values ('ember-workbench', 'ember-workbench', 'ember-workbench', 'configured', 'Organization');

create table memberships (
  tenant_id text not null default current_setting('app.tenant_id') references tenants (id) on delete cascade,
  user_id text not null references users (id),
  role text not null check (role in ('owner', 'editor', 'member')),
  checked_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index memberships_user on memberships (user_id);

create table tenant_repos (
  tenant_id text not null default current_setting('app.tenant_id') references tenants (id) on delete cascade,
  repo text not null,
  repo_id bigint not null,
  private boolean not null,
  project text not null,
  primary key (tenant_id, repo)
);

create table pages (
  tenant_id text not null default current_setting('app.tenant_id') references tenants (id) on delete cascade,
  key text not null,
  html text not null,
  sha256 text not null,
  claude_url text,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, key)
);

create table tenant_tokens (
  id text primary key,
  tenant_id text not null default current_setting('app.tenant_id') references tenants (id) on delete cascade,
  kind text not null check (kind in ('notify', 'sync')),
  hash text not null unique,
  name text not null default '',
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table sync_cursors (
  tenant_id text not null default current_setting('app.tenant_id') references tenants (id) on delete cascade,
  direction text not null check (direction in ('to-claude', 'from-claude')),
  cursor text not null default '',
  last_run timestamptz,
  primary key (tenant_id, direction)
);

create table record_history (
  seq bigserial primary key,
  tenant_id text not null default current_setting('app.tenant_id') references tenants (id) on delete cascade,
  record_type text not null,
  record_id text not null,
  version integer not null,
  copy jsonb not null,
  reason text not null,
  created_at timestamptz not null default now()
);

create table webhook_deliveries (
  id text primary key,
  event text not null,
  received_at timestamptz not null default now()
);

alter table threads add column tenant_id text not null default 'ember-workbench' references tenants (id) on delete cascade;
alter table comments add column tenant_id text not null default 'ember-workbench' references tenants (id) on delete cascade;
alter table documents add column tenant_id text not null default 'ember-workbench' references tenants (id) on delete cascade;
alter table comment_events add column tenant_id text not null default 'ember-workbench' references tenants (id) on delete cascade;
alter table doc_updates add column tenant_id text not null default 'ember-workbench' references tenants (id) on delete cascade;
alter table notifications add column tenant_id text references tenants (id) on delete cascade;
alter table threads add column version integer not null default 1;
alter table threads add column sync_state text not null default 'local';
alter table comments add column version integer not null default 1;
alter table comments add column sync_state text not null default 'local';
alter table documents add column version integer not null default 1;
alter table documents add column sync_state text not null default 'local';
alter table documents add column claude_url text;
create index threads_tenant_page on threads (tenant_id, page, created_at);
create index doc_updates_tenant on doc_updates (tenant_id, room, doc, seq);

alter table threads alter column tenant_id set default current_setting('app.tenant_id');
alter table comments alter column tenant_id set default current_setting('app.tenant_id');
alter table documents alter column tenant_id set default current_setting('app.tenant_id');
alter table comment_events alter column tenant_id set default current_setting('app.tenant_id');
alter table doc_updates alter column tenant_id set default current_setting('app.tenant_id');
alter table threads add constraint threads_tenant_set check (tenant_id <> '');
alter table comments add constraint comments_tenant_set check (tenant_id <> '');
alter table documents add constraint documents_tenant_set check (tenant_id <> '');
alter table comment_events add constraint comment_events_tenant_set check (tenant_id <> '');
alter table doc_updates add constraint doc_updates_tenant_set check (tenant_id <> '');

alter table tenants enable row level security;
create policy tenant_isolation on tenants using (id = current_setting('app.tenant_id', true)) with check (id = current_setting('app.tenant_id', true));
alter table threads enable row level security;
create policy tenant_isolation on threads using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
alter table comments enable row level security;
create policy tenant_isolation on comments using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
alter table documents enable row level security;
create policy tenant_isolation on documents using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
alter table comment_events enable row level security;
create policy tenant_isolation on comment_events using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
alter table doc_updates enable row level security;
create policy tenant_isolation on doc_updates using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
alter table memberships enable row level security;
create policy tenant_isolation on memberships using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
alter table tenant_repos enable row level security;
create policy tenant_isolation on tenant_repos using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
alter table pages enable row level security;
create policy tenant_isolation on pages using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
alter table tenant_tokens enable row level security;
create policy tenant_isolation on tenant_tokens using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
alter table sync_cursors enable row level security;
create policy tenant_isolation on sync_cursors using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
alter table record_history enable row level security;
create policy tenant_isolation on record_history using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));

grant select, insert, update, delete on all tables in schema public to lumberyard_app;
grant usage, select on all sequences in schema public to lumberyard_app;
revoke all on webhook_deliveries, kb_migrations from lumberyard_app;
`,
  `
alter table tenant_repos add column commit_sha text;
alter table tenant_repos add column built jsonb;
alter table tenant_repos add column links jsonb;
alter table tenant_repos add column indexed_at timestamptz;
alter table pages add column repo_id bigint;
alter table pages add column path text not null default '';
create index pages_repo on pages (tenant_id, repo_id);
`,
  // 4: more than one instance (ADR-0007). A repo to read stays in the database until a read
  // ends, one instance reads a tenant at a time, and the bus keeps its large messages.
  `
alter table tenant_repos add column wanted_at timestamptz;
alter table tenants add column index_lease timestamptz;
create table bus_messages (id bigserial primary key, body text not null, created_at timestamptz not null default now());
revoke all on bus_messages from lumberyard_app;
`,
  // 5: the storage modes (ADR-0008). The record setting of each tenant: claude (the plan of
  // today, so each tenant stays in M-2) or postgres. KB_RECORD of an own deploy wins over it.
  `
alter table tenants add column record text not null default 'claude' check (record in ('postgres', 'claude'));
`,
  // 6: team databases (ADR-0008). The link of a tenant to the Postgres of its team, with the URL
  // sealed by KB_DATABASE_KEY. The app role cannot read it.
  `
create table tenant_databases (
  tenant_id text primary key references tenants (id) on delete cascade,
  provider text not null check (provider in ('url', 'neon', 'supabase')),
  project text not null default '',
  url_sealed text not null,
  state text not null check (state in ('copying', 'linked', 'unlinking', 'failed')),
  error text not null default '',
  linked_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table tenant_databases enable row level security;
create policy tenant_isolation on tenant_databases using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
revoke all on tenant_databases from lumberyard_app;
`,
  // 7: the livery of a team (PRD Re-skin and Team Livery, FR-10, FR-14, DEC-5). One row for each
  // team, with the logo in the row. It is a setting of the tenant, so it stays in the shared
  // database, with the row-level security of the other tenant tables.
  `
create table tenant_livery (
  tenant_id text primary key default current_setting('app.tenant_id') references tenants (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40 and btrim(name) <> ''),
  mark text not null check (mark ~ '^[A-Za-z0-9]{1,3}$'),
  accent text not null check (accent ~ '^#[0-9a-f]{6}$'),
  accent_dark text not null check (accent_dark ~ '^#[0-9a-f]{6}$'),
  paper text not null check (paper ~ '^#[0-9a-f]{6}$'),
  logo bytea check (octet_length(logo) <= 262144),
  logo_type text check (logo_type in ('image/png', 'image/svg+xml')),
  logo_hash text check (logo_hash ~ '^[0-9a-f]{64}$'),
  updated_by text not null default '',
  updated_at timestamptz not null default now(),
  check ((logo is null) = (logo_type is null) and (logo is null) = (logo_hash is null))
);
alter table tenant_livery enable row level security;
create policy tenant_isolation on tenant_livery using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update, delete on tenant_livery to lumberyard_app;
`,
  // 8: the logo of a repo livery (FR-11, ADR-0009). The index checks the file of the repo and
  // keeps it here, with its hash in built, so the server serves it as a team logo.
  `
alter table tenant_repos add column livery_logo bytea check (octet_length(livery_logo) <= 262144);
`,
  // 9: the drive (ADR-0011). The tables of @inlay-ts/storage (`catalogSchema` and `storageSchema`),
  // with the tenant in each row. The owner of an entry is always the tenant, and the key of the
  // bytes starts with it. The test of the schema compares the columns with the package.
  `
create table inlay_storage_entries (
  tenant_id text not null default current_setting('app.tenant_id') references tenants (id) on delete cascade,
  owner text collate "C" not null,
  id text collate "C" not null,
  name text not null,
  type text not null,
  parent text collate "C",
  engine text,
  kind_version double precision,
  saved_at double precision,
  deleted_at double precision,
  primary key (owner, id),
  check (type = 'folder' or parent is null),
  check (owner = tenant_id)
);
create index inlay_storage_entries_parent on inlay_storage_entries (owner, parent) where type = 'folder';
create table inlay_storage_members (
  tenant_id text not null default current_setting('app.tenant_id') references tenants (id) on delete cascade,
  owner text collate "C" not null,
  folder text collate "C" not null,
  document text collate "C" not null,
  primary key (owner, folder, document),
  foreign key (owner, folder) references inlay_storage_entries (owner, id) on delete cascade,
  foreign key (owner, document) references inlay_storage_entries (owner, id) on delete cascade,
  check (owner = tenant_id)
);
create index inlay_storage_members_document on inlay_storage_members (owner, document);
create table inlay_storage_blobs (
  tenant_id text not null default current_setting('app.tenant_id') references tenants (id) on delete cascade,
  key text collate "C" primary key,
  bytes bytea not null,
  check (starts_with(key, tenant_id || '/'))
);
create index inlay_storage_blobs_tenant on inlay_storage_blobs (tenant_id);
alter table inlay_storage_entries enable row level security;
create policy tenant_isolation on inlay_storage_entries using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update, delete on inlay_storage_entries to lumberyard_app;
alter table inlay_storage_members enable row level security;
create policy tenant_isolation on inlay_storage_members using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update, delete on inlay_storage_members to lumberyard_app;
alter table inlay_storage_blobs enable row level security;
create policy tenant_isolation on inlay_storage_blobs using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update, delete on inlay_storage_blobs to lumberyard_app;
`,
]
