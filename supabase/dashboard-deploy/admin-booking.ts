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

async function sendStatusWebhook(payload: Record<string, unknown>) {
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
    console.error('Status webhook failed:', err);
  }
}

function derivePaymentStatus(totalDue: number, netPaid: number, totalRefunded: number): string {
  if (totalRefunded > 0 && netPaid <= 0) return 'refunded';
  if (totalDue > 0 && netPaid >= totalDue) return 'paid';
  if (netPaid > 0) return 'partially_paid';
  return 'unpaid';
}

async function getPaymentSummary(
  adminDb: ReturnType<typeof createClient>,
  bookingId: string
) {
  const { data, error } = await adminDb
    .from('booking_payment_totals')
    .select('booking_id, total_paid, total_refunded, net_paid, balance_due, entry_count')
    .eq('booking_id', bookingId)
    .maybeSingle();

  if (error) {
    console.error('payment summary query error:', error);
    return null;
  }
  return data;
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse(req, { error: 'Missing authorization token.' }, 401);
    }

    const anonClient = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: userErr } = await anonClient.auth.getUser();
    if (userErr || !user) {
      return jsonResponse(req, { error: 'Invalid or expired session.' }, 401);
    }

    const adminDb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const { data: adminRecord } = await adminDb
      .from('admin_users')
      .select('user_id, display_name, role, is_active')
      .eq('user_id', user.id)
      .single();

    if (!adminRecord || !adminRecord.is_active) {
      return jsonResponse(req, { error: 'Administrator access required.' }, 403);
    }

    const body = await req.json();
    const { action, booking_id, note, final_total, payment, payment_id } = body ?? {};

    if (!booking_id || !action) {
      return jsonResponse(req, { error: 'booking_id and action are required.' }, 400);
    }

    const { data: booking, error: bErr } = await adminDb
      .from('bookings')
      .select('id, reference_id, vehicle_id, pickup_at, return_at, status, estimated_total, final_total, vehicles(name, variant), customers(full_name, mobile)')
      .eq('id', booking_id)
      .single();

    if (bErr || !booking) {
      return jsonResponse(req, { error: 'Booking not found.' }, 404);
    }

    const bookingTotal = Number(booking.final_total ?? booking.estimated_total ?? 0);

    // ------------------------------------------------------------------------
    // Action: add_payment (or update_payment without payment.id)
    // Inserts a new Cash/UPI payment or refund entry — supports split payments.
    // ------------------------------------------------------------------------
    if (action === 'add_payment' || (action === 'update_payment' && !payment?.id)) {
      const allowedEntryTypes = ['payment', 'refund'];
      const allowedMethods = ['cash', 'upi'];
      const allowedStatuses = ['unpaid', 'partially_paid', 'paid', 'refunded'];

      const entryType = payment?.entry_type || (payment?.status === 'refunded' ? 'refund' : 'payment');
      const method = payment?.method ? String(payment.method).toLowerCase() : '';
      const amount = Number(payment?.amount ?? NaN);

      if (!allowedEntryTypes.includes(entryType)) {
        return jsonResponse(req, { error: 'Entry type must be payment or refund.' }, 400);
      }
      if (!allowedMethods.includes(method)) {
        return jsonResponse(req, { error: 'Offline payment method must be cash or upi.' }, 400);
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return jsonResponse(req, { error: 'Amount must be greater than zero.' }, 400);
      }

      // Compute projected status from existing entries + this new entry
      const currentSummary = await getPaymentSummary(adminDb, booking.id);
      const prevPaid = Number(currentSummary?.total_paid ?? 0);
      const prevRefunded = Number(currentSummary?.total_refunded ?? 0);
      const nextPaid = prevPaid + (entryType === 'payment' ? amount : 0);
      const nextRefunded = prevRefunded + (entryType === 'refund' ? amount : 0);
      const nextNet = nextPaid - nextRefunded;

      const requestedStatus = payment?.status;
      const computedStatus = (requestedStatus && allowedStatuses.includes(requestedStatus))
        ? requestedStatus
        : derivePaymentStatus(bookingTotal, nextNet, nextRefunded);

      // Remove empty default placeholder row (`amount = 0 AND status = 'unpaid'`)
      // once the first real payment/refund entry is recorded.
      await adminDb
        .from('payments')
        .delete()
        .eq('booking_id', booking.id)
        .eq('amount', 0)
        .eq('status', 'unpaid');

      const paidAt = payment?.paid_at ? new Date(payment.paid_at) : new Date();
      if (Number.isNaN(paidAt.getTime())) {
        return jsonResponse(req, { error: 'Invalid payment date.' }, 400);
      }

      const { data: saved, error: pErr } = await adminDb
        .from('payments')
        .insert({
          booking_id: booking.id,
          entry_type: entryType,
          status: entryType === 'refund' ? 'refunded' : computedStatus,
          method,
          amount,
          paid_at: paidAt.toISOString(),
          transaction_ref: payment?.transaction_ref ? String(payment.transaction_ref).trim() : null,
          notes: payment?.notes ? String(payment.notes).trim() : null,
          updated_by: user.id
        })
        .select('*')
        .single();

      if (pErr) {
        console.error('payment insert error:', pErr);
        return jsonResponse(req, { error: 'Failed to record payment entry.' }, 500);
      }

      const summary = await getPaymentSummary(adminDb, booking.id);
      return jsonResponse(req, { payment: saved, summary }, 201);
    }

    // ------------------------------------------------------------------------
    // Action: update_payment (with explicit payment.id — edits a specific entry)
    // ------------------------------------------------------------------------
    if (action === 'update_payment' && payment?.id) {
      const allowedEntryTypes = ['payment', 'refund'];
      const allowedMethods = ['cash', 'upi', null];
      const allowedStatuses = ['unpaid', 'partially_paid', 'paid', 'refunded'];

      const patch: Record<string, unknown> = { updated_by: user.id };
      if (payment.entry_type !== undefined) {
        if (!allowedEntryTypes.includes(payment.entry_type)) {
          return jsonResponse(req, { error: 'Entry type must be payment or refund.' }, 400);
        }
        patch.entry_type = payment.entry_type;
      }
      if (payment.method !== undefined) {
        const m = payment.method ? String(payment.method).toLowerCase() : null;
        if (!allowedMethods.includes(m)) {
          return jsonResponse(req, { error: 'Payment method must be cash or upi.' }, 400);
        }
        patch.method = m;
      }
      if (payment.status !== undefined) {
        if (!allowedStatuses.includes(payment.status)) {
          return jsonResponse(req, { error: 'Invalid payment status.' }, 400);
        }
        patch.status = payment.status;
      }
      if (payment.amount !== undefined) {
        const amt = Number(payment.amount);
        if (!Number.isFinite(amt) || amt < 0) {
          return jsonResponse(req, { error: 'Payment amount must be zero or positive.' }, 400);
        }
        patch.amount = amt;
      }
      if (payment.paid_at !== undefined) {
        if (payment.paid_at) {
          const dt = new Date(payment.paid_at);
          if (Number.isNaN(dt.getTime())) {
            return jsonResponse(req, { error: 'Invalid payment date.' }, 400);
          }
          patch.paid_at = dt.toISOString();
        } else {
          patch.paid_at = null;
        }
      }
      if (payment.transaction_ref !== undefined) {
        patch.transaction_ref = payment.transaction_ref ? String(payment.transaction_ref).trim() : null;
      }
      if (payment.notes !== undefined) {
        patch.notes = payment.notes ? String(payment.notes).trim() : null;
      }

      const { data: saved, error: pErr } = await adminDb
        .from('payments')
        .update(patch)
        .eq('id', payment.id)
        .eq('booking_id', booking.id)
        .select('*')
        .single();

      if (pErr || !saved) {
        console.error('payment update error:', pErr);
        return jsonResponse(req, { error: 'Payment entry not found or failed to update.' }, pErr ? 500 : 404);
      }

      const summary = await getPaymentSummary(adminDb, booking.id);
      return jsonResponse(req, { payment: saved, summary });
    }

    // ------------------------------------------------------------------------
    // Action: delete_payment (removes a single payment entry for this booking)
    // ------------------------------------------------------------------------
    if (action === 'delete_payment') {
      const targetId = payment_id || payment?.id;
      if (!targetId) {
        return jsonResponse(req, { error: 'payment_id is required.' }, 400);
      }

      const { data: deleted, error: dErr } = await adminDb
        .from('payments')
        .delete()
        .eq('id', targetId)
        .eq('booking_id', booking.id)
        .select('id')
        .maybeSingle();

      if (dErr) {
        console.error('payment delete error:', dErr);
        return jsonResponse(req, { error: 'Failed to delete payment entry.' }, 500);
      }
      if (!deleted) {
        return jsonResponse(req, { error: 'Payment entry not found for this booking.' }, 404);
      }

      const summary = await getPaymentSummary(adminDb, booking.id);
      return jsonResponse(req, { deleted_id: deleted.id, summary });
    }

    // ------------------------------------------------------------------------
    // Actions: booking status transitions
    // ------------------------------------------------------------------------
    const actionToStatus: Record<string, string> = {
      confirm: 'confirmed',
      reject: 'rejected',
      cancel: 'cancelled',
      complete: 'completed'
    };

    const nextStatus = actionToStatus[action];
    if (!nextStatus) {
      return jsonResponse(req, { error: 'Unsupported action.' }, 400);
    }

    // Recheck availability explicitly before confirming
    if (nextStatus === 'confirmed') {
      const { data: overlaps } = await adminDb
        .from('bookings')
        .select('id, reference_id, pickup_at, return_at')
        .eq('vehicle_id', booking.vehicle_id)
        .eq('status', 'confirmed')
        .neq('id', booking.id)
        .lt('pickup_at', booking.return_at)
        .gt('return_at', booking.pickup_at);

      if (overlaps && overlaps.length > 0) {
        return jsonResponse(req, {
          error: `Cannot confirm: overlaps with confirmed booking ${overlaps[0].reference_id}.`
        }, 409);
      }
    }

    const updatePayload: Record<string, unknown> = {
      status: nextStatus,
      admin_note: note ? String(note).trim() : null,
      decided_by: user.id,
      decided_at: new Date().toISOString()
    };

    if (final_total !== undefined && final_total !== null && final_total !== '') {
      const ft = Number(final_total);
      if (!Number.isFinite(ft) || ft < 0) {
        return jsonResponse(req, { error: 'Invalid final total amount.' }, 400);
      }
      updatePayload.final_total = ft;
    }

    const { data: updated, error: uErr } = await adminDb
      .from('bookings')
      .update(updatePayload)
      .eq('id', booking.id)
      .select('*')
      .single();

    if (uErr) {
      // PostgreSQL exclusion constraint violation (concurrent approval race)
      if (uErr.code === '23P01') {
        return jsonResponse(req, {
          error: 'Another booking was just confirmed for overlapping dates on this vehicle.'
        }, 409);
      }
      console.error('booking update error:', uErr);
      return jsonResponse(req, { error: 'Unable to update booking status.' }, 500);
    }

    const cust = booking.customers as { full_name?: string; mobile?: string } | null;
    const veh = booking.vehicles as { name?: string; variant?: string } | null;
    await sendStatusWebhook({
      event: `booking.${nextStatus}`,
      reference_id: booking.reference_id,
      status: nextStatus,
      customer_name: cust?.full_name || '',
      customer_mobile: cust?.mobile || '',
      vehicle: veh ? `${veh.name} ${veh.variant}` : '',
      decided_by: adminRecord.display_name,
      note: updatePayload.admin_note
    });

    return jsonResponse(req, { booking: updated });
  } catch (err) {
    console.error('admin-booking error:', err);
    return jsonResponse(req, { error: 'Unexpected error processing admin request.' }, 500);
  }
});

