/* ============================================================================
   CHAKRA CARS — Shared Supabase Client & Platform Helpers
   Zero build tools required: imports @supabase/supabase-js via ESM CDN
   when configured in config.js. Never holds a service-role key.
   ============================================================================ */

(function () {
  'use strict';

  const CONFIG = window.CHAKRA_CONFIG || {};
  let clientPromise = null;

  function getProjectUrl() {
    const raw = String((CONFIG.supabase || {}).url || '').trim();
    return raw.replace(/\/rest\/v1\/?$/i, '').replace(/\/$/, '');
  }

  function isConfigured() {
    const sb = CONFIG.supabase || {};
    const url = getProjectUrl();
    return Boolean(url && sb.anonKey && url.startsWith('http'));
  }

  async function getClient() {
    if (!isConfigured()) return null;
    if (!clientPromise) {
      const url = getProjectUrl();
      clientPromise = import('https://esm.sh/@supabase/supabase-js@2')
        .then(({ createClient }) =>
          createClient(url, CONFIG.supabase.anonKey, {
            auth: { persistSession: true, autoRefreshToken: true }
          })
        )
        .catch((err) => {
          console.error('Supabase client failed to load:', err);
          clientPromise = null; // Allow retry without full page reload
          return null;
        });
    }
    return clientPromise;
  }

  async function invokeFunction(name, payload, options) {
    const sb = CONFIG.supabase || {};
    if (!isConfigured()) {
      throw new Error('Backend is not connected yet. Add your Supabase URL and Anon Key in config.js.');
    }
    const headers = {
      'Content-Type': 'application/json',
      apikey: sb.anonKey
    };
    if (options && options.accessToken) {
      headers.Authorization = 'Bearer ' + options.accessToken;
    } else {
      const client = await getClient();
      if (client) {
        const { data } = await client.auth.getSession();
        if (data?.session?.access_token) {
          headers.Authorization = 'Bearer ' + data.session.access_token;
        }
      }
    }

    const res = await fetch(`${getProjectUrl()}/functions/v1/${name}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload || {})
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 404 && json.code === 'NOT_FOUND') {
        throw new Error(`Backend service "${name}" is not deployed yet in Supabase Edge Functions. Deploy it from Supabase Dashboard → Edge Functions (copy-paste files are ready in supabase/dashboard-deploy/).`);
      }
      throw new Error(json.error || json.message || `Request failed (${res.status})`);
    }
    return json;
  }

  async function loadVehicles() {
    const client = await getClient();
    if (!client) {
      return { vehicles: CONFIG.initialVehicles || [], connected: false };
    }
    const { data, error } = await client
      .from('vehicles')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (error || !data) {
      console.warn('Could not load vehicles from Supabase:', error?.message);
      return { vehicles: CONFIG.initialVehicles || [], connected: false };
    }
    return { vehicles: data, connected: true };
  }

  async function loadVehicleBySlug(slug) {
    const client = await getClient();
    if (!client) {
      const found = (CONFIG.initialVehicles || []).find((v) => v.slug === slug || v.id === slug);
      return { vehicle: found || null, connected: false };
    }
    const { data, error } = await client
      .from('vehicles')
      .select('*')
      .eq('slug', slug)
      .eq('is_active', true)
      .maybeSingle();
    if (error) return { vehicle: null, connected: true, error: error.message };
    return { vehicle: data, connected: true };
  }

  async function loadBusinessSettings() {
    const fallback = CONFIG.business || {};
    const client = await getClient();
    if (!client) return fallback;
    const { data, error } = await client
      .from('business_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error || !data) return fallback;
    return {
      name: data.business_name || fallback.name,
      subtitle: data.subtitle || fallback.subtitle,
      tagline: data.tagline || fallback.tagline,
      phonePrimary: data.phone_primary || fallback.phonePrimary,
      phoneSecondary: data.phone_secondary || fallback.phoneSecondary,
      whatsappNumber: data.whatsapp_number || fallback.whatsappNumber,
      pickupAddress: data.pickup_address || fallback.pickupAddress,
      city: data.city || fallback.city,
      googleMapsUrl: data.google_maps_url || fallback.googleMapsUrl,
      aboutText: data.about_text || fallback.aboutText,
      rentalTerms: data.rental_terms
        ? data.rental_terms.split('\n').map((s) => s.replace(/^[•\-]\s*/, '').trim()).filter(Boolean)
        : fallback.rentalTerms,
      paymentInstructions: data.payment_instructions || fallback.paymentInstructions
    };
  }

  async function loadBookedSlots(vehicleId, fromIso, toIso) {
    const client = await getClient();
    if (!client) return [];
    const { data, error } = await client.rpc('get_vehicle_booked_slots', {
      p_vehicle_id: vehicleId,
      p_from: fromIso,
      p_to: toIso
    });
    if (error || !Array.isArray(data)) return [];
    return data;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatINR(value) {
    const num = Number(value || 0);
    return '₹' + num.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  }

  function buildWhatsAppUrl(message, numberOverride) {
    const raw = numberOverride || CONFIG.business?.whatsappNumber || '919000490096';
    const digits = String(raw).replace(/\D/g, '');
    return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
  }

  function specText(val, suffix) {
    if (val === null || val === undefined || String(val).trim() === '') return 'To be updated';
    return suffix ? `${val} ${suffix}` : String(val);
  }

  function renderGalleryMarkup(vehicle, compact) {
    const p1 = vehicle.photo_1_url;
    const p2 = vehicle.photo_2_url;
    const nameEsc = escapeHtml(`${vehicle.name} ${vehicle.variant}`);
    const alt1 = escapeHtml(vehicle.photo_1_alt || `${vehicle.name} ${vehicle.variant} — Front / Main View`);
    const alt2 = escapeHtml(vehicle.photo_2_alt || `${vehicle.name} ${vehicle.variant} — Side / Alternative View`);

    const slot1 = p1
      ? `<img src="${escapeHtml(p1)}" alt="${alt1}" loading="lazy" class="gallery-slide__img" />`
      : `<div class="gallery-placeholder">
           <span class="hud-text gallery-placeholder__eyebrow">PHOTO 01 — FRONT / MAIN VIEW</span>
           <span class="gallery-placeholder__title">${nameEsc}</span>
           <span class="hud-text gallery-placeholder__hint">Awaiting admin upload</span>
         </div>`;

    const slot2 = p2
      ? `<img src="${escapeHtml(p2)}" alt="${alt2}" loading="lazy" class="gallery-slide__img" />`
      : `<div class="gallery-placeholder">
           <span class="hud-text gallery-placeholder__eyebrow">PHOTO 02 — SIDE / ALTERNATIVE VIEW</span>
           <span class="gallery-placeholder__title">${nameEsc}</span>
           <span class="hud-text gallery-placeholder__hint">Awaiting admin upload</span>
         </div>`;

    return `
      <div class="car-gallery ${compact ? 'car-gallery--compact' : ''}" data-active-slide="0">
        <div class="car-gallery__stage">
          <div class="car-gallery__slide is-active" data-slide="0">${slot1}</div>
          <div class="car-gallery__slide" data-slide="1">${slot2}</div>
        </div>
        <div class="car-gallery__controls" role="group" aria-label="Switch ${nameEsc} photos">
          <button type="button" class="car-gallery__tab hud-text is-active" data-switch="0" aria-pressed="true">01 / FRONT</button>
          <button type="button" class="car-gallery__tab hud-text" data-switch="1" aria-pressed="false">02 / SIDE</button>
        </div>
      </div>
    `;
  }

  function bindGallerySwitchers(root) {
    (root || document).querySelectorAll('.car-gallery').forEach((gallery) => {
      if (gallery.dataset.bound === '1') return;
      gallery.dataset.bound = '1';
      const slides = gallery.querySelectorAll('.car-gallery__slide');
      const tabs = gallery.querySelectorAll('.car-gallery__tab');
      tabs.forEach((tab) => {
        tab.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const idx = tab.dataset.switch;
          gallery.dataset.activeSlide = idx;
          slides.forEach((s) => s.classList.toggle('is-active', s.dataset.slide === idx));
          tabs.forEach((t) => {
            const active = t.dataset.switch === idx;
            t.classList.toggle('is-active', active);
            t.setAttribute('aria-pressed', active ? 'true' : 'false');
          });
        });
      });
    });
  }

  window.CHAKRA_API = {
    isConfigured,
    getClient,
    invokeFunction,
    loadVehicles,
    loadVehicleBySlug,
    loadBusinessSettings,
    loadBookedSlots,
    escapeHtml,
    formatINR,
    formatDateTime,
    buildWhatsAppUrl,
    specText,
    renderGalleryMarkup,
    bindGallerySwitchers
  };
})();
