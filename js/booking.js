/* ============================================================================
   CHAKRA CARS — Multi-Step Customer Booking Controller
   Final authoritative pricing, overlap checking, and PENDING submission
   ALWAYS execute on the Supabase Edge Functions (never frontend-only).
   ============================================================================ */

(function () {
  'use strict';

  const API = window.CHAKRA_API;
  if (!API) return;

  const state = {
    vehicles: [],
    connected: false,
    business: null,
    selectedVehicleId: null,
    step: 1,
    serverQuote: null,
    hasConflict: false
  };

  const els = {
    banner: document.getElementById('backend-banner'),
    error: document.getElementById('form-error'),
    vehicleOptions: document.getElementById('vehicle-options'),
    summary: document.getElementById('summary-box'),
    step4Breakdown: document.getElementById('step4-breakdown'),
    submitBtn: document.getElementById('submit-booking-btn'),
    form: document.getElementById('booking-form'),
    layout: document.getElementById('booking-layout'),
    result: document.getElementById('booking-result'),
    pickupDate: document.getElementById('pickup-date'),
    pickupTime: document.getElementById('pickup-time'),
    returnDate: document.getElementById('return-date'),
    returnTime: document.getElementById('return-time'),
    destination: document.getElementById('destination'),
    purpose: document.getElementById('travel-purpose'),
    info: document.getElementById('additional-info'),
    custName: document.getElementById('cust-name'),
    custMobile: document.getElementById('cust-mobile'),
    custEmail: document.getElementById('cust-email'),
    custDl: document.getElementById('cust-dl'),
    custReq: document.getElementById('cust-req'),
    agree: document.getElementById('agree-terms'),
    pickupAddr: document.getElementById('pickup-address-display')
  };

  function showError(msg) {
    if (!msg) {
      els.error.classList.add('hidden');
      els.error.textContent = '';
      return;
    }
    els.error.textContent = msg;
    els.error.classList.remove('hidden');
    els.error.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function getSelectedVehicle() {
    return state.vehicles.find((v) => v.id === state.selectedVehicleId) || null;
  }

  function getDatesIso() {
    if (!els.pickupDate.value || !els.pickupTime.value || !els.returnDate.value || !els.returnTime.value) {
      return null;
    }
    const pickup = new Date(`${els.pickupDate.value}T${els.pickupTime.value}:00`);
    const ret = new Date(`${els.returnDate.value}T${els.returnTime.value}:00`);
    if (Number.isNaN(pickup.getTime()) || Number.isNaN(ret.getTime())) return null;
    return { pickupAt: pickup.toISOString(), returnAt: ret.toISOString(), pickup, ret };
  }

  function setStep(num) {
    state.step = num;
    document.querySelectorAll('[data-step-panel]').forEach((p) => {
      p.classList.toggle('hidden', Number(p.dataset.stepPanel) !== num);
    });
    document.querySelectorAll('[data-step-ind]').forEach((ind) => {
      const n = Number(ind.dataset.stepInd);
      ind.classList.toggle('is-active', n === num);
      ind.classList.toggle('is-done', n < num);
    });
    showError('');
    if (num === 4) refreshQuote(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderVehicleOptions() {
    els.vehicleOptions.innerHTML = state.vehicles.map((v) => {
      const selected = v.id === state.selectedVehicleId;
      const disabled = !v.is_available;
      return `
        <button type="button" class="vehicle-select-card ${selected ? 'is-selected' : ''}" data-select-vehicle="${API.escapeHtml(v.id)}" ${disabled ? 'disabled style="opacity:0.45;"' : ''}>
          <div>
            <div style="font-family:var(--font-display); font-stretch:125%; font-size:19px; text-transform:uppercase; color:var(--bone);">${API.escapeHtml(v.name)}</div>
            <div class="hud-text" style="color:var(--gold); margin-top:4px;">${API.escapeHtml(v.variant)}</div>
            <div class="hud-text" style="margin-top:6px; font-size:10px;">
              ${API.escapeHtml(API.specText(v.fuel_type))} · ${API.escapeHtml(API.specText(v.transmission))} · ${disabled ? 'Unavailable' : 'Available'}
            </div>
          </div>
          <div style="text-align:right;">
            <div style="font-family:var(--font-display); font-stretch:125%; font-size:22px; color:var(--bone);">${API.formatINR(v.daily_price)}</div>
            <div class="hud-text" style="font-size:10px;">/ DAY</div>
          </div>
        </button>
      `;
    }).join('');

    els.vehicleOptions.querySelectorAll('[data-select-vehicle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedVehicleId = btn.dataset.selectVehicle;
        renderVehicleOptions();
        refreshQuote(false);
      });
    });
  }

  function renderBreakdownHtml(q, vehicle, conflict) {
    const modeLabel = q.mode === 'hourly'
      ? `Hourly (${q.extra_hours} hr × ${API.formatINR(q.hourly_rate)})`
      : q.mode === 'daily_plus_extra'
        ? `${q.full_days} day${q.full_days === 1 ? '' : 's'} + ${q.extra_hours} extra hr${q.extra_hours === 1 ? '' : 's'}`
        : `${q.full_days} day${q.full_days === 1 ? '' : 's'} × ${API.formatINR(q.daily_rate)}`;

    return `
      ${conflict ? `<div class="notice-box notice-box--error" style="margin-bottom:14px;">This vehicle has a confirmed booking during the selected dates. Please pick different dates.</div>` : ''}
      <div class="summary-row"><span class="hud-text">VEHICLE</span><span>${API.escapeHtml(vehicle.name)} (${API.escapeHtml(vehicle.variant)})</span></div>
      <div class="summary-row"><span class="hud-text">DURATION</span><span>${q.duration_hours} hrs (${modeLabel})</span></div>
      <div class="summary-row"><span class="hud-text">BASE RENTAL</span><span>${API.formatINR(q.base_amount)}</span></div>
      ${q.additional_charges > 0 ? `<div class="summary-row"><span class="hud-text">EXTRA HOURS</span><span>${API.formatINR(q.additional_charges)}</span></div>` : ''}
      ${q.total_discount > 0 ? `<div class="summary-row" style="color:var(--gold);"><span class="hud-text" style="color:var(--gold);">DISCOUNT</span><span>− ${API.formatINR(q.total_discount)}</span></div>` : ''}
      <div class="summary-row summary-row--total"><span class="hud-text" style="color:var(--gold);">ESTIMATED TOTAL</span><strong>${API.formatINR(q.estimated_total)}</strong></div>
      <p class="hud-text" style="font-size:10px; margin-top:10px;">
        ${state.connected ? 'AUTHORITATIVE QUOTE CALCULATED SERVER-SIDE' : 'INDICATIVE PREVIEW ONLY — CONNECT SUPABASE FOR SERVER-VERIFIED QUOTE'}
      </p>
    `;
  }

  async function refreshQuote(isStep4) {
    const vehicle = getSelectedVehicle();
    if (!vehicle) return;
    const dates = getDatesIso();

    if (!dates) {
      els.summary.innerHTML = `
        <div class="summary-row"><span class="hud-text">VEHICLE</span><span>${API.escapeHtml(vehicle.name)}</span></div>
        <div class="summary-row"><span class="hud-text">DAILY RATE</span><span>${API.formatINR(vehicle.daily_price)}</span></div>
        <p class="hud-text" style="margin-top:14px; font-size:10px;">Choose pickup and return date/time to calculate estimate.</p>
      `;
      return;
    }

    if (dates.ret <= dates.pickup) {
      els.summary.innerHTML = `<div class="notice-box notice-box--error">Return date/time must be after pickup date/time.</div>`;
      if (isStep4) els.step4Breakdown.innerHTML = els.summary.innerHTML;
      return;
    }

    if (!state.connected) {
      // Pure UI preview when backend keys are not configured yet (submission remains blocked)
      const hrs = Math.round(((dates.ret - dates.pickup) / 3600000) * 100) / 100;
      const days = Math.max(1, Math.ceil(hrs / 24));
      const preview = {
        duration_hours: hrs,
        full_days: days,
        extra_hours: 0,
        mode: 'daily',
        daily_rate: Number(vehicle.daily_price),
        hourly_rate: null,
        base_amount: days * Number(vehicle.daily_price),
        additional_charges: 0,
        total_discount: 0,
        estimated_total: days * Number(vehicle.daily_price)
      };
      const html = renderBreakdownHtml(preview, vehicle, false);
      els.summary.innerHTML = html;
      if (isStep4) els.step4Breakdown.innerHTML = html;
      return;
    }

    const loadingHtml = `<div class="hud-text" style="display:flex;align-items:center;gap:10px;"><span class="spinner"></span> Calculating server quote...</div>`;
    els.summary.innerHTML = loadingHtml;
    if (isStep4) els.step4Breakdown.innerHTML = loadingHtml;

    try {
      const res = await API.invokeFunction('calculate-quote', {
        vehicle_id: vehicle.id,
        pickup_at: dates.pickupAt,
        return_at: dates.returnAt
      });
      state.serverQuote = res.quote;
      state.hasConflict = Boolean(res.has_confirmed_conflict);
      const html = renderBreakdownHtml(res.quote, vehicle, state.hasConflict);
      els.summary.innerHTML = html;
      if (isStep4) els.step4Breakdown.innerHTML = html;
    } catch (err) {
      const errHtml = `<div class="notice-box notice-box--error">${API.escapeHtml(err.message)}</div>`;
      els.summary.innerHTML = errHtml;
      if (isStep4) els.step4Breakdown.innerHTML = errHtml;
      state.serverQuote = null;
    }
  }

  function validateStep(current) {
    if (current === 1) {
      if (!getSelectedVehicle()) {
        showError('Please select a vehicle.');
        return false;
      }
      return true;
    }
    if (current === 2) {
      const dates = getDatesIso();
      if (!dates) {
        showError('Please choose both pickup and return dates and times.');
        return false;
      }
      if (dates.ret <= dates.pickup) {
        showError('Return date and time must be after pickup date and time.');
        return false;
      }
      if (dates.pickup.getTime() < Date.now() - 15 * 60000) {
        showError('Pickup date and time cannot be in the past.');
        return false;
      }
      if (els.destination.value.trim().length < 2) {
        showError('Please enter your destination.');
        return false;
      }
      return true;
    }
    if (current === 3) {
      if (els.custName.value.trim().length < 2) {
        showError('Please enter your full name.');
        return false;
      }
      const digits = els.custMobile.value.replace(/\D/g, '');
      if (digits.length < 10) {
        showError('Please enter a valid 10-digit mobile number.');
        return false;
      }
      const email = els.custEmail.value.trim();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        showError('Please enter a valid email address.');
        return false;
      }
      return true;
    }
    return true;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    showError('');

    if (!state.connected) {
      showError('Live booking backend is not connected yet. Add your Supabase URL and Anon Key in config.js (see SETUP.md).');
      return;
    }
    if (!validateStep(1) || !validateStep(2) || !validateStep(3)) return;
    if (state.hasConflict) {
      showError('The selected dates conflict with an already confirmed booking. Please choose different dates.');
      return;
    }
    if (!els.agree.checked) {
      showError('Please confirm that you understand bookings start as PENDING and payment is offline only.');
      return;
    }

    const dates = getDatesIso();
    els.submitBtn.disabled = true;
    els.submitBtn.innerHTML = '<span class="spinner"></span> Submitting Request...';

    try {
      const res = await API.invokeFunction('create-booking', {
        vehicle_id: state.selectedVehicleId,
        pickup_at: dates.pickupAt,
        return_at: dates.returnAt,
        destination: els.destination.value.trim(),
        travel_purpose: els.purpose.value.trim() || null,
        additional_info: els.info.value.trim() || null,
        customer: {
          full_name: els.custName.value.trim(),
          mobile: els.custMobile.value.trim(),
          email: els.custEmail.value.trim() || null,
          dl_number: els.custDl.value.trim() || null,
          additional_requirements: els.custReq.value.trim() || null
        }
      });

      const biz = state.business || window.CHAKRA_CONFIG.business;
      const waMsg = `Hello ${biz.name}, I submitted a booking request.\nRef ID: ${res.reference_id}\nVehicle: ${res.vehicle.name} ${res.vehicle.variant}\nPickup: ${API.formatDateTime(dates.pickupAt)}\nReturn: ${API.formatDateTime(dates.returnAt)}\nStatus: PENDING approval`;
      const waUrl = API.buildWhatsAppUrl(waMsg, biz.whatsappNumber);

      els.layout.classList.add('hidden');
      els.result.classList.remove('hidden');
      els.result.innerHTML = `
        <div class="panel" style="max-width:720px; border-color:var(--gold-dim); display:flex; flex-direction:column; gap:20px;">
          <span class="status-badge status-badge--pending" style="align-self:flex-start;">STATUS: PENDING APPROVAL</span>
          <h2 class="display-heading">Request Received.</h2>
          <p class="body-copy" style="color:var(--bone);">
            Your booking request has been saved and is <strong>PENDING manual approval</strong> by our team. This is not yet a confirmed booking.
          </p>
          <div style="border:1px solid var(--hairline); background-color:var(--asphalt); padding:20px;">
            <span class="hud-text" style="color:var(--gold);">BOOKING REFERENCE ID</span>
            <div class="display-heading" style="margin-top:6px; letter-spacing:0.06em;">${API.escapeHtml(res.reference_id)}</div>
            <p class="hud-text" style="margin-top:8px; font-size:10px;">SAVE THIS ID TO TRACK YOUR APPROVAL STATUS</p>
          </div>
          <div>
            <div class="summary-row"><span class="hud-text">VEHICLE</span><span>${API.escapeHtml(res.vehicle.name)} (${API.escapeHtml(res.vehicle.variant)})</span></div>
            <div class="summary-row"><span class="hud-text">ESTIMATED TOTAL</span><strong style="color:var(--gold);">${API.formatINR(res.quote.estimated_total)}</strong></div>
            <div class="summary-row"><span class="hud-text">PAYMENT</span><span>Offline Only (Cash / UPI after approval)</span></div>
            <div class="summary-row"><span class="hud-text">PICKUP</span><span>${API.escapeHtml(biz.pickupAddress)}</span></div>
          </div>
          <div style="display:flex; gap:12px; flex-wrap:wrap;">
            <a href="${waUrl}" target="_blank" rel="noopener" class="btn-gold">Send Ref on WhatsApp →</a>
            <a href="status.html?ref=${encodeURIComponent(res.reference_id)}" class="btn-outline">Check Status Page</a>
            <a href="index.html" class="btn-outline">Back to Home</a>
          </div>
        </div>
      `;
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      showError(err.message || 'Could not submit booking request.');
    } finally {
      els.submitBtn.disabled = false;
      els.submitBtn.textContent = 'Submit Booking Request';
    }
  }

  async function init() {
    // Pre-fill sensible default pickup = tomorrow, return = day after tomorrow
    const tomorrow = new Date(Date.now() + 86400000);
    const dayAfter = new Date(Date.now() + 2 * 86400000);
    const toDateStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    els.pickupDate.value = toDateStr(tomorrow);
    els.pickupDate.min = toDateStr(new Date());
    els.returnDate.value = toDateStr(dayAfter);
    els.returnDate.min = toDateStr(new Date());

    state.business = await API.loadBusinessSettings();
    els.pickupAddr.textContent = state.business.pickupAddress;

    const { vehicles, connected } = await API.loadVehicles();
    state.vehicles = vehicles;
    state.connected = connected;

    if (!connected) {
      els.banner.classList.remove('hidden');
      els.banner.innerHTML = `<strong style="color:var(--gold);">SETUP REQUIRED:</strong> Supabase backend is not connected yet. You can preview the booking flow and indicative rates, but live submission is disabled until you configure your Supabase URL &amp; Anon Key in <code>config.js</code>.`;
      els.submitBtn.disabled = true;
    }

    const params = new URLSearchParams(window.location.search);
    const wantedSlug = params.get('vehicle');
    const matched = vehicles.find((v) => v.slug === wantedSlug || v.id === wantedSlug) || vehicles.find((v) => v.is_available) || vehicles[0];
    state.selectedVehicleId = matched ? matched.id : null;

    renderVehicleOptions();
    refreshQuote(false);

    // Step navigation
    document.querySelectorAll('[data-next]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (validateStep(state.step)) setStep(Number(btn.dataset.next));
      });
    });
    document.querySelectorAll('[data-prev]').forEach((btn) => {
      btn.addEventListener('click', () => setStep(Number(btn.dataset.prev)));
    });

    [els.pickupDate, els.pickupTime, els.returnDate, els.returnTime].forEach((input) => {
      input.addEventListener('change', () => refreshQuote(state.step === 4));
    });

    els.form.addEventListener('submit', handleSubmit);
  }

  init();
})();
