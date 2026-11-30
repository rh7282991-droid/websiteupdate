-- ============================================================
-- ShopNoz — সব প্রোডাক্টে কালার যোগ  (সংশোধিত সংস্করণ)
-- Supabase → SQL Editor → New query → পুরোটা পেস্ট → Run
-- ------------------------------------------------------------
-- colors কলাম text[] বা jsonb — দুই ধরনের জন্যই কাজ করবে,
-- তাই টাইপ-এর জন্য আর এরর আসবে না।
-- ============================================================

do $$
declare
  col_type text;
  stmt     text;
begin
  select data_type into col_type
  from information_schema.columns
  where table_schema = 'public'
    and table_name   = 'products'
    and column_name  = 'colors';

  raise notice 'products.colors type = %', col_type;

  stmt := format($q$
    update public.products as p
    set colors = %s
    from (values
      ('45885abb-c868-4f20-92b4-f5e3f93a487c', array['Amber Orange', 'Gold']::text[]),  -- Amber Royale Chiffon
      ('3e41e6c9-fa72-4ef9-a0d4-622490c20855', array['Azure Blue', 'White']::text[]),  -- Azure Snow Pakistani Set
      ('af92f36a-cf85-4619-9157-194b86fd84c9', array['Black', 'Deep Red']::text[]),  -- Black Royal Print Suit
      ('40f2d889-fe47-420e-94c1-bc549031369f', array['Blush Beige']::text[]),  -- Blush Beige Floral Luxe
      ('951d837b-b439-41ff-848f-af675675192d', array['Blush Gold', 'Ivory']::text[]),  -- Blush Gold Bridal Lehenga
      ('1f833c23-c28e-4645-a16f-2a8894e0f60d', array['Blush Pink', 'Pearl White']::text[]),  -- Blush Pearl Embroidery
      ('fbfec6a9-c84e-4a75-b829-fa281287c01e', array['Burgundy']::text[]),  -- Burgundy Luxury Frock
      ('bc97a33c-2d87-426d-8e9d-c8aa623bcad5', array['Burgundy', 'Gold']::text[]),  -- Burgundy Premium Frock
      ('6465f223-836a-4870-9df9-e58b2dc40c9b', array['Caramel Brown']::text[]),  -- Caramel Grace Gown
      ('8247e06c-d22a-4c11-8567-2bcde73eb4de', array['Chocolate Brown']::text[]),  -- Chocolate Royal Gown
      ('646d9e64-e1ae-41c2-a507-015e10623e51', array['Crimson']::text[]),  -- Crimson Heritage Suit
      ('be5a9379-3c48-4716-9c86-fdda5f5bb6d1', array['Deep Purple']::text[]),  -- Deep Purple Ball Gown
      ('c7152d1f-ab02-4fe5-9921-53b869eac7b8', array['Denim Blue']::text[]),  -- Denim Bloom Formal
      ('85c2bc63-8e11-4eb1-9dae-845373afaa79', array['Emerald Green', 'Crimson']::text[]),  -- Emerald Crimson Embroidered Set
      ('330598f7-eb2e-4c0c-af25-8ee43dd4afc5', array['Emerald Green']::text[]),  -- Emerald Heritage Suit
      ('156f71b5-3b45-43b0-824f-8cae6ada4dce', array['Sage Green']::text[]),  -- Ethereal Bloom Gown
      ('b7e90397-37f7-4a53-b9ee-4f3b1a65e7cd', array['Antique Gold']::text[]),  -- Golden Noor Formal Set
      ('e8420d2f-31e1-4cdf-9680-5dbd9e28bd5c', array['Charcoal Grey', 'Silver']::text[]),  -- Grey Silver Luxe
      ('0fdf1059-db2b-4a1c-a9aa-af8fb15a2cb1', array['Ivory', 'Azure Blue']::text[]),  -- Ivory Azure Embroidered Suit
      ('3d1480f7-38f6-48a5-a42c-4321094e61f0', array['Ivory', 'Champagne Gold']::text[]),  -- Ivory Bloom Gharara
      ('e414964d-d950-4372-bac0-3e1571743423', array['Lavender', 'Cream']::text[]),  -- Lavender Ombre Set
      ('b1cba24e-74a2-4624-aeba-bf6717b18e4d', array['Maroon']::text[]),  -- Maroon Crystal Chiffon
      ('0b77a833-f490-46d0-98b5-3b835a07625e', array['Maroon', 'Antique Gold']::text[]),  -- Maroon Gold Flare Dress
      ('64c6dfdb-11d9-49fe-b38d-cc049673e01e', array['Mauve']::text[]),  -- Mauve Crystal Set
      ('3c576a8b-457d-40b9-bd25-e35a04520777', array['Mocha Brown']::text[]),  -- Mocha Luxe Formal
      ('0f21dd73-e0ad-4c3b-8bb1-4effc8abfb2c', array['Mustard Yellow']::text[]),  -- Mustard Festive Set
      ('9dd275f9-dd33-48b4-87b9-a8951c746737', array['Rose Pink', 'Rose Gold']::text[]),  -- Rose Crystal Glam
      ('65a3f1ed-86af-4269-bcdb-7e80555a25b6', array['Rose Pink']::text[]),  -- Rose Heart Casual Co-Ord
      ('b675ba3d-4a3f-493a-a749-23261b2af4ad', array['Royal Purple', 'Gold']::text[]),  -- Royal Orchid Chiffon
      ('6690156f-db7e-48b6-83ee-f67f7e1e3612', array['Sage Green']::text[]),  -- Sage Elegance Suit
      ('52dd30aa-f2f2-481f-9292-f351dcd80c8a', array['Sage Green', 'Champagne Gold']::text[]),  -- Sage Gold Royal Gown
      ('437d4d0d-f030-4b31-bb86-f5f0d00e2582', array['Seafoam Green', 'Crimson']::text[]),  -- Seafoam Green Embroidered Set
      ('73862ffc-299d-4b14-8743-22261e44ec65', array['Soft Pink']::text[]),  -- Soft Pink Floral Co-Ord
      ('8497df9b-d4c8-4177-ba27-73af7afda26d', array['Tea Pink', 'Bottle Green']::text[]),  -- Tea Pink Embroidered Suit
      ('3d6228d5-c3d3-48cd-90b9-049e91051c65', array['Teal', 'Ivory']::text[])  -- Teal Royal Lehenga
    ) as v(id, colors)
    where p.id::text = v.id
  $q$, case when col_type = 'jsonb' then 'to_jsonb(v.colors)' else 'v.colors' end);

  execute stmt;
end $$;

-- ------------------------------------------------------------
-- চেক: কোন প্রোডাক্টে কী কী কালার বসেছে
-- ------------------------------------------------------------
select name, colors, cardinality(colors) as color_count
from public.products
order by name;

select count(*) filter (where cardinality(colors) > 0) as with_colors,
       count(*) as total_products
from public.products;
