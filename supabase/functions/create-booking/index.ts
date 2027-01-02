import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleOptions, jsonResponse } from '../_shared/cors.ts';
import { computeQuote } from '../_shared/pricing.ts';

function generateReferenceId(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(4);
  crypto.getRandomValues(buf);
  let suffix = '';
  for (let i = 0; i < 4; i++) suffix += chars[buf[i] % chars.length];
  return `CHK-${y}${m}${d}-${suffix}`;
}

async function notifyAdmins(payload: Record<string, unknown>) {
  const webhookUrl = Deno.env.get('ADMIN_NOTIFY_WEBHOOK_URL');
  if (!webhookUrl) return;
  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(Deno.env.get('ADMIN_NOTIFY_WEBHOOK_SECRET')
          ? { 'X-Chakra-Signature': Deno.env.get('ADMIN_NOTIFY_WEBHOOK_SECRET')! }
          : {})
      },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    console.error('Admin notification webhook failed:', err);
  }
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  try {
    const body = await req.json();
    const {
      vehicle_id,
      pickup_at,
      return_at,
      destination,
      travel_purpose,
      additional_info,
      customer
    } = body ?? {};

    // Input validation
    if (!vehicle_id || !pickup_at || !return_at || !destination || !customer) {
      return jsonResponse(req, { error: 'Please fill in all required booking fields.' }, 400);
    }

    const fullName = String(customer.full_name || '').trim();
    const mobileRaw = String(customer.mobile || '').trim();
    const mobileDigits = mobileRaw.replace(/\D/g, '');
    const email = customer.email ? String(customer.email).trim() : null;
    const dlNumber = customer.dl_number ? String(customer.dl_number).trim() : null;
    const destClean = String(destination || '').trim();

    if (fullName.length < 2) {
      return jsonResponse(req, { error: 'Please enter a valid full name.' }, 400);
    }
    if (mobileDigits.length < 10 || mobileDigits.length > 15) {
      return jsonResponse(req, { error: 'Please enter a valid mobile number (10–15 digits).' }, 400);
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse(req, { error: 'Please enter a valid email address.' }, 400);
    }
    if (destClean.length < 2) {
      return jsonResponse(req, { error: 'Please enter your destination.' }, 400);
    }

    const pickupDate = new Date(pickup_at);
    const returnDate = new Date(return_at);
    if (Number.isNaN(pickupDate.getTime()) || Number.isNaN(returnDate.getTime())) {
      return jsonResponse(req, { error: 'Invalid pickup or return date/time.' }, 400);
    }
    if (pickupDate.getTime() < Date.now() - 15 * 60_000) {
      return jsonResponse(req, { error: 'Pickup date and time cannot be in the past.' }, 400);
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // Fetch vehicle + authoritative pricing rules
    const { data: vehicle, error: vErr } = await supabase
      .from('vehicles')
      .select('id, name, variant, daily_price, hourly_price, hourly_enabled, is_active, is_available')
      .eq('id', vehicle_id)
      .single();

    if (vErr || !vehicle || !vehicle.is_active) {
      return jsonResponse(req, { error: 'Selected vehicle is not available.' }, 404);
    }
    if (!vehicle.is_available) {
      return jsonResponse(req, { error: 'This vehicle is currently disabled for bookings.' }, 409);
    }

    const { data: rules } = await supabase
      .from('pricing_settings')
      .select('*')
      .or(`vehicle_id.is.null,vehicle_id.eq.${vehicle.id}`);

    const globalRule = (rules || []).find((r) => r.vehicle_id === null) ?? null;
    const vehicleRule = (rules || []).find((r) => r.vehicle_id === vehicle.id) ?? null;

    // Server computes the authoritative quote — frontend totals are IGNORED.
    const result = computeQuote(vehicle, globalRule, vehicleRule, pickupDate, returnDate);
    if (!result.ok) {
      return jsonResponse(req, { error: result.error }, 400);
    }
    const { quote } = result;

    // Prevent submitting requests directly onto already-confirmed dates
    const { data: overlaps } = await supabase.rpc('get_vehicle_booked_slots', {
      p_vehicle_id: vehicle.id,
      p_from: pickupDate.toISOString(),
      p_to: returnDate.toISOString()
    });
    if (Array.isArray(overlaps) && overlaps.length > 0) {
      return jsonResponse(req, {
        error: 'This vehicle already has a confirmed booking during the selected dates. Please choose different dates or contact us.'
      }, 409);
    }

    // Create customer record
    const { data: newCustomer, error: cErr } = await supabase
      .from('customers')
      .insert({
        full_name: fullName,
        mobile: mobileDigits,
        email,
        dl_number: dlNumber,
        notes: customer.additional_requirements ? String(customer.additional_requirements).trim() : null
      })
      .select('id')
      .single();

    if (cErr || !newCustomer) {
      console.error('customer insert error:', cErr);
      return jsonResponse(req, { error: 'Unable to save customer details.' }, 500);
    }

    // Generate unique reference ID and insert PENDING booking
    const expiresAt = new Date(Date.now() + quote.pending_expiry_hours * 3_600_000).toISOString();
    let booking = null;
    let lastInsertErr = null;

    for (let attempt = 0; attempt < 5; attempt++) {
      const refId = generateReferenceId();
      const { data: inserted, error: bErr } = await supabase
        .from('bookings')
        .insert({
          reference_id: refId,
          vehicle_id: vehicle.id,
          customer_id: newCustomer.id,
          pickup_at: pickupDate.toISOString(),
          return_at: returnDate.toISOString(),
          destination: destClean,
          travel_purpose: travel_purpose ? String(travel_purpose).trim() : null,
          additional_info: additional_info ? String(additional_info).trim() : null,
          status: 'pending', // ALWAYS pending — manual admin approval required
          expires_at: expiresAt,
          duration_hours: quote.duration_hours,
          pricing_breakdown: quote,
          estimated_total: quote.estimated_total
        })
        .select('id, reference_id, status, expires_at, estimated_total')
        .single();

      if (!bErr && inserted) {
        booking = inserted;
        break;
      }
      lastInsertErr = bErr;
      if (bErr?.code !== '23505') break;
    }

    if (!booking) {
      console.error('booking insert error:', lastInsertErr);
      return jsonResponse(req, { error: 'Unable to create booking request.' }, 500);
    }

    // Create default offline UNPAID payment record
    await supabase.from('payments').insert({
      booking_id: booking.id,
      amount: 0,
      method: null,
      status: 'unpaid'
    });

    // Optional admin notification webhook (WhatsApp Business API / Email / automation)
    await notifyAdmins({
      event: 'booking.created',
      reference_id: booking.reference_id,
      status: 'pending',
      vehicle: `${vehicle.name} ${vehicle.variant}`,
      customer_name: fullName,
      customer_mobile: mobileDigits,
      pickup_at: pickupDate.toISOString(),
      return_at: returnDate.toISOString(),
      destination: destClean,
      estimated_total: quote.estimated_total
    });

    return jsonResponse(req, {
      reference_id: booking.reference_id,
      status: booking.status, // Always 'pending'
      message: 'Your booking request has been received and is PENDING manual approval.',
      expires_at: booking.expires_at,
      vehicle: { name: vehicle.name, variant: vehicle.variant },
      quote
    }, 201);
  } catch (err) {
    console.error('create-booking error:', err);
    return jsonResponse(req, { error: 'Unexpected error creating booking request.' }, 500);
  }
});
