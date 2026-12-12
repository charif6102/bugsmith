-- Bugsmith schema (PostgreSQL). Managed by Flyway: never edit an applied migration, add a new one.

-- Subscription plans. Prices are stored in cents to avoid floating-point money.
create table plan (
    code              varchar(20)  primary key,
    name              varchar(40)  not null,
    monthly_credits   integer      not null check (monthly_credits >= 0),
    price_cents       integer      not null check (price_cents >= 0),
    team_allowed      boolean      not null,
    max_bugs_per_run  integer      not null check (max_bugs_per_run > 0),
    sort_order        integer      not null
);

insert into plan (code, name, monthly_credits, price_cents, team_allowed, max_bugs_per_run, sort_order) values
    ('FREE', 'Free',   20,    0, false,  3, 1),
    ('PRO',  'Pro',   300,  900, true,  15, 2),
    ('TEAM', 'Team', 1500, 2900, true,  15, 3);

-- Accounts. Only a BCrypt hash of the password is stored.
create table app_user (
    id                 bigserial    primary key,
    name               varchar(60)  not null,
    email              varchar(254) not null,
    password_hash      varchar(100) not null,
    role               varchar(20)  not null default 'USER' check (role in ('USER', 'ADMIN')),
    plan_code          varchar(20)  not null default 'FREE' references plan (code),
    credits_remaining  integer      not null default 0 check (credits_remaining >= 0),
    credits_reset_at   timestamptz  not null,
    created_at         timestamptz  not null default now(),
    last_login_at      timestamptz,
    failed_attempts    integer      not null default 0,
    locked_until       timestamptz,
    constraint uq_app_user_email unique (email)
);

-- Every credit movement, so a balance can always be explained.
create table credit_transaction (
    id             bigserial    primary key,
    user_id        bigint       not null references app_user (id) on delete cascade,
    delta          integer      not null,
    balance_after  integer      not null check (balance_after >= 0),
    kind           varchar(20)  not null check (kind in ('SIGNUP', 'MONTHLY_RESET', 'RUN', 'FIX', 'REFUND', 'ADMIN', 'PLAN_CHANGE')),
    description    varchar(200),
    reference      varchar(80),
    created_at     timestamptz  not null default now()
);
create index idx_credit_transaction_user on credit_transaction (user_id, created_at desc);
create index idx_credit_transaction_reference on credit_transaction (reference);

-- Requests to move to a paid plan, approved by an admin until a payment provider is connected.
create table upgrade_request (
    id          bigserial    primary key,
    user_id     bigint       not null references app_user (id) on delete cascade,
    plan_code   varchar(20)  not null references plan (code),
    status      varchar(20)  not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
    created_at  timestamptz  not null default now(),
    decided_at  timestamptz,
    decided_by  bigint       references app_user (id) on delete set null
);
create unique index uq_upgrade_request_pending on upgrade_request (user_id) where status = 'PENDING';

-- Benchmark results, imported from results/<source>/results.json.
create table agent_run (
    id             bigserial     primary key,
    source         varchar(80)   not null,
    config         varchar(200)  not null,
    model          varchar(200)  not null,
    strategy       varchar(20)   not null,
    task           varchar(80)   not null,
    difficulty     varchar(20),
    resolved       boolean       not null,
    outcome        varchar(30),
    hidden_passed  integer       not null,
    hidden_total   integer       not null,
    visible_passed boolean       not null,
    self_accepted  boolean       not null,
    steps          integer       not null,
    seconds        double precision not null,
    tokens         bigint        not null,
    cost           double precision not null,
    summary        varchar(700),
    constraint uq_agent_run unique (source, config, task)
);
create index idx_agent_run_source on agent_run (source);
