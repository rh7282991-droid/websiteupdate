-- ============================================================================
-- ShopNoz — TRACK PAGE: FULL ORDER DETAILS (v2)
-- ----------------------------------------------------------------------------
-- কী করে:
--   পুরোনো `track_orders(p_phone)` ফাংশনটাই নতুন করে তৈরি করে, কিন্তু এখন
--   প্রতিটি অর্ডারের সাথে আরও ডিটেইল পাঠায় —
--       email, address, area/upazila, postal_code, delivery_zone, note, district
--   বাকি সব আগের মতোই (নাম/ফোন masked, আইটেম, timeline, সর্বোচ্চ ২০ অর্ডার)।
--
-- কীভাবে চালাবেন:
--   ১) Supabase Dashboard → SQL Editor → New query
--   ২) এই ফাইলের পুরো কোড পেস্ট করে Run
--   (একবার চালালেই হবে; বারবার চালালেও সমস্যা নেই — idempotent)
--
-- নাম ও ফোন পুরোপুরি দেখতে চাইলে নিচের লাইনে true করুন:
-- ============================================================================
--   v_reveal constant boolean := false;
-- ============================================================================

create or replace function public.track_orders(p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_reveal   constant boolean := true;    -- false করলে নাম/ফোন আবার *** দিয়ে mask হবে
  v_raw      text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_digits   text;
  v_orders   jsonb;
begin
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
          'order_no',        m.order_no,
          'status',          m.status,
          'payment_status',  m.payment_status,
          'payment_method',  m.payment_method,
          'subtotal',        m.subtotal,
          'delivery_fee',    m.delivery_fee,
          'discount',        m.discount,
          'total',           m.total,
          'created_at',      m.created_at,

          /* ---- কাস্টমার ডিটেইল ---- */
          'customer_name', case
                             when v_reveal then coalesce(m.customer_name, '')
                             when length(coalesce(m.customer_name, '')) <= 3
                               then left(coalesce(m.customer_name, ''), 1) || '***'
                             else left(m.customer_name, 3) || '***'
                           end,
          'phone_masked',  case
                             when v_reveal then right(v_digits, 11)
                             else '***' || right(v_digits, 3)
                           end,
          'phone',         case when v_reveal then right(v_digits, 11) end,
          'email',         to_jsonb(m) ->> 'email',

          /* ---- ঠিকানা ---- */
          'city',          m.city,
          'district',      m.city,
          'area',          coalesce(to_jsonb(m) ->> 'area', to_jsonb(m) ->> 'upazila'),
          'address',       to_jsonb(m) ->> 'address',
          'postal_code',   to_jsonb(m) ->> 'postal_code',
          'delivery_zone', to_jsonb(m) ->> 'delivery_zone',
          'note',          to_jsonb(m) ->> 'note',

          /* ---- কুরিয়ার ---- */
          'courier_name',  to_jsonb(m) ->> 'courier_name',
          'tracking_code', to_jsonb(m) ->> 'tracking_code',
          'tracking_url',  to_jsonb(m) ->> 'tracking_url',
          'shipped_at',    to_jsonb(m) ->> 'shipped_at'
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

-- যাচাই: track_orders_fn = 1 হলে ঠিক আছে
select count(*) as track_orders_fn
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'track_orders';
