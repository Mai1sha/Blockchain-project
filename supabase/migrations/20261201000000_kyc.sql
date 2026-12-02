create table if not exists public.kyc_applications (
  id                 uuid primary key default gen_random_uuid(),
  wallet             text not null check (wallet ~ '^0x[0-9a-f]{40}$'),
  legal_name         text not null check (char_length(legal_name) between 2 and 120),
  email              text not null check (char_length(email) between 5 and 254),
  country            text not null check (char_length(country) between 2 and 60),
  date_of_birth      date not null,
  id_type            text not null check (id_type in ('passport', 'national_id', 'driving_licence')),
  id_number          text not null check (char_length(id_number) between 4 and 40),
  document_path      text not null,
  document_type      text not null check (document_type in ('application/pdf', 'image/jpeg', 'image/png')),
  status             text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected')),
  review_note        text check (char_length(review_note) <= 500),
  reviewer_wallet    text check (reviewer_wallet ~ '^0x[0-9a-f]{40}$'),
  reviewed_at        timestamptz,
  credential_id      uuid unique,
  chain_tx           text check (chain_tx ~ '^0x[0-9a-f]{64}$'),
  chain_recorded_at  timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create unique index if not exists kyc_one_pending_per_wallet
  on public.kyc_applications (wallet)
  where status = 'submitted';
create index if not exists kyc_wallet_idx on public.kyc_applications (wallet, created_at desc);
create index if not exists kyc_status_idx on public.kyc_applications (status, created_at);

alter table public.kyc_applications enable row level security;
revoke all on public.kyc_applications from anon, authenticated;
grant select, insert, update, delete on public.kyc_applications to service_role;

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('kyc-documents', 'kyc-documents', false, 3145728, array['application/pdf', 'image/jpeg', 'image/png'])
    on conflict (id) do nothing;
  end if;
end $$;
