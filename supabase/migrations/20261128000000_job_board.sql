create extension if not exists pgcrypto;

create table if not exists public.jb_jobs (
  id               uuid primary key default gen_random_uuid(),
  client_wallet    text not null check (client_wallet ~ '^0x[0-9a-f]{40}$'),
  title            text not null check (char_length(title) between 3 and 120),
  description      text not null check (char_length(description) between 10 and 4000),
  budget_wei       text check (budget_wei ~ '^[1-9][0-9]{0,40}$'),
  bid_deadline     timestamptz not null,
  review_days      integer not null check (review_days between 1 and 30),
  status           text not null default 'open'
                     check (status in ('open', 'awarded', 'funded', 'cancelled')),
  selected_bid_id  uuid,
  spec_text        text,
  spec_hash        text check (spec_hash ~ '^0x[0-9a-f]{64}$'),
  engagement_id    text unique check (engagement_id ~ '^[1-9][0-9]{0,30}$'),
  funded_tx        text check (funded_tx ~ '^0x[0-9a-f]{64}$'),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists jb_jobs_status_idx on public.jb_jobs (status, bid_deadline);
create index if not exists jb_jobs_client_idx on public.jb_jobs (client_wallet);

create table if not exists public.jb_bids (
  id               uuid primary key default gen_random_uuid(),
  job_id           uuid not null references public.jb_jobs (id) on delete cascade,
  provider_wallet  text not null check (provider_wallet ~ '^0x[0-9a-f]{40}$'),
  amount_wei       text not null check (amount_wei ~ '^[1-9][0-9]{0,40}$'),
  delivery_days    integer not null check (delivery_days between 1 and 180),
  message          text not null default '' check (char_length(message) <= 2000),
  status           text not null default 'active'
                     check (status in ('active', 'withdrawn', 'selected', 'not_selected')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create unique index if not exists jb_bids_one_live_per_provider
  on public.jb_bids (job_id, provider_wallet)
  where status in ('active', 'selected');
create index if not exists jb_bids_provider_idx on public.jb_bids (provider_wallet);

alter table public.jb_jobs
  drop constraint if exists jb_jobs_selected_bid_fk;
alter table public.jb_jobs
  add constraint jb_jobs_selected_bid_fk
  foreign key (selected_bid_id) references public.jb_bids (id);

create table if not exists public.jb_nonces (
  nonce         uuid primary key default gen_random_uuid(),
  wallet        text not null check (wallet ~ '^0x[0-9a-f]{40}$'),
  operation     text not null,
  payload_hash  text not null,
  message       text not null,
  expires_at    timestamptz not null,
  used_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists jb_nonces_wallet_idx on public.jb_nonces (wallet, created_at);

alter table public.jb_jobs   enable row level security;
alter table public.jb_bids   enable row level security;
alter table public.jb_nonces enable row level security;

revoke all on public.jb_jobs, public.jb_bids, public.jb_nonces from anon, authenticated;

create or replace function public.jb_select_bid(
  p_job_id      uuid,
  p_bid_id      uuid,
  p_client      text,
  p_spec_text   text,
  p_spec_hash   text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job public.jb_jobs%rowtype;
  v_bid public.jb_bids%rowtype;
begin
  select * into v_job from public.jb_jobs where id = p_job_id for update;
  if not found then raise exception 'JOB_NOT_FOUND'; end if;
  if v_job.client_wallet <> p_client then raise exception 'NOT_JOB_CLIENT'; end if;
  if v_job.status <> 'open' then raise exception 'JOB_NOT_OPEN'; end if;

  select * into v_bid from public.jb_bids where id = p_bid_id and job_id = p_job_id for update;
  if not found then raise exception 'BID_NOT_FOUND'; end if;
  if v_bid.status <> 'active' then raise exception 'BID_NOT_ACTIVE'; end if;

  update public.jb_bids set status = 'selected', updated_at = now() where id = p_bid_id;
  update public.jb_bids set status = 'not_selected', updated_at = now()
    where job_id = p_job_id and id <> p_bid_id and status = 'active';
  update public.jb_jobs
    set status = 'awarded', selected_bid_id = p_bid_id,
        spec_text = p_spec_text, spec_hash = p_spec_hash, updated_at = now()
    where id = p_job_id;
end;
$$;

revoke all on function public.jb_select_bid(uuid, uuid, text, text, text) from public, anon, authenticated;

grant select, insert, update, delete on public.jb_jobs, public.jb_bids, public.jb_nonces to service_role;
grant execute on function public.jb_select_bid(uuid, uuid, text, text, text) to service_role;
