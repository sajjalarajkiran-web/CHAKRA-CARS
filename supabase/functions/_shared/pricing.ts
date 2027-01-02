// Authoritative server-side rental pricing engine.
// Used identically by `calculate-quote` and `create-booking`.

export interface VehiclePricingInput {
  id: string;
  name: string;
  variant: string;
  daily_price: number;
  hourly_price: number | null;
  hourly_enabled: boolean;
}

export interface PricingSettingsRow {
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

export interface QuoteBreakdown {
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

export function computeQuote(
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
