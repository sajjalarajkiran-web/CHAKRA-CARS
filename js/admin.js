/* ============================================================================
   CHAKRA CARS — Admin Dashboard Controller
   Secured by Supabase Auth + public.admin_users check + RLS + Edge Functions.
   Supports individual admin accounts (Owner / Mama & Admin), bookings approval
   with atomic overlap check, MULTIPLE offline Cash/UPI split payment entries,
   private admin profile photo management (admin-avatars Storage bucket),
   2-photo vehicle Storage manager (vehicle-photos), pricing rules & settings.
   ============================================================================ */

(function () {
  'use strict';

  const API = window.CHAKRA_API;
  if (!API) return;

  const state = {
    client: null,
    session: null,
    adminProfile: null,
    adminAvatarSignedUrl: null,
    bookings: [],
    vehicles: [],
    pricing: null,
    settings: null,
    filterSearch: '',
    filterVehicle: '',
    filterStatus: ''
  };

  const els = {
    loginView: document.getElementById('admin-login-view'),
    loginForm: document.getElementById('admin-login-form'),
    loginEmail: document.getElementById('login-email'),
    loginPass: document.getElementById('login-password'),
    loginErr: document.getElementById('login-error'),
    loginNotice: document.getElementById('login-notice'),
    loginBtn: document.getElementById('login-submit'),
    app: document.getElementById('admin-app'),
    identity: document.getElementById('admin-identity'),
    toast: document.getElementById('admin-toast'),
    modal: document.getElementById('booking-modal'),
    modalPanel: document.getElementById('booking-modal-panel')
  };

  function showToast(msg, isError) {
    if (!msg) {
      els.toast.classList.add('hidden');
      return;
    }
    els.toast.className = 'notice-box' + (isError ? ' notice-box--error' : ' notice-box--success');
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function switchTab(tabName) {
    document.querySelectorAll('.admin-tab').forEach((t) => {
      t.classList.toggle('is-active', t.dataset.tab === tabName);
    });
    document.querySelectorAll('[data-panel]').forEach((p) => {
      p.classList.toggle('hidden', p.dataset.panel !== tabName);
    });
  }

  /* ==========================================================================
     SHARED HELPERS: Multi-entry Payment Rollup & WebP Compression
     ========================================================================== */
  function getPaymentEntries(booking) {
    const raw = Array.isArray(booking.payments)
      ? booking.payments
      : (booking.payments ? [booking.payments] : []);
    return raw.slice().sort((a, b) => new Date(b.paid_at || b.created_at || 0) - new Date(a.paid_at || a.created_at || 0));
  }

  function computePaymentSummary(booking) {
    const entries = getPaymentEntries(booking);
    let totalPaid = 0;
    let totalRefunded = 0;
    const methodSet = new Set();

    entries.forEach((p) => {
      const amt = Number(p.amount || 0);
      if (amt <= 0) return;
      if (p.entry_type === 'refund') {
        totalRefunded += amt;
      } else {
        totalPaid += amt;
        if (p.method) methodSet.add(String(p.method).toUpperCase());
      }
    });

    const totalDue = Number(booking.final_total ?? booking.estimated_total ?? 0);
    const netPaid = Math.round((totalPaid - totalRefunded) * 100) / 100;
    const balanceDue = Math.round(Math.max(0, totalDue - netPaid) * 100) / 100;

    let status = 'unpaid';
    if (totalRefunded > 0 && netPaid <= 0) status = 'refunded';
    else if (totalDue > 0 && netPaid >= totalDue) status = 'paid';
    else if (netPaid > 0) status = 'partially_paid';

    return {
      entries,
      realEntries: entries.filter((p) => Number(p.amount || 0) > 0),
      totalDue,
      totalPaid: Math.round(totalPaid * 100) / 100,
      totalRefunded: Math.round(totalRefunded * 100) / 100,
      netPaid,
      balanceDue,
      methodsLabel: methodSet.size ? Array.from(methodSet).join(' + ') : null,
      status
    };
  }

  async function compressToWebP(file, maxWidth = 1400, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          if (!blob) reject(new Error('Image optimization failed.'));
          else resolve(blob);
        }, 'image/webp', quality);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Could not read selected image file.'));
      };
      img.src = url;
    });
  }

  /* ==========================================================================
     ADMIN AUTH & PRIVATE PROFILE PHOTO (admin-avatars bucket)
     ========================================================================== */
  function getInitials(name) {
    return String(name || 'A')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('') || 'A';
  }

  async function refreshAvatarSignedUrl() {
    state.adminAvatarSignedUrl = null;
    const rawPath = state.adminProfile?.avatar_url;
    if (!rawPath || !state.client) return;

    // Support either raw storage path (`<uid>/avatar.webp`) or legacy http URL
    if (/^https?:\/\//i.test(rawPath)) {
      state.adminAvatarSignedUrl = rawPath;
      return;
    }

    try {
      const { data, error } = await state.client.storage
        .from('admin-avatars')
        .createSignedUrl(rawPath, 3600);
      if (!error && data?.signedUrl) {
        state.adminAvatarSignedUrl = data.signedUrl;
      } else if (error) {
        console.warn('Could not load signed admin avatar URL:', error.message);
      }
    } catch (err) {
      console.warn('Signed avatar error:', err);
    }
  }

  function renderTopbarIdentity() {
    const profile = state.adminProfile;
    if (!profile) return;
    const label = `${API.escapeHtml(profile.display_name)} (${API.escapeHtml(profile.role.toUpperCase())})`;
    const avatarHtml = state.adminAvatarSignedUrl
      ? `<img src="${API.escapeHtml(state.adminAvatarSignedUrl)}" alt="${API.escapeHtml(profile.display_name)}" style="width:28px;height:28px;object-fit:cover;border:1px solid var(--gold-dim);display:block;" />`
      : `<span style="width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--gold-dim);background:var(--asphalt);color:var(--gold);font-size:10px;font-family:var(--font-mono);">${API.escapeHtml(getInitials(profile.display_name))}</span>`;

    els.identity.innerHTML = `
      <button type="button" id="topbar-profile-btn" style="display:inline-flex;align-items:center;gap:10px;background:none;border:none;color:var(--bone);font:inherit;letter-spacing:inherit;text-transform:inherit;" title="Manage my profile photo">
        ${avatarHtml}
        <span>${label}</span>
      </button>
    `;
    const profBtn = document.getElementById('topbar-profile-btn');
    if (profBtn) profBtn.addEventListener('click', () => switchTab('settings'));
  }

  async function verifyAdminSession() {
    const { data: { session } } = await state.client.auth.getSession();
    if (!session) return false;

    const { data: profile, error } = await state.client
      .from('admin_users')
      .select('user_id, email, display_name, avatar_url, role, is_active')
      .eq('user_id', session.user.id)
      .maybeSingle();

    if (error || !profile || !profile.is_active) {
      await state.client.auth.signOut();
      els.loginErr.textContent = 'Access denied: this login is not registered as an active CHAKRA CARS administrator.';
      els.loginErr.classList.remove('hidden');
      return false;
    }

    state.session = session;
    state.adminProfile = profile;
    await refreshAvatarSignedUrl();
    renderTopbarIdentity();
    return true;
  }

  async function loadAllData() {
    try {
      const [vRes, bRes, pRes, sRes] = await Promise.all([
        state.client.from('vehicles').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
        state.client.from('bookings').select('*, vehicles(name, variant), customers(full_name, mobile, email, dl_number, notes), payments(*), booking_status_history(*)').order('created_at', { ascending: false }),
        state.client.from('pricing_settings').select('*').is('vehicle_id', null).maybeSingle(),
        state.client.from('business_settings').select('*').eq('id', 1).maybeSingle()
      ]);

      if (vRes.error) throw vRes.error;
      if (bRes.error) throw bRes.error;
      if (pRes.error) throw pRes.error;
      if (sRes.error) throw sRes.error;

      state.vehicles = vRes.data || [];
      state.bookings = bRes.data || [];
      state.pricing = pRes.data || null;
      state.settings = sRes.data || null;

      renderOverview();
      renderBookings();
      renderVehicles();
      renderPricing();
      renderSettings();
    } catch (err) {
      showToast(`Could not load dashboard data: ${err.message}`, true);
    }
  }

  /* ==========================================================================
     TAB 1: OVERVIEW KPIs
     ========================================================================== */
  function renderOverview() {
    const host = document.getElementById('tab-overview');
    const counts = { total: state.bookings.length, pending: 0, confirmed: 0, completed: 0, cancelled: 0, unpaid: 0 };
    let revenue = 0;

    state.bookings.forEach((b) => {
      if (counts[b.status] !== undefined) counts[b.status]++;
      const paySum = computePaymentSummary(b);
      revenue += Math.max(0, paySum.netPaid);
      if (paySum.status === 'unpaid' && (b.status === 'confirmed' || b.status === 'completed' || b.status === 'pending')) {
        counts.unpaid++;
      }
    });

    const availCars = state.vehicles.filter((v) => v.is_active && v.is_available).length;

    host.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card"><span class="hud-text">TOTAL BOOKINGS</span><div class="kpi-card__value">${counts.total}</div></div>
        <div class="kpi-card"><span class="hud-text" style="color:var(--gold);">PENDING APPROVAL</span><div class="kpi-card__value kpi-card__value--gold">${counts.pending}</div></div>
        <div class="kpi-card"><span class="hud-text">CONFIRMED</span><div class="kpi-card__value">${counts.confirmed}</div></div>
        <div class="kpi-card"><span class="hud-text">COMPLETED</span><div class="kpi-card__value">${counts.completed}</div></div>
        <div class="kpi-card"><span class="hud-text">CANCELLED</span><div class="kpi-card__value">${counts.cancelled}</div></div>
        <div class="kpi-card"><span class="hud-text" style="color:var(--gold);">TOTAL NET REVENUE</span><div class="kpi-card__value kpi-card__value--gold">${API.formatINR(revenue)}</div></div>
        <div class="kpi-card"><span class="hud-text">UNPAID BOOKINGS</span><div class="kpi-card__value">${counts.unpaid}</div></div>
        <div class="kpi-card"><span class="hud-text">AVAILABLE VEHICLES</span><div class="kpi-card__value">${availCars} / ${state.vehicles.length}</div></div>
      </div>

      <div class="panel">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:16px;">
          <span class="hud-text" style="color:var(--gold);">RECENT PENDING REQUESTS</span>
          <button type="button" class="btn-outline btn-sm" id="ov-go-bookings">Manage All Bookings →</button>
        </div>
        ${renderBookingsMiniTable(state.bookings.filter((b) => b.status === 'pending').slice(0, 5))}
      </div>
    `;

    const goBtn = document.getElementById('ov-go-bookings');
    if (goBtn) goBtn.addEventListener('click', () => switchTab('bookings'));
    bindOpenBookingButtons(host);
  }

  function renderBookingsMiniTable(list) {
    if (!list.length) return `<p class="hud-text" style="color:var(--fog);">No pending requests right now.</p>`;
    return `
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead><tr><th>Ref ID</th><th>Customer</th><th>Vehicle</th><th>Pickup</th><th>Estimate</th><th>Action</th></tr></thead>
          <tbody>
            ${list.map((b) => `
              <tr>
                <td class="hud-text" style="color:var(--gold);">${API.escapeHtml(b.reference_id)}</td>
                <td>${API.escapeHtml(b.customers?.full_name || '—')}<br /><span class="hud-text" style="font-size:10px;">${API.escapeHtml(b.customers?.mobile || '')}</span></td>
                <td>${API.escapeHtml(b.vehicles?.name || '')}<br /><span class="hud-text" style="font-size:10px;">${API.escapeHtml(b.vehicles?.variant || '')}</span></td>
                <td>${API.formatDateTime(b.pickup_at)}</td>
                <td>${API.formatINR(b.estimated_total)}</td>
                <td><button type="button" class="btn-gold-outline btn-sm" data-open-booking="${API.escapeHtml(b.id)}">Review</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  /* ==========================================================================
     TAB 2: BOOKINGS MANAGEMENT (with multi-entry Cash/UPI split payments)
     ========================================================================== */
  function renderBookings() {
    const host = document.getElementById('tab-bookings');
    const q = state.filterSearch.trim().toLowerCase();
    const filtered = state.bookings.filter((b) => {
      if (state.filterStatus && b.status !== state.filterStatus) return false;
      if (state.filterVehicle && b.vehicle_id !== state.filterVehicle) return false;
      if (q) {
        const hay = `${b.reference_id} ${b.customers?.full_name || ''} ${b.customers?.mobile || ''} ${b.destination || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    host.innerHTML = `
      <div class="admin-toolbar">
        <input id="bk-search" class="form-input" style="max-width:280px;" type="search" placeholder="Search Ref ID, name, mobile..." value="${API.escapeHtml(state.filterSearch)}" />
        <select id="bk-vehicle" class="form-select" style="max-width:220px;">
          <option value="">All Vehicles</option>
          ${state.vehicles.map((v) => `<option value="${API.escapeHtml(v.id)}" ${state.filterVehicle === v.id ? 'selected' : ''}>${API.escapeHtml(v.name)} (${API.escapeHtml(v.variant)})</option>`).join('')}
        </select>
        <select id="bk-status" class="form-select" style="max-width:180px;">
          <option value="">All Statuses</option>
          ${['pending', 'confirmed', 'rejected', 'cancelled', 'completed'].map((st) => `<option value="${st}" ${state.filterStatus === st ? 'selected' : ''}>${st.toUpperCase()}</option>`).join('')}
        </select>
        <button id="bk-refresh" type="button" class="btn-outline btn-sm">Refresh</button>
      </div>

      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead>
            <tr><th>Ref ID</th><th>Customer</th><th>Vehicle</th><th>Dates</th><th>Destination</th><th>Total / Paid</th><th>Status</th><th>Payment</th><th>Action</th></tr>
          </thead>
          <tbody>
            ${filtered.length ? filtered.map((b) => {
              const paySum = computePaymentSummary(b);
              return `
                <tr>
                  <td class="hud-text" style="color:var(--gold);">${API.escapeHtml(b.reference_id)}</td>
                  <td>${API.escapeHtml(b.customers?.full_name || '—')}<br /><span class="hud-text" style="font-size:10px;">${API.escapeHtml(b.customers?.mobile || '')}</span></td>
                  <td>${API.escapeHtml(b.vehicles?.name || '')}<br /><span class="hud-text" style="font-size:10px;">${API.escapeHtml(b.vehicles?.variant || '')}</span></td>
                  <td style="font-size:12px;">${API.formatDateTime(b.pickup_at)}<br /><span style="color:var(--fog);">to ${API.formatDateTime(b.return_at)}</span></td>
                  <td>${API.escapeHtml(b.destination)}</td>
                  <td>
                    ${API.formatINR(paySum.totalDue)}
                    ${paySum.netPaid > 0 ? `<br /><span class="hud-text" style="font-size:10px; color:var(--gold);">Paid: ${API.formatINR(paySum.netPaid)}</span>` : ''}
                  </td>
                  <td><span class="status-badge status-badge--${API.escapeHtml(b.status)}">${API.escapeHtml(b.status)}</span></td>
                  <td>
                    <span class="status-badge status-badge--${API.escapeHtml(paySum.status)}">${API.escapeHtml(paySum.status.replace('_', ' '))}</span>
                    ${paySum.methodsLabel ? `<br /><span class="hud-text" style="font-size:9px; color:var(--fog);">${API.escapeHtml(paySum.methodsLabel)}</span>` : ''}
                  </td>
                  <td><button type="button" class="btn-outline btn-sm" data-open-booking="${API.escapeHtml(b.id)}">Manage</button></td>
                </tr>
              `;
            }).join('') : `<tr><td colspan="9" class="hud-text" style="text-align:center; padding:32px;">No matching bookings found.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;

    document.getElementById('bk-search').addEventListener('input', (e) => {
      state.filterSearch = e.target.value;
      renderBookings();
    });
    document.getElementById('bk-vehicle').addEventListener('change', (e) => {
      state.filterVehicle = e.target.value;
      renderBookings();
    });
    document.getElementById('bk-status').addEventListener('change', (e) => {
      state.filterStatus = e.target.value;
      renderBookings();
    });
    document.getElementById('bk-refresh').addEventListener('click', loadAllData);
    bindOpenBookingButtons(host);
  }

  function bindOpenBookingButtons(root) {
    root.querySelectorAll('[data-open-booking]').forEach((btn) => {
      btn.addEventListener('click', () => openBookingModal(btn.dataset.openBooking));
    });
  }

  function openBookingModal(id) {
    const b = state.bookings.find((item) => item.id === id);
    if (!b) return;
    const paySum = computePaymentSummary(b);
    const history = (b.booking_status_history || []).slice().sort((a, c) => new Date(c.created_at) - new Date(a.created_at));
    const waText = `Hello ${b.customers?.full_name || ''}, update from CHAKRA CARS regarding booking ${b.reference_id} (${b.vehicles?.name || ''}): Status is ${b.status.toUpperCase()}.`;
    const waHref = API.buildWhatsAppUrl(waText, b.customers?.mobile ? `91${String(b.customers.mobile).replace(/\D/g, '').slice(-10)}` : undefined);

    const ledgerHtml = paySum.realEntries.length
      ? `<div class="admin-table-wrap" style="margin-top:8px;">
           <table class="admin-table" style="min-width:520px;">
             <thead><tr><th>Date</th><th>Type</th><th>Method</th><th>Amount</th><th>Ref / Note</th><th></th></tr></thead>
             <tbody>
               ${paySum.realEntries.map((p) => `
                 <tr>
                   <td style="font-size:11px;">${API.formatDateTime(p.paid_at || p.created_at)}</td>
                   <td><span class="status-badge status-badge--${p.entry_type === 'refund' ? 'refunded' : 'paid'}">${API.escapeHtml((p.entry_type || 'payment').toUpperCase())}</span></td>
                   <td class="hud-text" style="color:var(--gold); font-size:10px;">${API.escapeHtml((p.method || '—').toUpperCase())}</td>
                   <td style="color:${p.entry_type === 'refund' ? '#F4A8A4' : 'var(--bone)'};">${p.entry_type === 'refund' ? '− ' : ''}${API.formatINR(p.amount)}</td>
                   <td style="font-size:11px; color:var(--fog);">${API.escapeHtml(p.transaction_ref || '')}${p.transaction_ref && p.notes ? ' · ' : ''}${API.escapeHtml(p.notes || '')}</td>
                   <td><button type="button" class="btn-danger" style="padding:4px 8px; font-size:9px;" data-del-payment="${API.escapeHtml(p.id)}">Remove</button></td>
                 </tr>
               `).join('')}
             </tbody>
           </table>
         </div>`
      : `<p class="hud-text" style="font-size:10px; color:var(--fog);">No offline Cash or UPI entries recorded yet.</p>`;

    els.modalPanel.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">
        <div>
          <span class="hud-text" style="color:var(--gold);">${API.escapeHtml(b.reference_id)}</span>
          <h2 class="display-heading" style="font-size:28px; margin-top:4px;">${API.escapeHtml(b.vehicles?.name || '')} ${API.escapeHtml(b.vehicles?.variant || '')}</h2>
        </div>
        <button id="modal-close" type="button" class="btn-outline btn-sm">Close</button>
      </div>

      <div id="modal-err" class="notice-box notice-box--error hidden"></div>

      <div class="form-grid" style="border-top:1px solid var(--hairline); border-bottom:1px solid var(--hairline); padding:16px 0;">
        <div><span class="hud-text">CUSTOMER</span><div>${API.escapeHtml(b.customers?.full_name || '—')}</div><div class="hud-text" style="font-size:10px;">${API.escapeHtml(b.customers?.mobile || '')}${b.customers?.email ? ' · ' + API.escapeHtml(b.customers.email) : ''}</div></div>
        <div><span class="hud-text">DRIVING LICENCE</span><div>${API.escapeHtml(b.customers?.dl_number || 'Verify at pickup')}</div></div>
        <div><span class="hud-text">PICKUP</span><div>${API.formatDateTime(b.pickup_at)}</div></div>
        <div><span class="hud-text">RETURN</span><div>${API.formatDateTime(b.return_at)}</div></div>
        <div><span class="hud-text">DESTINATION</span><div>${API.escapeHtml(b.destination)}</div></div>
        <div><span class="hud-text">STATUS / TOTAL</span><div><span class="status-badge status-badge--${API.escapeHtml(b.status)}">${API.escapeHtml(b.status)}</span> &nbsp; <strong style="color:var(--gold);">${API.formatINR(paySum.totalDue)}</strong></div></div>
      </div>

      <div style="display:flex; flex-direction:column; gap:10px;">
        <label class="form-label" for="mod-note">Admin Note / Final Total Override (Optional)</label>
        <div class="form-grid">
          <input id="mod-note" class="form-input" type="text" placeholder="Approval note or rejection reason" value="${API.escapeHtml(b.admin_note || '')}" />
          <input id="mod-final" class="form-input" type="number" step="0.01" placeholder="Final Total (INR)" value="${API.escapeHtml(paySum.totalDue)}" />
        </div>
        <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:6px;">
          <button type="button" class="btn-gold btn-sm" data-bk-action="confirm">Approve (Confirm)</button>
          <button type="button" class="btn-danger" data-bk-action="reject">Reject</button>
          <button type="button" class="btn-outline btn-sm" data-bk-action="cancel">Cancel</button>
          <button type="button" class="btn-gold-outline btn-sm" data-bk-action="complete">Mark Completed</button>
          <a href="${waHref}" target="_blank" rel="noopener" class="btn-outline btn-sm">WhatsApp Customer</a>
        </div>
      </div>

      <div style="border-top:1px solid var(--hairline); padding-top:18px; display:flex; flex-direction:column; gap:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <span class="hud-text" style="color:var(--gold);">OFFLINE PAYMENT LEDGER (CASH / UPI SPLIT SUPPORTED)</span>
          <span class="status-badge status-badge--${API.escapeHtml(paySum.status)}">${API.escapeHtml(paySum.status.replace('_', ' '))}${paySum.methodsLabel ? ' · ' + API.escapeHtml(paySum.methodsLabel) : ''}</span>
        </div>

        <div class="pay-summary-strip">
          <div><span class="hud-text" style="font-size:9px;">TOTAL PAID</span><div style="font-size:15px;">${API.formatINR(paySum.totalPaid)}</div></div>
          <div><span class="hud-text" style="font-size:9px;">REFUNDED</span><div style="font-size:15px; color:${paySum.totalRefunded > 0 ? '#F4A8A4' : 'var(--fog)'};">${API.formatINR(paySum.totalRefunded)}</div></div>
          <div><span class="hud-text" style="font-size:9px;">NET PAID</span><div style="font-size:15px; color:var(--gold);">${API.formatINR(paySum.netPaid)}</div></div>
          <div><span class="hud-text" style="font-size:9px;">BALANCE DUE</span><div style="font-size:15px;">${API.formatINR(paySum.balanceDue)}</div></div>
        </div>

        ${ledgerHtml}

        <form id="mod-pay-form" style="border-top:1px solid var(--hairline); padding-top:14px; display:flex; flex-direction:column; gap:12px;">
          <span class="hud-text" style="color:var(--bone);">ADD PAYMENT / REFUND ENTRY</span>
          <div class="form-grid">
            <div class="form-field">
              <label class="form-label" for="pay-entry-type">Entry Type</label>
              <select id="pay-entry-type" class="form-select">
                <option value="payment" selected>PAYMENT RECEIVED</option>
                <option value="refund">REFUND ISSUED</option>
              </select>
            </div>
            <div class="form-field">
              <label class="form-label" for="pay-method">Method *</label>
              <select id="pay-method" class="form-select" required>
                <option value="cash">CASH</option>
                <option value="upi">UPI</option>
              </select>
            </div>
            <div class="form-field">
              <label class="form-label" for="pay-amount">Amount (INR) *</label>
              <input id="pay-amount" class="form-input" type="number" step="0.01" min="0.01" placeholder="${paySum.balanceDue > 0 ? paySum.balanceDue : '500'}" required />
            </div>
            <div class="form-field">
              <label class="form-label" for="pay-ref">UPI / Receipt Ref (Optional)</label>
              <input id="pay-ref" class="form-input" type="text" placeholder="UTR or receipt note" />
            </div>
            <div class="form-field form-field--full">
              <label class="form-label" for="pay-notes">Notes (Optional)</label>
              <input id="pay-notes" class="form-input" type="text" placeholder="e.g., Advance at pickup, balance via UPI" />
            </div>
          </div>
          <button id="pay-add-btn" type="submit" class="btn-gold btn-sm" style="align-self:flex-start;">+ Record Entry</button>
        </form>
      </div>

      ${history.length ? `
        <div style="border-top:1px solid var(--hairline); padding-top:14px;">
          <span class="hud-text" style="color:var(--fog);">STATUS HISTORY</span>
          <ul style="list-style:none; margin-top:8px; display:flex; flex-direction:column; gap:6px; font-size:12px; color:var(--fog);">
            ${history.map((h) => `<li>${API.formatDateTime(h.created_at)} — <strong style="color:var(--bone);">${API.escapeHtml(h.new_status.toUpperCase())}</strong> ${h.note ? '· ' + API.escapeHtml(h.note) : ''}</li>`).join('')}
          </ul>
        </div>
      ` : ''}
    `;

    els.modal.classList.remove('hidden');
    document.getElementById('modal-close').addEventListener('click', () => els.modal.classList.add('hidden'));

    els.modalPanel.querySelectorAll('[data-bk-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const errEl = document.getElementById('modal-err');
        errEl.classList.add('hidden');
        btn.disabled = true;
        try {
          await API.invokeFunction('admin-booking', {
            action: btn.dataset.bkAction,
            booking_id: b.id,
            note: document.getElementById('mod-note').value,
            final_total: document.getElementById('mod-final').value
          }, { accessToken: state.session.access_token });
          els.modal.classList.add('hidden');
          showToast(`Booking ${b.reference_id} updated (${btn.dataset.bkAction}).`, false);
          await loadAllData();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.classList.remove('hidden');
        } finally {
          btn.disabled = false;
        }
      });
    });

    // Delete individual mistaken payment entry
    els.modalPanel.querySelectorAll('[data-del-payment]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const errEl = document.getElementById('modal-err');
        errEl.classList.add('hidden');
        btn.disabled = true;
        try {
          await API.invokeFunction('admin-booking', {
            action: 'delete_payment',
            booking_id: b.id,
            payment_id: btn.dataset.delPayment
          }, { accessToken: state.session.access_token });
          await loadAllData();
          openBookingModal(b.id);
          showToast(`Payment entry removed for ${b.reference_id}.`, false);
        } catch (err) {
          errEl.textContent = err.message;
          errEl.classList.remove('hidden');
          btn.disabled = false;
        }
      });
    });

    // Add new Cash/UPI payment or refund entry (supports split payments)
    document.getElementById('mod-pay-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('modal-err');
      const addBtn = document.getElementById('pay-add-btn');
      errEl.classList.add('hidden');

      const amount = Number(document.getElementById('pay-amount').value);
      if (!Number.isFinite(amount) || amount <= 0) {
        errEl.textContent = 'Enter a valid amount greater than zero.';
        errEl.classList.remove('hidden');
        return;
      }

      addBtn.disabled = true;
      addBtn.textContent = 'Recording...';
      try {
        await API.invokeFunction('admin-booking', {
          action: 'add_payment',
          booking_id: b.id,
          payment: {
            entry_type: document.getElementById('pay-entry-type').value,
            method: document.getElementById('pay-method').value,
            amount,
            transaction_ref: document.getElementById('pay-ref').value.trim() || null,
            notes: document.getElementById('pay-notes').value.trim() || null
          }
        }, { accessToken: state.session.access_token });
        await loadAllData();
        openBookingModal(b.id); // Keep modal open so admin can log a second split entry immediately
        showToast(`Offline payment entry added for ${b.reference_id}.`, false);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        addBtn.disabled = false;
        addBtn.textContent = '+ Record Entry';
      }
    });
  }

  /* ==========================================================================
     TAB 3: VEHICLES & 2-PHOTO SUPABASE STORAGE MANAGER
     ========================================================================== */
  function renderVehicles() {
    const host = document.getElementById('tab-vehicles');
    host.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:20px;">
        <div>
          <span class="hud-text" style="color:var(--gold);">FLEET &amp; INDEPENDENT 2-PHOTO GALLERIES</span>
          <p class="hud-text" style="font-size:10px; margin-top:4px;">Photos are optimized to WebP and uploaded directly to Supabase Storage (vehicle-photos).</p>
        </div>
        <button id="add-vehicle-btn" type="button" class="btn-gold btn-sm">+ Add New Vehicle</button>
      </div>
      <div id="admin-vehicles-list">
        ${state.vehicles.map((v) => renderVehicleEditorCard(v)).join('')}
      </div>
    `;

    document.getElementById('add-vehicle-btn').addEventListener('click', addNewVehicle);
    bindVehicleEditors(host);
  }

  function renderVehicleEditorCard(v) {
    const slotHtml = (slotNum, label) => {
      const url = slotNum === 1 ? v.photo_1_url : v.photo_2_url;
      return `
        <div class="photo-slot" data-photo-slot="${slotNum}" data-vid="${API.escapeHtml(v.id)}">
          <span class="hud-text" style="color:var(--gold);">PHOTO ${slotNum} — ${label}</span>
          <div class="photo-slot__preview" data-preview="${API.escapeHtml(v.id)}-${slotNum}">
            ${url ? `<img src="${API.escapeHtml(url)}" alt="Photo ${slotNum}" />` : `<span class="hud-text" style="font-size:10px;">No Photo Uploaded</span>`}
          </div>
          <input type="file" accept="image/jpeg,image/png,image/webp" class="form-input" style="padding:8px; font-size:12px;" data-file="${API.escapeHtml(v.id)}-${slotNum}" />
          <div class="photo-slot__actions">
            <button type="button" class="btn-gold btn-sm" data-upload="${API.escapeHtml(v.id)}:${slotNum}">Upload / Replace</button>
            ${url ? `<button type="button" class="btn-danger" data-delete-photo="${API.escapeHtml(v.id)}:${slotNum}">Delete</button>` : ''}
          </div>
        </div>
      `;
    };

    return `
      <form class="admin-vehicle-card" data-vehicle-form="${API.escapeHtml(v.id)}">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; margin-bottom:18px;">
          <div>
            <h3 style="font-family:var(--font-display); font-stretch:125%; font-size:22px; text-transform:uppercase;">${API.escapeHtml(v.name)} — ${API.escapeHtml(v.variant)}</h3>
            <span class="hud-text" style="font-size:10px;">Slug: ${API.escapeHtml(v.slug)}</span>
          </div>
          <span class="status-badge ${v.is_available ? 'status-badge--available' : 'status-badge--unavailable'}">${v.is_available ? 'Available' : 'Disabled'}</span>
        </div>

        <div class="form-grid">
          <div class="form-field"><label class="form-label">Model Name</label><input name="name" class="form-input" value="${API.escapeHtml(v.name)}" required /></div>
          <div class="form-field"><label class="form-label">Variant</label><input name="variant" class="form-input" value="${API.escapeHtml(v.variant)}" required /></div>
          <div class="form-field"><label class="form-label">Daily Price (INR)</label><input name="daily_price" class="form-input" type="number" step="0.01" min="0" value="${API.escapeHtml(v.daily_price)}" required /></div>
          <div class="form-field"><label class="form-label">Hourly Price (INR, optional)</label><input name="hourly_price" class="form-input" type="number" step="0.01" min="0" value="${API.escapeHtml(v.hourly_price ?? '')}" /></div>
          <div class="form-field"><label class="form-label">Fuel Type</label><input name="fuel_type" class="form-input" value="${API.escapeHtml(v.fuel_type || '')}" placeholder="e.g., Petrol / CNG" /></div>
          <div class="form-field"><label class="form-label">Transmission</label><input name="transmission" class="form-input" value="${API.escapeHtml(v.transmission || '')}" placeholder="e.g., Manual / Automatic" /></div>
          <div class="form-field"><label class="form-label">Seating Capacity</label><input name="seating_capacity" class="form-input" type="number" min="2" max="12" value="${API.escapeHtml(v.seating_capacity ?? '')}" placeholder="e.g., 5" /></div>
          <div class="form-field" style="justify-content:flex-end; gap:12px;">
            <label style="font-size:13px;"><input name="hourly_enabled" type="checkbox" ${v.hourly_enabled ? 'checked' : ''} /> Enable Hourly Rental</label>
            <label style="font-size:13px;"><input name="is_available" type="checkbox" ${v.is_available ? 'checked' : ''} /> Available for Booking</label>
            <label style="font-size:13px;"><input name="is_active" type="checkbox" ${v.is_active ? 'checked' : ''} /> Visible on Website</label>
          </div>
          <div class="form-field form-field--full"><label class="form-label">Rental Policies</label><textarea name="policies" class="form-textarea">${API.escapeHtml(v.policies || '')}</textarea></div>
        </div>

        <div style="display:flex; gap:12px; align-items:center; flex-wrap:wrap; margin-top:16px;">
          <button type="submit" class="btn-gold btn-sm">Save Vehicle Details</button>
          <button type="button" class="btn-danger" data-delete-vehicle="${API.escapeHtml(v.id)}" data-vehicle-label="${API.escapeHtml(`${v.name} — ${v.variant}`)}">Delete Vehicle</button>
        </div>

        <div class="photo-slots">
          ${slotHtml(1, 'FRONT / MAIN VIEW')}
          ${slotHtml(2, 'SIDE / ALTERNATIVE VIEW')}
        </div>
      </form>
    `;
  }

  function bindVehicleEditors(host) {
    host.querySelectorAll('[data-vehicle-form]').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const vid = form.dataset.vehicleForm;
        const fd = new FormData(form);
        const payload = {
          name: String(fd.get('name') || '').trim(),
          variant: String(fd.get('variant') || '').trim(),
          daily_price: Number(fd.get('daily_price') || 0),
          hourly_price: fd.get('hourly_price') !== '' ? Number(fd.get('hourly_price')) : null,
          fuel_type: String(fd.get('fuel_type') || '').trim() || null,
          transmission: String(fd.get('transmission') || '').trim() || null,
          seating_capacity: fd.get('seating_capacity') !== '' ? Number(fd.get('seating_capacity')) : null,
          hourly_enabled: fd.get('hourly_enabled') === 'on',
          is_available: fd.get('is_available') === 'on',
          is_active: fd.get('is_active') === 'on',
          policies: String(fd.get('policies') || '').trim() || null
        };
        const { error } = await state.client.from('vehicles').update(payload).eq('id', vid);
        if (error) showToast(error.message, true);
        else {
          showToast('Vehicle details saved.', false);
          await loadAllData();
        }
      });
    });

    host.querySelectorAll('[data-file]').forEach((input) => {
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        if (!file) return;
        const preview = host.querySelector(`[data-preview="${input.dataset.file}"]`);
        if (preview) {
          const url = URL.createObjectURL(file);
          preview.innerHTML = `<img src="${url}" alt="Preview before upload" />`;
        }
      });
    });

    host.querySelectorAll('[data-upload]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const [vid, slot] = btn.dataset.upload.split(':');
        const input = host.querySelector(`[data-file="${vid}-${slot}"]`);
        const file = input?.files?.[0];
        if (!file) {
          showToast('Please select an image file first.', true);
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Uploading...';
        try {
          const webpBlob = await compressToWebP(file, 1400, 0.82);
          const path = `${vid}/photo-${slot}.webp`;
          const { error: upErr } = await state.client.storage
            .from('vehicle-photos')
            .upload(path, webpBlob, { contentType: 'image/webp', upsert: true });
          if (upErr) throw upErr;

          const { data: pub } = state.client.storage.from('vehicle-photos').getPublicUrl(path);
          const finalUrl = `${pub.publicUrl}?v=${Date.now()}`;
          const col = slot === '1' ? 'photo_1_url' : 'photo_2_url';
          const { error: dbErr } = await state.client.from('vehicles').update({ [col]: finalUrl }).eq('id', vid);
          if (dbErr) throw dbErr;

          showToast(`Photo ${slot} uploaded & optimized (WebP).`, false);
          await loadAllData();
        } catch (err) {
          showToast(err.message, true);
        } finally {
          btn.disabled = false;
          btn.textContent = 'Upload / Replace';
        }
      });
    });

    host.querySelectorAll('[data-delete-photo]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const [vid, slot] = btn.dataset.deletePhoto.split(':');
        const path = `${vid}/photo-${slot}.webp`;
        const { error: rmErr } = await state.client.storage.from('vehicle-photos').remove([path]);
        if (rmErr) console.warn('Storage remove warning:', rmErr.message);
        const col = slot === '1' ? 'photo_1_url' : 'photo_2_url';
        const { error } = await state.client.from('vehicles').update({ [col]: null }).eq('id', vid);
        if (error) showToast(error.message, true);
        else {
          showToast(`Photo ${slot} deleted.`, false);
          await loadAllData();
        }
      });
    });

    // Delete vehicle (handles Storage cleanup and protects vehicles linked to bookings)
    host.querySelectorAll('[data-delete-vehicle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const vid = btn.dataset.deleteVehicle;
        const label = btn.dataset.vehicleLabel || 'this vehicle';
        if (!window.confirm(`Delete "${label}" permanently? This also removes its uploaded photos.`)) return;

        btn.disabled = true;
        btn.textContent = 'Deleting...';
        try {
          const { error } = await state.client.from('vehicles').delete().eq('id', vid);
          if (error) {
            if (error.code === '23503') {
              throw new Error(`Cannot delete "${label}" because it has existing booking history. Uncheck "Visible on Website" and "Available for Booking" to hide it instead.`);
            }
            throw error;
          }
          await state.client.storage
            .from('vehicle-photos')
            .remove([`${vid}/photo-1.webp`, `${vid}/photo-2.webp`]);
          showToast(`Vehicle "${label}" deleted.`, false);
          await loadAllData();
        } catch (err) {
          showToast(err.message, true);
          btn.disabled = false;
          btn.textContent = 'Delete Vehicle';
        }
      });
    });
  }

  function addNewVehicle() {
    els.modalPanel.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">
        <div>
          <span class="hud-text" style="color:var(--gold);">FLEET MANAGEMENT</span>
          <h2 class="display-heading" style="font-size:26px; margin-top:4px;">Add New Vehicle</h2>
        </div>
        <button id="add-veh-close" type="button" class="btn-outline btn-sm">Cancel</button>
      </div>

      <div id="add-veh-err" class="notice-box notice-box--error hidden"></div>

      <form id="add-veh-form" style="display:flex; flex-direction:column; gap:16px;">
        <div class="form-grid">
          <div class="form-field"><label class="form-label" for="nv-name">Model Name *</label><input id="nv-name" name="name" class="form-input" placeholder="e.g., Hyundai Creta" required /></div>
          <div class="form-field"><label class="form-label" for="nv-variant">Variant *</label><input id="nv-variant" name="variant" class="form-input" placeholder="e.g., SX Petrol MT" required /></div>
          <div class="form-field"><label class="form-label" for="nv-daily">Daily Price (INR) *</label><input id="nv-daily" name="daily_price" class="form-input" type="number" step="0.01" min="0" placeholder="3500" required /></div>
          <div class="form-field"><label class="form-label" for="nv-hourly">Hourly Price (INR, optional)</label><input id="nv-hourly" name="hourly_price" class="form-input" type="number" step="0.01" min="0" /></div>
          <div class="form-field"><label class="form-label" for="nv-fuel">Fuel Type</label><input id="nv-fuel" name="fuel_type" class="form-input" placeholder="Petrol / Diesel / CNG / EV" /></div>
          <div class="form-field"><label class="form-label" for="nv-trans">Transmission</label><input id="nv-trans" name="transmission" class="form-input" placeholder="Manual / Automatic" /></div>
          <div class="form-field"><label class="form-label" for="nv-seats">Seating Capacity</label><input id="nv-seats" name="seating_capacity" class="form-input" type="number" min="2" max="12" placeholder="5" /></div>
          <div class="form-field" style="justify-content:flex-end; gap:10px;">
            <label style="font-size:13px;"><input name="hourly_enabled" type="checkbox" /> Enable Hourly Rental</label>
            <label style="font-size:13px;"><input name="is_available" type="checkbox" checked /> Available for Booking</label>
            <label style="font-size:13px;"><input name="is_active" type="checkbox" /> Visible on Website</label>
          </div>
          <div class="form-field form-field--full"><label class="form-label" for="nv-policies">Rental Policies</label><textarea id="nv-policies" name="policies" class="form-textarea" placeholder="Collection and return at Saradanagar, Anantapur only. Valid original driving licence required."></textarea></div>
        </div>
        <div style="display:flex; gap:12px; flex-wrap:wrap;">
          <button id="add-veh-submit" type="submit" class="btn-gold btn-sm">Create Vehicle</button>
          <button id="add-veh-cancel" type="button" class="btn-outline btn-sm">Cancel</button>
        </div>
      </form>
    `;

    const closeModal = () => els.modal.classList.add('hidden');
    els.modal.classList.remove('hidden');
    document.getElementById('add-veh-close').addEventListener('click', closeModal);
    document.getElementById('add-veh-cancel').addEventListener('click', closeModal);

    document.getElementById('add-veh-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('add-veh-err');
      const submitBtn = document.getElementById('add-veh-submit');
      errEl.classList.add('hidden');

      const fd = new FormData(e.target);
      const name = String(fd.get('name') || '').trim();
      const variant = String(fd.get('variant') || '').trim();
      const dailyPrice = Number(fd.get('daily_price'));
      if (!name || !variant || !Number.isFinite(dailyPrice) || dailyPrice < 0) {
        errEl.textContent = 'Enter a valid model name, variant, and daily price.';
        errEl.classList.remove('hidden');
        return;
      }

      const baseSlug = `${name}-${variant}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      const slug = `${baseSlug || 'vehicle'}-${Date.now().toString().slice(-4)}`;

      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating...';
      try {
        const { error } = await state.client.from('vehicles').insert({
          slug,
          name,
          variant,
          daily_price: dailyPrice,
          hourly_price: fd.get('hourly_price') !== '' ? Number(fd.get('hourly_price')) : null,
          fuel_type: String(fd.get('fuel_type') || '').trim() || null,
          transmission: String(fd.get('transmission') || '').trim() || null,
          seating_capacity: fd.get('seating_capacity') !== '' ? Number(fd.get('seating_capacity')) : null,
          hourly_enabled: fd.get('hourly_enabled') === 'on',
          is_available: fd.get('is_available') === 'on',
          is_active: fd.get('is_active') === 'on',
          policies: String(fd.get('policies') || '').trim() || null,
          sort_order: state.vehicles.length + 1
        });
        if (error) throw error;
        closeModal();
        showToast(`Vehicle "${name} — ${variant}" created. Upload Photo 1 and Photo 2 below.`, false);
        await loadAllData();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Create Vehicle';
      }
    });
  }

  /* ==========================================================================
     TAB 4: PRICING RULES
     ========================================================================== */
  function renderPricing() {
    const host = document.getElementById('tab-pricing');
    const p = state.pricing || {};
    host.innerHTML = `
      <form id="pricing-form" class="panel" style="max-width:780px;">
        <p class="hud-text eyebrow-gold">GLOBAL PRICING ENGINE RULES</p>
        <div class="form-grid">
          <div class="form-field"><label class="form-label">Minimum Booking Hours</label><input name="min_booking_hours" type="number" min="1" class="form-input" value="${API.escapeHtml(p.min_booking_hours ?? 24)}" /></div>
          <div class="form-field"><label class="form-label">Pending Request Expiry (Hours)</label><input name="pending_expiry_hours" type="number" min="1" class="form-input" value="${API.escapeHtml(p.pending_expiry_hours ?? 24)}" /></div>
          <div class="form-field"><label class="form-label">Global Hourly Rate (INR, optional)</label><input name="hourly_rate" type="number" step="0.01" min="0" class="form-input" value="${API.escapeHtml(p.hourly_rate ?? '')}" /></div>
          <div class="form-field"><label class="form-label">Extra-Hour Charge (INR/hr)</label><input name="extra_hour_rate" type="number" step="0.01" min="0" class="form-input" value="${API.escapeHtml(p.extra_hour_rate ?? 0)}" /></div>
          <div class="form-field"><label class="form-label">Late-Return Charge (INR/hr)</label><input name="late_return_rate_per_hour" type="number" step="0.01" min="0" class="form-input" value="${API.escapeHtml(p.late_return_rate_per_hour ?? 0)}" /></div>
          <div class="form-field"><label class="form-label">Promotional Discount (%)</label><input name="promo_discount_percent" type="number" step="0.1" min="0" max="100" class="form-input" value="${API.escapeHtml(p.promo_discount_percent ?? 0)}" /></div>
          <div class="form-field"><label class="form-label">Launch Offer Label</label><input name="launch_offer_label" type="text" class="form-input" value="${API.escapeHtml(p.launch_offer_label || '')}" /></div>
          <div class="form-field"><label class="form-label">Launch Offer Discount (%)</label><input name="launch_offer_discount_percent" type="number" step="0.1" min="0" max="100" class="form-input" value="${API.escapeHtml(p.launch_offer_discount_percent ?? 0)}" /></div>
          <div class="form-field form-field--full" style="gap:10px;">
            <label style="font-size:14px;"><input name="hourly_enabled" type="checkbox" ${p.hourly_enabled ? 'checked' : ''} /> Enable Hourly Rentals Globally</label>
            <label style="font-size:14px;"><input name="launch_offer_enabled" type="checkbox" ${p.launch_offer_enabled ? 'checked' : ''} /> Enable Launch Offer Discount</label>
          </div>
        </div>
        <button type="submit" class="btn-gold" style="margin-top:20px;">Save Pricing Rules</button>
      </form>
    `;

    document.getElementById('pricing-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = {
        min_booking_hours: Number(fd.get('min_booking_hours') || 24),
        pending_expiry_hours: Number(fd.get('pending_expiry_hours') || 24),
        hourly_rate: fd.get('hourly_rate') !== '' ? Number(fd.get('hourly_rate')) : null,
        extra_hour_rate: Number(fd.get('extra_hour_rate') || 0),
        late_return_rate_per_hour: Number(fd.get('late_return_rate_per_hour') || 0),
        promo_discount_percent: Number(fd.get('promo_discount_percent') || 0),
        launch_offer_label: String(fd.get('launch_offer_label') || '').trim() || null,
        launch_offer_discount_percent: Number(fd.get('launch_offer_discount_percent') || 0),
        hourly_enabled: fd.get('hourly_enabled') === 'on',
        launch_offer_enabled: fd.get('launch_offer_enabled') === 'on'
      };
      const query = state.pricing?.id
        ? state.client.from('pricing_settings').update(payload).eq('id', state.pricing.id)
        : state.client.from('pricing_settings').insert({ ...payload, vehicle_id: null });
      const { error } = await query;
      if (error) showToast(error.message, true);
      else {
        showToast('Pricing rules saved. Server quotes now reflect the new rules immediately.', false);
        await loadAllData();
      }
    });
  }

  /* ==========================================================================
     TAB 5: MY ADMIN PROFILE (Avatar in private admin-avatars bucket) + SETTINGS
     ========================================================================== */
  function renderSettings() {
    const host = document.getElementById('tab-settings');
    const s = state.settings || {};
    const me = state.adminProfile || {};
    const hasAvatar = Boolean(me.avatar_url);

    host.innerHTML = `
      <div class="panel" style="max-width:780px; margin-bottom:24px;">
        <p class="hud-text eyebrow-gold">MY ADMINISTRATOR PROFILE</p>
        <div style="display:flex; gap:24px; align-items:flex-start; flex-wrap:wrap; margin-top:12px;">
          <div style="display:flex; flex-direction:column; gap:10px; align-items:center;">
            <div id="avatar-preview-box" style="width:120px; height:120px; border:1px solid var(--gold-dim); background:var(--asphalt); overflow:hidden; display:flex; align-items:center; justify-content:center;">
              ${state.adminAvatarSignedUrl
                ? `<img src="${API.escapeHtml(state.adminAvatarSignedUrl)}" alt="${API.escapeHtml(me.display_name || 'Admin')}" style="width:100%; height:100%; object-fit:cover;" />`
                : `<span class="hud-text" style="color:var(--gold); font-size:20px;">${API.escapeHtml(getInitials(me.display_name))}</span>`}
            </div>
            <span class="hud-text" style="font-size:9px; color:var(--fog);">PRIVATE BUCKET</span>
          </div>

          <div style="flex:1; min-width:240px; display:flex; flex-direction:column; gap:14px;">
            <form id="admin-profile-form" style="display:flex; flex-direction:column; gap:12px;">
              <div class="form-field">
                <label class="form-label" for="prof-name">Display Name</label>
                <input id="prof-name" class="form-input" value="${API.escapeHtml(me.display_name || '')}" required />
              </div>
              <div class="hud-text" style="font-size:10px; color:var(--fog);">
                ${API.escapeHtml(me.email || '')} · ROLE: ${API.escapeHtml((me.role || '').toUpperCase())}
              </div>
              <button type="submit" class="btn-outline btn-sm" style="align-self:flex-start;">Save Display Name</button>
            </form>

            <div style="border-top:1px solid var(--hairline); padding-top:12px; display:flex; flex-direction:column; gap:10px;">
              <label class="form-label" for="avatar-file">Profile Photo (JPEG / PNG / WebP, max 2 MB)</label>
              <input id="avatar-file" type="file" accept="image/jpeg,image/png,image/webp" class="form-input" style="padding:8px; font-size:12px;" />
              <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <button id="avatar-upload-btn" type="button" class="btn-gold btn-sm">Upload / Replace Photo</button>
                ${hasAvatar ? `<button id="avatar-remove-btn" type="button" class="btn-danger">Remove Photo</button>` : ''}
              </div>
            </div>
          </div>
        </div>
      </div>

      <form id="settings-form" class="panel" style="max-width:780px;">
        <p class="hud-text eyebrow-gold">BUSINESS &amp; CONTACT SETTINGS</p>
        <div class="form-grid">
          <div class="form-field"><label class="form-label">Business Name</label><input name="business_name" class="form-input" value="${API.escapeHtml(s.business_name || '')}" required /></div>
          <div class="form-field"><label class="form-label">Subtitle</label><input name="subtitle" class="form-input" value="${API.escapeHtml(s.subtitle || '')}" /></div>
          <div class="form-field form-field--full"><label class="form-label">Tagline</label><input name="tagline" class="form-input" value="${API.escapeHtml(s.tagline || '')}" /></div>
          <div class="form-field"><label class="form-label">Primary Phone</label><input name="phone_primary" class="form-input" value="${API.escapeHtml(s.phone_primary || '')}" /></div>
          <div class="form-field"><label class="form-label">Secondary Phone</label><input name="phone_secondary" class="form-input" value="${API.escapeHtml(s.phone_secondary || '')}" /></div>
          <div class="form-field"><label class="form-label">WhatsApp Number (with 91)</label><input name="whatsapp_number" class="form-input" value="${API.escapeHtml(s.whatsapp_number || '')}" /></div>
          <div class="form-field"><label class="form-label">City</label><input name="city" class="form-input" value="${API.escapeHtml(s.city || '')}" /></div>
          <div class="form-field form-field--full"><label class="form-label">Pickup Address</label><input name="pickup_address" class="form-input" value="${API.escapeHtml(s.pickup_address || '')}" /></div>
          <div class="form-field form-field--full"><label class="form-label">Google Maps Link</label><input name="google_maps_url" class="form-input" value="${API.escapeHtml(s.google_maps_url || '')}" /></div>
          <div class="form-field form-field--full"><label class="form-label">About Us Text</label><textarea name="about_text" class="form-textarea">${API.escapeHtml(s.about_text || '')}</textarea></div>
          <div class="form-field form-field--full"><label class="form-label">Rental Terms (one per line)</label><textarea name="rental_terms" class="form-textarea" style="min-height:130px;">${API.escapeHtml(s.rental_terms || '')}</textarea></div>
          <div class="form-field form-field--full"><label class="form-label">Offline Payment Instructions</label><textarea name="payment_instructions" class="form-textarea">${API.escapeHtml(s.payment_instructions || '')}</textarea></div>
        </div>
        <button type="submit" class="btn-gold" style="margin-top:20px;">Save Business Settings</button>
      </form>
    `;

    // Display name save (protected by trg_admin_users_guard — only display_name/avatar_url allowed)
    document.getElementById('admin-profile-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const displayName = document.getElementById('prof-name').value.trim();
      if (displayName.length < 2) {
        showToast('Display name must be at least 2 characters.', true);
        return;
      }
      const { error } = await state.client
        .from('admin_users')
        .update({ display_name: displayName })
        .eq('user_id', state.adminProfile.user_id);
      if (error) showToast(error.message, true);
      else {
        state.adminProfile.display_name = displayName;
        renderTopbarIdentity();
        showToast('Display name updated.', false);
      }
    });

    // Live avatar preview before upload
    const avatarInput = document.getElementById('avatar-file');
    avatarInput.addEventListener('change', () => {
      const file = avatarInput.files?.[0];
      if (!file) return;
      const previewBox = document.getElementById('avatar-preview-box');
      if (previewBox) {
        const previewUrl = URL.createObjectURL(file);
        previewBox.innerHTML = `<img src="${previewUrl}" alt="Avatar preview" style="width:100%; height:100%; object-fit:cover;" />`;
      }
    });

    // Upload / Replace admin avatar inside private folder `<auth.uid()>/avatar.webp`
    document.getElementById('avatar-upload-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const file = avatarInput.files?.[0];
      if (!file) {
        showToast('Please select a profile image first.', true);
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        showToast('Selected image is too large (max 10 MB before optimization).', true);
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Uploading...';
      try {
        const webpBlob = await compressToWebP(file, 512, 0.85);
        if (webpBlob.size > 2 * 1024 * 1024) {
          throw new Error('Optimized avatar exceeds the 2 MB bucket limit.');
        }

        const storagePath = `${state.adminProfile.user_id}/avatar.webp`;
        const { error: upErr } = await state.client.storage
          .from('admin-avatars')
          .upload(storagePath, webpBlob, { contentType: 'image/webp', upsert: true });
        if (upErr) throw upErr;

        const { error: dbErr } = await state.client
          .from('admin_users')
          .update({ avatar_url: storagePath })
          .eq('user_id', state.adminProfile.user_id);
        if (dbErr) throw dbErr;

        state.adminProfile.avatar_url = storagePath;
        await refreshAvatarSignedUrl();
        renderTopbarIdentity();
        renderSettings();
        showToast('Profile photo updated securely.', false);
      } catch (err) {
        showToast(`Profile photo upload failed: ${err.message}`, true);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Upload / Replace Photo';
      }
    });

    // Remove admin avatar
    const removeBtn = document.getElementById('avatar-remove-btn');
    if (removeBtn) {
      removeBtn.addEventListener('click', async () => {
        removeBtn.disabled = true;
        removeBtn.textContent = 'Removing...';
        try {
          const storagePath = state.adminProfile.avatar_url && !/^https?:\/\//i.test(state.adminProfile.avatar_url)
            ? state.adminProfile.avatar_url
            : `${state.adminProfile.user_id}/avatar.webp`;
          const { error: rmErr } = await state.client.storage.from('admin-avatars').remove([storagePath]);
          if (rmErr) console.warn('Avatar storage remove warning:', rmErr.message);

          const { error: dbErr } = await state.client
            .from('admin_users')
            .update({ avatar_url: null })
            .eq('user_id', state.adminProfile.user_id);
          if (dbErr) throw dbErr;

          state.adminProfile.avatar_url = null;
          state.adminAvatarSignedUrl = null;
          renderTopbarIdentity();
          renderSettings();
          showToast('Profile photo removed.', false);
        } catch (err) {
          showToast(`Could not remove profile photo: ${err.message}`, true);
          removeBtn.disabled = false;
          removeBtn.textContent = 'Remove Photo';
        }
      });
    }

    document.getElementById('settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd.entries());
      const { error } = await state.client.from('business_settings').upsert({ id: 1, ...payload });
      if (error) showToast(error.message, true);
      else {
        showToast('Business settings saved.', false);
        await loadAllData();
      }
    });
  }

  /* ==========================================================================
     BOOTSTRAP
     ========================================================================== */
  async function enterDashboard() {
    els.loginView.classList.add('hidden');
    els.app.classList.remove('hidden');
    await loadAllData();
  }

  async function init() {
    if (!API.isConfigured()) {
      els.loginNotice.classList.remove('hidden');
      els.loginNotice.innerHTML = `<strong style="color:var(--gold);">SUPABASE NOT CONNECTED:</strong> Add your project URL and Anon Key in <code>config.js</code> (see <code>SETUP.md</code>) before signing in.`;
      els.loginBtn.disabled = true;
      return;
    }

    state.client = await API.getClient();
    if (!state.client) return;

    document.querySelectorAll('.admin-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });

    document.getElementById('admin-logout').addEventListener('click', async () => {
      await state.client.auth.signOut();
      state.adminProfile = null;
      state.adminAvatarSignedUrl = null;
      els.app.classList.add('hidden');
      els.loginView.classList.remove('hidden');
    });

    els.modal.addEventListener('click', (e) => {
      if (e.target === els.modal) els.modal.classList.add('hidden');
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.modal.classList.contains('hidden')) {
        els.modal.classList.add('hidden');
      }
    });

    els.loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      els.loginErr.classList.add('hidden');
      els.loginBtn.disabled = true;
      els.loginBtn.textContent = 'Signing in...';
      try {
        const { error } = await state.client.auth.signInWithPassword({
          email: els.loginEmail.value.trim(),
          password: els.loginPass.value
        });
        if (error) throw error;
        const ok = await verifyAdminSession();
        if (ok) await enterDashboard();
      } catch (err) {
        els.loginErr.textContent = err.message || 'Sign in failed.';
        els.loginErr.classList.remove('hidden');
      } finally {
        els.loginBtn.disabled = false;
        els.loginBtn.textContent = 'Sign In →';
      }
    });

    const alreadyOk = await verifyAdminSession();
    if (alreadyOk) await enterDashboard();
  }

  init();
})();
