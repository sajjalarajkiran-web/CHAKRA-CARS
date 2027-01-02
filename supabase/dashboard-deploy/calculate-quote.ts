import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Shared CORS headers for CHAKRA CARS Supabase Edge Functions.
// Configure ALLOWED_ORIGIN secret in production (defaults to '*' for easy setup).

function getCorsHeaders(req: Request): Record<string, string> {
  const allowed = Deno.env.get('ALLOWED_ORIGIN') || '*';
  const origin = req.headers.get('origin') || '*';
  const allowOrigin = allowed === '*' ? '*' : (allowed.split(',').map((s) => s.trim()).includes(origin) ? origin : allowed.split(',')[0].trim());

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json; charset=utf-8'
  };
}

function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: getCorsHeaders(req)
  });
}

function handleOptions(req: Request): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }
  return null;
}

// Authoritative server-side rental pricing engine.
// Used identically by `calculate-quote` and `create-booking`.

interface VehiclePricingInput {
  id: string;
  name: string;
  variant: string;
  daily_price: number;
  hourly_price: number | null;
  hourly_enabled: boolean;
}

interface PricingSettingsRow {
  hourly_enabled: boolean;
  hourly_rate: number | null;
  daily_rate: number | null;
  min_booking_hours: number;
  extra_hour_rate: number;
  late_return_rate_per_hour: number;
  promo_discount_percent: number;
  promo_label: string | null;
  launch_offer_enabled: boolean;
  launch_offer_label: string | null;
  launch_offer_discount_percent: number;
  pending_expiry_hours: number;
}

interface QuoteBreakdown {
  duration_hours: number;
  full_days: number;
  extra_hours: number;
  mode: 'hourly' | 'daily' | 'daily_plus_extra';
  daily_rate: number;
  hourly_rate: number | null;
  extra_hour_rate: number;
  late_return_rate_per_hour: number;
  min_booking_hours: number;
  base_amount: number;
  additional_charges: number;
  promo_discount_percent: number;
  promo_discount_amount: number;
  promo_label: string | null;
  launch_discount_percent: number;
  launch_discount_amount: number;
  launch_label: string | null;
  total_discount: number;
  estimated_total: number;
  currency: 'INR';
  pending_expiry_hours: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function computeQuote(
  vehicle: VehiclePricingInput,
  globalRule: PricingSettingsRow | null,
  vehicleRule: PricingSettingsRow | null,
  pickupAt: Date,
  returnAt: Date
): { ok: true; quote: QuoteBreakdown } | { ok: false; error: string } {
  const diffMs = returnAt.getTime() - pickupAt.getTime();
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    return { ok: false, error: 'Return date and time must be after pickup date and time.' };
  }

  const durationHours = round2(diffMs / 3_600_000);
  const minHours = Number(vehicleRule?.min_booking_hours ?? globalRule?.min_booking_hours ?? 24);
  if (durationHours < minHours) {
    return {
      ok: false,
      error: `Minimum booking duration is ${minHours} hour${minHours === 1 ? '' : 's'}.`
    };
  }

  const dailyRate = Number(vehicleRule?.daily_rate ?? vehicle.daily_price ?? globalRule?.daily_rate ?? 0);
  const hourlyEnabled = Boolean(vehicleRule?.hourly_enabled ?? vehicle.hourly_enabled ?? globalRule?.hourly_enabled ?? false);
  const rawHourly = vehicleRule?.hourly_rate ?? vehicle.hourly_price ?? globalRule?.hourly_rate ?? null;
  const hourlyRate = rawHourly !== null && Number(rawHourly) > 0 ? Number(rawHourly) : null;
  const extraHourRate = Number(vehicleRule?.extra_hour_rate ?? globalRule?.extra_hour_rate ?? (hourlyRate ?? 0));
  const lateRate = Number(vehicleRule?.late_return_rate_per_hour ?? globalRule?.late_return_rate_per_hour ?? 0);
  const pendingExpiryHours = Number(vehicleRule?.pending_expiry_hours ?? globalRule?.pending_expiry_hours ?? 24);

  let mode: QuoteBreakdown['mode'] = 'daily';
  let fullDays = 0;
  let extraHours = 0;
  let baseAmount = 0;
  let additionalCharges = 0;

  if (hourlyEnabled && hourlyRate !== null && durationHours < 24) {
    mode = 'hourly';
    const billedHours = Math.ceil(durationHours);
    baseAmount = round2(billedHours * hourlyRate);
    extraHours = billedHours;
  } else {
    fullDays = Math.floor(durationHours / 24);
    const remainder = round2(durationHours - fullDays * 24);
    if (remainder <= 0.01) {
      mode = 'daily';
      baseAmount = round2(fullDays * dailyRate);
    } else if (extraHourRate > 0) {
      mode = 'daily_plus_extra';
      extraHours = Math.ceil(remainder);
      baseAmount = round2(fullDays * dailyRate);
      additionalCharges = round2(extraHours * extraHourRate);
      // Cap extra-hour charges so they never exceed one full extra day unfairly
      if (additionalCharges > dailyRate) {
        additionalCharges = round2(dailyRate);
      }
    } else {
      mode = 'daily';
      fullDays = Math.ceil(durationHours / 24);
      baseAmount = round2(fullDays * dailyRate);
    }
  }

