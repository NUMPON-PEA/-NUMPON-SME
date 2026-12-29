-- =====================================================================
-- NUMPON-SME : ฐานข้อมูลระบบใบเสนอราคา/บัญชี NP_Service บน Supabase
-- วิธีใช้: Supabase Dashboard → SQL Editor → New query → วางทั้งไฟล์ → Run
-- รันซ้ำได้ (ใช้ if not exists / or replace)
-- ข้อมูลแยกตามผู้ใช้ (owner_id = auth.uid()) ด้วย Row Level Security
-- =====================================================================

-- ---------- ข้อมูลกิจการ (1 แถวต่อผู้ใช้) ----------
create table if not exists public.company (
  owner_id   uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  name       text not null default 'NP Service',
  tax_id     text,
  branch     text default 'สำนักงานใหญ่',
  addr       text,
  phone      text,
  email      text,
  updated_at timestamptz not null default now()
);

-- ---------- ผู้ติดต่อ: ลูกค้า / ผู้จำหน่าย ----------
create table if not exists public.contacts (
  id         text primary key,
  owner_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type       text not null default 'customer' check (type in ('customer','vendor')),
  name       text not null,
  tax_id     text,
  branch     text,
  addr       text,
  phone      text,
  email      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- สินค้า / บริการ ----------
create table if not exists public.products (
  id         text primary key,
  owner_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code       text,
  name       text not null,
  unit       text,
  price      numeric(14,2) not null default 0,
  buy_price  numeric(14,2) not null default 0,   -- ต้นทุน
  category   text,
  description text,
  barcode    text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- เอกสารขาย: QT ใบเสนอราคา / IV ใบแจ้งหนี้ / RE ใบเสร็จ ----------
create table if not exists public.docs (
  id          text primary key,
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type        text not null check (type in ('QT','IV','RE')),
  no          text not null,
  date        date not null default current_date,
  due         date,
  contact_id  text references public.contacts(id) on delete set null,
  project     text,                         -- ชื่องาน / สถานที่ติดตั้ง
  items       jsonb not null default '[]',  -- [{name,unit,qty,price,disc}]
  vat         boolean not null default true,
  wht         numeric(5,2) not null default 0,
  status      text not null default 'draft' check (status in ('draft','pending','approved','done','paid','partial')),
  note        text,
  ref         text,                         -- เลขที่เอกสารต้นทาง
  deposit     jsonb,                        -- มัดจำ {mode:'pct'|'amt', val, use:'info'|'paid'|'bill'}
  sub_total   numeric(14,2) not null default 0,
  vat_amount  numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  wht_amount  numeric(14,2) not null default 0,
  net_total   numeric(14,2) not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner_id, no)
);

-- ---------- ค่าใช้จ่าย ----------
create table if not exists public.expenses (
  id          text primary key,
  owner_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  no          text,
  date        date not null default current_date,
  vendor_id   text references public.contacts(id) on delete set null,
  cat         text,
  description text,
  amount      numeric(14,2) not null default 0,   -- ก่อน VAT
  vat         boolean not null default true,
  wht         numeric(5,2) not null default 0,
  status      text not null default 'paid' check (status in ('paid','unpaid')),
  vat_amount  numeric(14,2) not null default 0,
  net_total   numeric(14,2) not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------- ดัชนี ----------
create index if not exists contacts_owner_idx on public.contacts(owner_id);
create index if not exists products_owner_idx on public.products(owner_id);
create index if not exists products_owner_name_idx on public.products(owner_id, name);
-- โปรเจกต์ที่สร้างก่อนมีคอลัมน์เหล่านี้
alter table public.products add column if not exists buy_price numeric(14,2) not null default 0;
alter table public.products add column if not exists category text;
alter table public.products add column if not exists description text;
alter table public.products add column if not exists barcode text;
create index if not exists docs_owner_date_idx on public.docs(owner_id, date desc);
create index if not exists docs_contact_idx on public.docs(contact_id);
create index if not exists expenses_owner_date_idx on public.expenses(owner_id, date desc);

-- ---------- updated_at อัตโนมัติ ----------
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$ begin new.updated_at = now(); return new; end $$;

do $$ declare t text; begin
  foreach t in array array['company','contacts','products','docs','expenses'] loop
    execute format('drop trigger if exists touch_%1$s on public.%1$s', t);
    execute format('create trigger touch_%1$s before update on public.%1$s for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ---------- Row Level Security: เห็นและแก้ได้เฉพาะข้อมูลของตัวเอง ----------
do $$ declare t text; begin
  foreach t in array array['company','contacts','products','docs','expenses'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))', t);
  end loop;
end $$;

-- ---------- คลังสินค้า ----------
alter table public.products add column if not exists track boolean not null default false;      -- นับสต็อกสินค้านี้
alter table public.products add column if not exists min_stock numeric(14,3) not null default 0; -- จุดสั่งซื้อขั้นต่ำ
alter table public.products add column if not exists aliases jsonb not null default '[]';      -- ชื่อที่เคยเห็นในบิลของผู้จำหน่าย (ผูกกับสินค้านี้)
alter table public.expenses add column if not exists items jsonb not null default '[]';         -- สินค้าที่ซื้อเข้าคลัง [{pid,name,qty,cost}]

-- ความเคลื่อนไหวสต็อกที่บันทึกเอง: นำเข้า (import) / ปรับยอด (adjust)
-- (รับเข้าจากค่าใช้จ่าย และตัดออกจากใบเสร็จ คำนวณจากเอกสารโดยตรง)
create table if not exists public.stock_moves (
  id         text primary key,
  owner_id   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product_id text not null references public.products(id) on delete cascade,
  date       date not null default current_date,
  qty        numeric(14,3) not null,            -- + เข้า / - ออก
  type       text not null default 'adjust' check (type in ('import','adjust')),
  ref        text,
  note       text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists stock_moves_owner_idx on public.stock_moves(owner_id);
create index if not exists stock_moves_product_idx on public.stock_moves(product_id);
drop trigger if exists touch_stock_moves on public.stock_moves;
create trigger touch_stock_moves before update on public.stock_moves for each row execute function public.touch_updated_at();
alter table public.stock_moves enable row level security;
drop policy if exists "own rows" on public.stock_moves;
create policy "own rows" on public.stock_moves for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- ---------- วิวสรุปรายเดือน (ใช้ทำรายงาน / ภ.พ.30) ----------
create or replace view public.monthly_summary with (security_invoker = true) as
select owner_id, date_trunc('month', date)::date as month,
       sum(sub_total)  filter (where type = 'RE') as income,
       sum(vat_amount) filter (where type = 'RE') as output_vat,
       sum(wht_amount) filter (where type = 'RE') as wht_credit,
       sum(net_total)  filter (where type = 'IV' and status = 'pending') as receivable
from public.docs group by 1, 2;

-- v1.7 มัดจำ (สำหรับฐานข้อมูลที่สร้างไว้ก่อนแล้ว)
alter table public.docs add column if not exists deposit jsonb;

-- v1.8 สถานะ ชำระบางส่วน (partial)
alter table public.docs drop constraint if exists docs_status_check;
alter table public.docs add constraint docs_status_check check (status in ('draft','pending','approved','done','paid','partial'));
