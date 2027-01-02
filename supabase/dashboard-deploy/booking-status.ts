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

interface PaymentEntryRow {
  id: string;
  entry_type: 'payment' | 'refund';
  status: string;
  method: string | null;
  amount: number;
  paid_at: string | null;
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  try {
    const body = await req.json();
    const refId = String(body?.reference_id || '').trim().toUpperCase();
    const mobileLast4 = String(body?.mobile_last4 || '').replace(/\D/g, '');

    if (!refId || mobileLast4.length !== 4) {
      return jsonResponse(req, { error: 'Please provide your booking reference ID and the last 4 digits of your mobile number.' }, 400);
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const { data: booking, error } = await supabase
      .from('bookings')
      .select(`
        id,
        reference_id,
        status,
        pickup_at,
        return_at,
        destination,
        duration_hours,
        estimated_total,
        final_total,
        pricing_breakdown,
        expires_at,
        created_at,
        vehicles ( name, variant ),
        customers ( full_name, mobile ),
        payments ( id, entry_type, status, method, amount, paid_at )
      `)
      .eq('reference_id', refId)
      .single();

    if (error || !booking) {
      return jsonResponse(req, { error: 'Booking not found. Please check your reference ID.' }, 404);
    }

    const customerMobile = String((booking.customers as { mobile?: string } | null)?.mobile || '').replace(/\D/g, '');
    if (!customerMobile.endsWith(mobileLast4)) {
      return jsonResponse(req, { error: 'Mobile digits do not match this booking reference.' }, 403);
    }

    // Aggregate multiple Cash / UPI payment and refund entries safely.
    // Never expose internal booking UUID, full mobile, email, DL, or transaction refs.
    const rawEntries = (Array.isArray(booking.payments) ? booking.payments : (booking.payments ? [booking.payments] : [])) as PaymentEntryRow[];
    const entries = rawEntries
      .filter((e) => Number(e.amount || 0) > 0)
      .sort((a, b) => new Date(b.paid_at || 0).getTime() - new Date(a.paid_at || 0).getTime())
      .map((e) => ({
        entry_type: e.entry_type || 'payment',
        method: e.method,
        amount: Number(e.amount || 0),
        status: e.status,
        paid_at: e.paid_at
      }));

    let totalPaid = 0;
    let totalRefunded = 0;
    const methodSet = new Set<string>();
    for (const e of entries) {
      if (e.entry_type === 'refund') totalRefunded += e.amount;
      else {
        totalPaid += e.amount;
        if (e.method) methodSet.add(e.method.toUpperCase());
      }
    }

    const bookingTotal = Number(booking.final_total ?? booking.estimated_total ?? 0);
    const netPaid = Math.round((totalPaid - totalRefunded) * 100) / 100;
    const balanceDue = Math.round(Math.max(0, bookingTotal - netPaid) * 100) / 100;

    let overallStatus = 'unpaid';
    if (totalRefunded > 0 && netPaid <= 0) overallStatus = 'refunded';
    else if (bookingTotal > 0 && netPaid >= bookingTotal) overallStatus = 'paid';
    else if (netPaid > 0) overallStatus = 'partially_paid';

    const methodSummary = methodSet.size ? Array.from(methodSet).join(' + ') : null;
    const customerName = (booking.customers as { full_name?: string } | null)?.full_name || '';

    return jsonResponse(req, {
      reference_id: booking.reference_id,
      status: booking.status,
      customer_first_name: customerName.split(' ')[0] || 'Customer',
      vehicle: booking.vehicles,
      pickup_at: booking.pickup_at,
      return_at: booking.return_at,
      destination: booking.destination,
      duration_hours: booking.duration_hours,
      estimated_total: booking.estimated_total,
      final_total: booking.final_total,
      pricing_breakdown: booking.pricing_breakdown,
      payment: {
        status: overallStatus,
        method: methodSummary,
        amount: Math.max(0, netPaid),
        total_paid: Math.round(totalPaid * 100) / 100,
        total_refunded: Math.round(totalRefunded * 100) / 100,
        net_paid: netPaid,
        balance_due: balanceDue,
        entry_count: entries.length
      },
      payments: entries,
      expires_at: booking.expires_at,
      created_at: booking.created_at
    });
  } catch (err) {
    console.error('booking-status error:', err);
    return jsonResponse(req, { error: 'Unable to look up booking status.' }, 500);
  }
});

