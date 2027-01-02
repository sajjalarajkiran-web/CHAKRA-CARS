import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleOptions, jsonResponse } from '../_shared/cors.ts';
import { computeQuote } from '../_shared/pricing.ts';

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
