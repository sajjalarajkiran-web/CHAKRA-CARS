/* ============================================================================
   CHAKRA CARS — Home Page Fleet & Live Business Info Loader
   ============================================================================ */

(function () {
  'use strict';

  const API = window.CHAKRA_API;
  if (!API) return;

  async function renderFleet() {
    const grid = document.getElementById('fleet-grid');
    const note = document.getElementById('fleet-sync-note');
    if (!grid) return;

    grid.innerHTML = `<div class="hud-text" style="display:flex;align-items:center;gap:10px;"><span class="spinner"></span> Loading fleet...</div>`;

    const { vehicles, connected } = await API.loadVehicles();
    if (!vehicles.length) {
      grid.innerHTML = `<div class="notice-box">No vehicles are currently listed. Administrators can add vehicles in <a href="admin/" style="color:var(--gold); text-decoration:underline;">/admin</a>.</div>`;
      return;
    }

    grid.innerHTML = vehicles.map((v) => {
      const avail = v.is_available;
      const badgeClass = avail ? 'status-badge--available' : 'status-badge--unavailable';
      const badgeLabel = avail ? 'Available' : 'Temporarily Unavailable';
      const hourlyLine = v.hourly_enabled && v.hourly_price
        ? `<span class="hud-text vehicle-card__unit">${API.formatINR(v.hourly_price)} / HR</span>`
        : '';

      return `
        <article class="vehicle-card" aria-label="${API.escapeHtml(v.name)} ${API.escapeHtml(v.variant)}">
          ${API.renderGalleryMarkup(v, true)}
          <div class="vehicle-card__body">
            <div class="vehicle-card__top">
              <div>
                <h3 class="vehicle-card__title">${API.escapeHtml(v.name)}</h3>
                <p class="hud-text vehicle-card__variant">${API.escapeHtml(v.variant)}</p>
              </div>
              <div class="vehicle-card__price">
                <span class="vehicle-card__amount">${API.formatINR(v.daily_price)}</span>
                <span class="hud-text vehicle-card__unit">STARTING / DAY</span>
                ${hourlyLine}
              </div>
            </div>

            <div class="vehicle-specs-row">
              <div>
                <span class="hud-text vehicle-spec__label">FUEL</span>
                <span class="hud-text vehicle-spec__val">${API.escapeHtml(API.specText(v.fuel_type))}</span>
              </div>
              <div>
                <span class="hud-text vehicle-spec__label">TRANSMISSION</span>
                <span class="hud-text vehicle-spec__val">${API.escapeHtml(API.specText(v.transmission))}</span>
              </div>
              <div>
                <span class="hud-text vehicle-spec__label">SEATING</span>
                <span class="hud-text vehicle-spec__val">${API.escapeHtml(API.specText(v.seating_capacity, 'Seats'))}</span>
              </div>
            </div>

            <div style="display:flex; align-items:center; justify-content:space-between; gap:12px;">
              <span class="status-badge ${badgeClass}">${badgeLabel}</span>
              <span class="hud-text" style="font-size:10px;">PICKUP: ANANTAPUR</span>
            </div>

            <div class="vehicle-card__actions">
              <a href="vehicle.html?slug=${encodeURIComponent(v.slug)}" class="btn-outline" data-cursor="VIEW">View Details</a>
              <a href="book.html?vehicle=${encodeURIComponent(v.slug)}" class="btn-gold ${avail ? '' : 'is-disabled'}" ${avail ? '' : 'aria-disabled="true"'} data-cursor="BOOK">Book This Car</a>
            </div>
          </div>
        </article>
      `;
    }).join('');

    API.bindGallerySwitchers(grid);

    if (note) {
      note.textContent = connected
        ? 'LIVE FLEET SYNCED · ALL BOOKINGS REQUIRE MANUAL ADMIN APPROVAL'
        : 'OFFLINE PREVIEW MODE — CONNECT SUPABASE KEYS IN CONFIG.JS FOR LIVE BOOKINGS, PHOTOS & ADMIN SYNC';
    }
  }

  async function applyBusinessInfo() {
    const biz = await API.loadBusinessSettings();
    document.querySelectorAll('[data-biz="pickupAddress"]').forEach((el) => {
      el.textContent = biz.pickupAddress;
    });
    document.querySelectorAll('[data-biz="aboutText"]').forEach((el) => {
      el.textContent = biz.aboutText;
    });

    ['contact-phone-1', 'footer-phone-1'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.textContent = biz.phonePrimary;
        el.href = `tel:+91${biz.phonePrimary.replace(/\D/g, '')}`;
      }
    });
    ['contact-phone-2', 'footer-phone-2'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.textContent = biz.phoneSecondary;
        el.href = `tel:+91${biz.phoneSecondary.replace(/\D/g, '')}`;
      }
    });

    const waUrl = API.buildWhatsAppUrl(`Hello ${biz.name}, I would like to enquire about self-drive car rentals in ${biz.city}.`, biz.whatsappNumber);
    ['contact-whatsapp', 'footer-whatsapp'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.href = waUrl;
    });

    ['contact-maps', 'footer-maps'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && biz.googleMapsUrl) el.href = biz.googleMapsUrl;
    });

    const termsList = document.getElementById('rental-terms-list');
    if (termsList && Array.isArray(biz.rentalTerms) && biz.rentalTerms.length) {
      termsList.innerHTML = biz.rentalTerms.map((t) => `<li>— ${API.escapeHtml(t)}</li>`).join('');
    }
  }

  function init() {
    renderFleet();
    applyBusinessInfo();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