  const subtotal = round2(baseAmount + additionalCharges);

  const promoPct = Number(vehicleRule?.promo_discount_percent ?? globalRule?.promo_discount_percent ?? 0);
  const promoLabel = vehicleRule?.promo_label ?? globalRule?.promo_label ?? null;
  const promoDiscount = promoPct > 0 ? round2((subtotal * promoPct) / 100) : 0;

  const launchEnabled = Boolean(vehicleRule?.launch_offer_enabled ?? globalRule?.launch_offer_enabled ?? false);
  const launchPct = launchEnabled ? Number(vehicleRule?.launch_offer_discount_percent ?? globalRule?.launch_offer_discount_percent ?? 0) : 0;
  const launchLabel = launchEnabled ? (vehicleRule?.launch_offer_label ?? globalRule?.launch_offer_label ?? 'Launch Offer') : null;
  const launchDiscount = launchPct > 0 ? round2((subtotal * launchPct) / 100) : 0;

  const totalDiscount = round2(Math.min(subtotal, promoDiscount + launchDiscount));
  const estimatedTotal = round2(Math.max(0, subtotal - totalDiscount));

  return {
    ok: true,
    quote: {
      duration_hours: durationHours,
      full_days: fullDays,
      extra_hours: extraHours,
      mode,
      daily_rate: dailyRate,
      hourly_rate: hourlyEnabled ? hourlyRate : null,
      extra_hour_rate: extraHourRate,
      late_return_rate_per_hour: lateRate,
      min_booking_hours: minHours,
      base_amount: baseAmount,
      additional_charges: additionalCharges,
      promo_discount_percent: promoPct,
      promo_discount_amount: promoDiscount,
      promo_label: promoLabel,
      launch_discount_percent: launchPct,
      launch_discount_amount: launchDiscount,
      launch_label: launchLabel,
      total_discount: totalDiscount,
      estimated_total: estimatedTotal,
      currency: 'INR',
      pending_expiry_hours: pendingExpiryHours
    }
  };
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  try {
    const body = await req.json();
    const { vehicle_id, pickup_at, return_at } = body ?? {};

    if (!vehicle_id || !pickup_at || !return_at) {
      return jsonResponse(req, { error: 'vehicle_id, pickup_at, and return_at are required.' }, 400);
    }

    const pickupDate = new Date(pickup_at);
    const returnDate = new Date(return_at);
    if (Number.isNaN(pickupDate.getTime()) || Number.isNaN(returnDate.getTime())) {
      return jsonResponse(req, { error: 'Invalid date or time format.' }, 400);
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const { data: vehicle, error: vErr } = await supabase
      .from('vehicles')
      .select('id, name, variant, daily_price, hourly_price, hourly_enabled, is_active, is_available')
      .eq('id', vehicle_id)
      .single();

    if (vErr || !vehicle || !vehicle.is_active) {
      return jsonResponse(req, { error: 'Selected vehicle was not found.' }, 404);
    }

    const { data: rules } = await supabase
      .from('pricing_settings')
      .select('*')
      .or(`vehicle_id.is.null,vehicle_id.eq.${vehicle.id}`);

    const globalRule = (rules || []).find((r) => r.vehicle_id === null) ?? null;
    const vehicleRule = (rules || []).find((r) => r.vehicle_id === vehicle.id) ?? null;

    const result = computeQuote(vehicle, globalRule, vehicleRule, pickupDate, returnDate);
    if (!result.ok) {
      return jsonResponse(req, { error: result.error }, 400);
    }

    // Check confirmed overlaps for instant informational warning
    const { data: overlaps } = await supabase.rpc('get_vehicle_booked_slots', {
      p_vehicle_id: vehicle.id,
      p_from: pickupDate.toISOString(),
      p_to: returnDate.toISOString()
    });

    return jsonResponse(req, {
      vehicle: { id: vehicle.id, name: vehicle.name, variant: vehicle.variant, is_available: vehicle.is_available },
      quote: result.quote,
      has_confirmed_conflict: Array.isArray(overlaps) && overlaps.length > 0,
      conflicting_slots: overlaps || []
    });
  } catch (err) {
    console.error('calculate-quote error:', err);
    return jsonResponse(req, { error: 'Unable to calculate quote right now.' }, 500);
  }
});

