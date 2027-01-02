-- ============================================================================
-- CHAKRA CARS — Initial Seed Data
-- Seeds ONLY real business config, default pricing rules, and the 2 initial
-- vehicles (zero fake bookings, zero fake customers, zero hardcoded passwords).
-- Unknown specs are left NULL so admins can confirm and populate them in /admin.
-- ============================================================================

insert into public.business_settings (
  id,
  business_name,
  subtitle,
  tagline,
  phone_primary,
  phone_secondary,
  whatsapp_number,
  pickup_address,
  city,
  google_maps_url,
  about_text,
  rental_terms,
  payment_instructions
) values (
  1,
  'CHAKRA CARS',
  'CAR RENTALS',
  'Self-Drive Car Rentals | 24/7 Services',
  '90004 90096',
  '90007 80970',
  '919000490096',
  'Saradanagar, Anantapur, Andhra Pradesh, India',
  'Anantapur',
  'https://www.google.com/maps/search/?api=1&query=Saradanagar+Anantapur+Andhra+Pradesh+India',
  'CHAKRA CARS provides premium, well-maintained self-drive cars in Saradanagar, Anantapur for local and outstation journeys with 24/7 support.',
  E'• Valid original driving licence and government ID are required at pickup.\n• Vehicles must be collected from and returned to our Saradanagar, Anantapur pickup location (no home delivery).\n• All bookings remain PENDING until manually approved by our team.\n• Late returns may attract additional hourly charges as configured.\n• Rental policies, deposit, and fuel guidelines will be confirmed by the team before handover.',
  'All payments are handled offline via Cash or UPI directly with CHAKRA CARS after booking approval. Never share UPI PINs, banking passwords, or card credentials online.'
)
on conflict (id) do nothing;

-- Global default pricing settings (admin can configure hourly rates & offers in /admin)
insert into public.pricing_settings (
  vehicle_id,
  hourly_enabled,
  hourly_rate,
  daily_rate,
  min_booking_hours,
  extra_hour_rate,
  late_return_rate_per_hour,
  promo_discount_percent,
  promo_label,
  launch_offer_enabled,
  launch_offer_label,
  launch_offer_discount_percent,
  pending_expiry_hours
)
select
  null,
  false,
  null,
  null,
  24,
  0,
  0,
  0,
  null,
  false,
  null,
  0,
  24
where not exists (
  select 1 from public.pricing_settings where vehicle_id is null
);

-- Vehicle 1: Mahindra XUV 3XO AX5 Petrol MT (₹3,300/day)
-- Only confirmed specifications from the variant name are populated.
insert into public.vehicles (
  slug,
  name,
  variant,
  daily_price,
  hourly_price,
  hourly_enabled,
  fuel_type,
  transmission,
  seating_capacity,
  is_available,
  is_active,
  description,
  policies,
  sort_order
) values (
  'mahindra-xuv-3xo-ax5',
  'Mahindra XUV 3XO',
  'AX5 Petrol MT',
  3300.00,
  null,
  false,
  'Petrol',
  'Manual',
  null,
  true,
  true,
  'Available for self-drive local and outstation trips from Saradanagar, Anantapur.',
  'Collection and return at Saradanagar, Anantapur only. Valid driving licence required.',
  1
)
on conflict (slug) do nothing;

-- Vehicle 2: Maruti Suzuki Swift Dzire ZXI CNG (₹2,500/day)
-- Transmission and seating capacity left NULL so admin confirms exact details.
insert into public.vehicles (
  slug,
  name,
  variant,
  daily_price,
  hourly_price,
  hourly_enabled,
  fuel_type,
  transmission,
  seating_capacity,
  is_available,
  is_active,
  description,
  policies,
  sort_order
) values (
  'maruti-swift-dzire-zxi-cng',
  'Maruti Suzuki Swift Dzire',
  'ZXI CNG',
  2500.00,
  null,
  false,
  'CNG',
  null,
  null,
  true,
  true,
  'Available for self-drive local and outstation trips from Saradanagar, Anantapur.',
  'Collection and return at Saradanagar, Anantapur only. Valid driving licence required.',
  2
)
on conflict (slug) do nothing;
