-- ============================================================================
-- ShopNoz FEATURE — PHONE-ONLY ORDER TRACKING (multiple orders)
-- ----------------------------------------------------------------------------
-- চালান: Supabase Dashboard → SQL Editor → New query → paste → Run   (idempotent)
--
-- কী দেয়:
--   ১) RPC `track_orders(p_phone)` — শুধু মোবাইল নম্বর দিলেই ওই নম্বরের
--      সব অর্ডার (সর্বোচ্চ ২০টি, নতুন আগে) সারাংশ + আইটেম + timeline সহ
--   ২) পুরনো `track_order(order_no, phone)` অপরিবর্তিত থাকে — কিছু ভাঙে না
--   ৩) নাম mask করা, ঠিকানা নয় শুধু শহর, ফোন শুধু শেষ ৩ ডিজিট
--
-- অন্য কিছু লাগবে না। `js/track.js` নিজেই এই RPC খুঁজে নেবে।
-- ============================================================================

create or replace function public.track_orders(p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_raw      text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_digits   text;
  v_orders   jsonb;
begin
  -- কমপক্ষে ১১ ডিজিট দরকার (দেশের কোড থাকলে শেষ ১১ ডিজিটই ধরা হয়)
  if length(v_raw) < 11 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_PHONE');
  end if;

  v_digits := right(v_raw, 11);

  with matched as (
    select o.id, o.created_at
      from public.orders o
     where right(regexp_replace(coalesce(o.phone, ''), '[^0-9]', '', 'g'), 11) = v_digits
     order by o.created_at desc
     limit 20
  ),
  built as (
    select
      m.created_at,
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
          'customer_name',  case
                              when length(coalesce(m.customer_name, '')) <= 3
                                then left(coalesce(m.customer_name, ''), 1) || '***'
                              else left(m.customer_name, 3) || '***'
                            end,
          'phone_masked',   '***' || right(v_digits, 3),
          'courier_name',   to_jsonb(m) ->> 'courier_name',
          'tracking_code',  to_jsonb(m) ->> 'tracking_code',
          'tracking_url',   to_jsonb(m) ->> 'tracking_url',
          'shipped_at',     to_jsonb(m) ->> 'shipped_at'
        ),
        'items', (
          select coalesce(
                   jsonb_agg(
                     jsonb_build_object(
                       'product_name', i.product_name,
                       'size',         i.size,
                       'qty',          i.qty,
                       'unit_price',   i.unit_price,
                       'line_total',   i.line_total,
                       'image_url',    i.image_url
                     ) order by i.id
                   ),
                   '[]'::jsonb
                 )
            from public.order_items i
           where i.order_id = m.id
        ),
        'timeline', case
                      when tg.tl is null or tg.tl = '[]'::jsonb then
                        jsonb_build_array(
                          jsonb_build_object(
                            'status', m.status,
                            'note',   'Order placed',
                            'actor',  'system',
                            'at',     m.created_at
                          )
                        )
                      else tg.tl
                    end
      ) as entry
    from public.orders m
    join matched mm on mm.id = m.id
    cross join lateral (
      select coalesce(
               jsonb_agg(
                 jsonb_build_object(
                   'status', e.status,
                   'note',   e.note,
                   'actor',  e.actor,
                   'at',     e.created_at
                 ) order by e.created_at
               ),
               '[]'::jsonb
             ) as tl
        from public.order_events e
       where e.order_id = m.id
    ) tg
  )
  select coalesce(jsonb_agg(entry order by created_at desc), '[]'::jsonb)
    into v_orders
    from built;

  if v_orders = '[]'::jsonb then
    return jsonb_build_object('ok', false, 'error', 'NOT_FOUND');
  end if;

  return jsonb_build_object(
    'ok', true,
    'count', jsonb_array_length(v_orders),
    'orders', v_orders
  );
exception when others then
  return jsonb_build_object('ok', false, 'error', 'TRACK_FAILED', 'detail', sqlerrm);
end;
$$;

revoke all on function public.track_orders(text) from public;
grant execute on function public.track_orders(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- যাচাই (Run করার পর আউটপুট দেখুন: track_orders_fn = 1 হলে ঠিক আছে)
-- ----------------------------------------------------------------------------
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'track_orders') as track_orders_fn,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'track_order')  as track_order_fn;
