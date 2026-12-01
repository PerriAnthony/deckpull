-- DeckPull sync: run once in the Supabase SQL editor.
-- One row per box, binder, deckbox, deck, wishlist and settings doc, owned by the signed-in account.
create table if not exists public.docs (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  id text not null,
  kind text not null,
  data jsonb,
  t bigint not null default 0,          -- when the device changed it (ms)
  deleted boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists docs_user_updated on public.docs (user_id, updated_at);

alter table public.docs enable row level security;
drop policy if exists "own docs" on public.docs;
create policy "own docs" on public.docs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Stamp the server time on every write, and ignore a write that is older than what is stored.
create or replace function public.docs_stamp() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.t < old.t then return null; end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;
drop trigger if exists docs_stamp on public.docs;
create trigger docs_stamp before insert or update on public.docs for each row execute function public.docs_stamp();
