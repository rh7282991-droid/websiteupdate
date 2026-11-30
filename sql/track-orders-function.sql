-- ============================================================
-- ShopNoz — শুধু মোবাইল নম্বর দিয়ে অর্ডার ট্র্যাকিং চালু করা
-- ------------------------------------------------------------
-- Supabase → SQL Editor → New query → পুরোটা পেস্ট → Run
--
-- এরপর track.html-এ শুধু মোবাইল নম্বর দিলেই ওই নম্বরের সব অর্ডার
-- (সর্বোচ্চ ২০টি, নতুন আগে) স্ট্যাটাস/আইটেম/টাইমলাইন সহ দেখাবে।
-- idempotent — বারবার চালালেও সমস্যা নেই।
-- ============================================================

create or replace function public.track_orders(p_phone text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with digits as (
    select right(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), 11) as d,
           length(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'))       as len
  ),
  matched as (
    select o.*
      from public.orders o, digits
     where digits.len >= 11
       and right(regexp_replace(coalesce(o.phone, ''), '[^0-9]', '', 'g'), 11) = digits.d
     order by o.created_at desc
     limit 20
  ),
  built as (
    select m.created_at,
           jsonb_build_object(
             'order', jsonb_build_object(
               'order_no',       m.order_no,
               'status',         m.status,
               'payment_status', m.payment_status,
               'payment_method', m.payment_method,
               'subtotal',       m.subtotal,
               'delivery_fee',   m.delivery_fee,
               'discount',       m.discount,
               'total',          m.total,
               'created_at',     m.created_at,
               'city',           m.city,
               'customer_name',  left(coalesce(m.customer_name, ''), 3) || '***',
               'phone_masked',   '***' || right((select d from digits), 3),
               'courier_name',   to_jsonb(m) ->> 'courier_name',
               'tracking_code',  to_jsonb(m) ->> 'tracking_code',
               'tracking_url',   to_jsonb(m) ->> 'tracking_url',
               'shipped_at',     to_jsonb(m) ->> 'shipped_at'
             ),
             'items', coalesce((
                select jsonb_agg(jsonb_build_object(
                         'product_name', i.product_name,
                         'size',         i.size,
                         'qty',          i.qty,
                         'unit_price',   i.unit_price,
                         'line_total',   i.line_total,
                         'image_url',    i.image_url
                       ) order by i.id)
                  from public.order_items i
                 where i.order_id = m.id
             ), '[]'::jsonb),
             'timeline', coalesce((
                select jsonb_agg(jsonb_build_object(
                         'status', e.status,
                         'note',   e.note,
                         'actor',  e.actor,
                         'at',     e.created_at
                       ) order by e.created_at)
                  from public.order_events e
                 where e.order_id = m.id
             ), '[]'::jsonb)
           ) as entry
      from matched m
  )
  select case
    when (select len from digits) < 11
      then jsonb_build_object('ok', false, 'error', 'INVALID_PHONE')
    when (select count(*) from built) = 0
      then jsonb_build_object('ok', false, 'error', 'NOT_FOUND')
    else jsonb_build_object(
           'ok', true,
           'count', (select count(*) from built),
           'orders', (select coalesce(jsonb_agg(entry order by created_at desc), '[]'::jsonb) from built)
         )
  end;
$$;

revoke all on function public.track_orders(text) from public;
grant execute on function public.track_orders(text) to anon, authenticated;

-- যাচাই: track_orders_fn = 1 হলে ঠিক আছে
select count(*) as track_orders_fn
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'track_orders';
