/* ============================================================================
   CHAKRA CARS — Main Scrollytelling & Interaction Engine
   Plain vanilla JavaScript — zero frameworks, zero dependencies.
   ============================================================================ */

(function () {
  'use strict';

  const CONFIG = window.CHAKRA_CONFIG;
  if (!CONFIG) return;

  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FINE_POINTER = window.matchMedia('(pointer: fine)').matches;

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const padNum = (n, digits) => String(n).padStart(digits, '0');

  /* Apply configurable section heights to CSS custom properties */
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--hero-height', CONFIG.sections.heroHeight);
  rootStyle.setProperty('--dismantle-height', CONFIG.sections.dismantleHeight);

  /* Determine whether to serve -mobile frame sets (< 768px) */
  const isMobileViewport = () => window.innerWidth < CONFIG.mobileBreakpoint;

  function buildFrameUrl(seqConfig, indexOneBased, useMobile) {
    const base = useMobile ? seqConfig.mobilePath : seqConfig.desktopPath;
    return base + seqConfig.prefix + padNum(indexOneBased, seqConfig.digits) + seqConfig.extension;
  }

  /* ==========================================================================
     1. REDUCED MOTION PATH (no pinning, static key frames with simple captions)
     ========================================================================== */
  function initReducedMotion() {
    document.body.classList.remove('is-loading');
    const preloader = document.getElementById('preloader');
    if (preloader) preloader.remove();

    const useMobile = isMobileViewport();

    // Hero static frames at 0%, 35%, 65%, 100%
    const heroBox = document.getElementById('hero-reduced');
    const heroCaptions = [
      { title: 'WELCOME TO CHAKRA CARS', sub: 'Your Journey, Your Freedom.' },
      { title: 'Self-drive freedom across Anantapur.', sub: '' },
      { title: 'Ready whenever your road calls.', sub: '' },
      { title: 'Pick up & drive.', sub: 'SARADANAGAR, ANANTAPUR · 24/7 SERVICES' }
    ];
    CONFIG.heroChapters.forEach((ch, idx) => {
      const frameIdx = clamp(Math.round(ch.reducedFrame * (CONFIG.frames.hero.count - 1)) + 1, 1, CONFIG.frames.hero.count);
      const fig = document.createElement('figure');
      fig.className = 'reduced-frame';
      const img = document.createElement('img');
      img.src = buildFrameUrl(CONFIG.frames.hero, frameIdx, useMobile);
      img.alt = 'CHAKRA CARS GT-E — ' + heroCaptions[idx].title;
      img.loading = idx === 0 ? 'eager' : 'lazy';
      const cap = document.createElement('figcaption');
      cap.style.textAlign = 'center';
      const h = document.createElement(idx === 0 ? 'h1' : 'h2');
      h.className = idx === 0 || idx === 3 ? 'display-title' : 'display-heading';
      h.textContent = heroCaptions[idx].title;
      cap.appendChild(h);
      if (heroCaptions[idx].sub) {
        const p = document.createElement('p');
        p.className = idx === 3 ? 'hud-text' : 'body-copy';
        p.style.margin = '14px auto 0';
        p.textContent = heroCaptions[idx].sub;
        cap.appendChild(p);
      }
      fig.appendChild(cap);
      fig.appendChild(img);
      heroBox.appendChild(fig);
    });

    // Dismantle static frames: first + last
    const disBox = document.getElementById('dismantle-reduced');
    [1, CONFIG.frames.dismantle.count].forEach((frameIdx, i) => {
      const fig = document.createElement('figure');
      fig.className = 'reduced-frame';
      const img = document.createElement('img');
      img.src = buildFrameUrl(CONFIG.frames.dismantle, frameIdx, useMobile);
      img.alt = i === 0 ? 'CHAKRA CARS fully assembled vehicle' : 'CHAKRA CARS exploded engineering architecture';
      img.loading = 'lazy';
      fig.appendChild(img);
      disBox.appendChild(fig);
    });

    buildDismantleCallouts();
    buildLineupAccordion();
    initNavBehavior();
    initReserveButton();
  }

  /* ==========================================================================
     2. FILM GRAIN OVERLAY (offscreen noise tile shifted ~8fps)
     ========================================================================== */
  function initFilmGrain() {
    const canvas = document.getElementById('grain-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const tileSize = 128;
    const tile = document.createElement('canvas');
    tile.width = tileSize;
    tile.height = tileSize;
    const tCtx = tile.getContext('2d');
    const imgData = tCtx.createImageData(tileSize, tileSize);
    const data = imgData.data;

    for (let i = 0; i < data.length; i += 4) {
      const v = Math.random() * 255;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
    tCtx.putImageData(imgData, 0, 0);

    function resize() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });

    let pattern = ctx.createPattern(tile, 'repeat');
    let lastShift = 0;
    let offsetX = 0;
    let offsetY = 0;

    return function renderGrain(now) {
      if (now - lastShift < 125) return; // ~8fps shift
      lastShift = now;
      offsetX = Math.floor(Math.random() * tileSize);
      offsetY = Math.floor(Math.random() * tileSize);
      if (!pattern) pattern = ctx.createPattern(tile, 'repeat');
      ctx.save();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.translate(-offsetX, -offsetY);
      ctx.fillStyle = pattern;
      ctx.fillRect(offsetX, offsetY, canvas.width + tileSize, canvas.height + tileSize);
      ctx.restore();
    };
  }

  /* ==========================================================================
     3. FRAME SEQUENCE CONTROLLER (preloading, decoding, nearest fallback, draw)
     ========================================================================== */
  function createSequence(canvasId, seqConfig) {
    const canvas = document.getElementById(canvasId);
    const ctx = canvas.getContext('2d', { alpha: false });
    const count = seqConfig.count;
    const useMobile = isMobileViewport();

    const images = new Array(count).fill(null);
    const loaded = new Array(count).fill(false);
    let currentFloat = 0;
    let lastDrawnIndex = -1;
    let viewW = 0;
    let viewH = 0;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, CONFIG.scrub.maxDpr);
      viewW = Math.max(1, Math.round(rect.width));
      viewH = Math.max(1, Math.round(rect.height));
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      lastDrawnIndex = -1; // Force redraw
    }

    function findNearestLoaded(targetIdx) {
      if (loaded[targetIdx]) return targetIdx;
      for (let d = 1; d < count; d++) {
        if (targetIdx - d >= 0 && loaded[targetIdx - d]) return targetIdx - d;
        if (targetIdx + d < count && loaded[targetIdx + d]) return targetIdx + d;
      }
      return -1;
    }

    function drawIndex(idx) {
      const drawIdx = findNearestLoaded(idx);
      if (drawIdx === -1) return false;
      const img = images[drawIdx];
      if (!img || !img.naturalWidth) return false;

      // Clear to solid --asphalt
      ctx.fillStyle = '#07080A';
      ctx.fillRect(0, 0, viewW, viewH);

      const imgRatio = img.naturalWidth / img.naturalHeight;
      const viewRatio = viewW / viewH;
      const isPortrait = viewH > viewW;

      let dw, dh, dx, dy;
      if (isPortrait) {
        // Contain-fit vertically centered on --asphalt so the car is never cropped
        if (viewRatio > imgRatio) {
          dh = viewH;
          dw = dh * imgRatio;
        } else {
          dw = viewW;
          dh = dw / imgRatio;
        }
        dx = (viewW - dw) * 0.5;
        dy = (viewH - dh) * 0.5;
      } else {
        // Cover-fit on landscape screens
        if (viewRatio > imgRatio) {
          dw = viewW;
          dh = dw / imgRatio;
        } else {
          dh = viewH;
          dw = dh * imgRatio;
        }
        dx = (viewW - dw) * 0.5;
        dy = (viewH - dh) * 0.5;
      }

      ctx.drawImage(img, dx, dy, dw, dh);
      return true;
    }

    function loadSingleFrame(idxZeroBased) {
      return new Promise((resolve) => {
        if (images[idxZeroBased]) {
          resolve();
          return;
        }
        const img = new Image();
        img.decoding = 'async';
        const url = buildFrameUrl(seqConfig, idxZeroBased + 1, useMobile);
        img.src = url;
        images[idxZeroBased] = img;

        const finish = () => {
          loaded[idxZeroBased] = true;
          if (lastDrawnIndex === -1 && idxZeroBased === 0) {
            drawIndex(0);
            lastDrawnIndex = 0;
          }
          resolve();
        };

        if (typeof img.decode === 'function') {
          img.decode().then(finish).catch(() => {
            if (img.complete && img.naturalWidth) finish();
            else {
              img.addEventListener('load', finish, { once: true });
              img.addEventListener('error', () => resolve(), { once: true });
            }
          });
        } else {
          img.addEventListener('load', finish, { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
        }
      });
    }

    async function loadRange(startIdx, endIdx, concurrency, onProgress) {
      let next = startIdx;
      let done = 0;
      const total = endIdx - startIdx;

      async function worker() {
        while (next < endIdx) {
          const idx = next++;
          await loadSingleFrame(idx);
          done++;
          if (onProgress) onProgress(done, total);
        }
      }

      const workers = [];
      for (let i = 0; i < concurrency; i++) workers.push(worker());
      await Promise.all(workers);
    }

    function updateToProgress(progress, forceDraw) {
      const target = progress * (count - 1);
      currentFloat += (target - currentFloat) * CONFIG.scrub.lerp;
      if (Math.abs(target - currentFloat) < 0.01) currentFloat = target;

      const rounded = clamp(Math.round(currentFloat), 0, count - 1);
      if (rounded !== lastDrawnIndex || forceDraw) {
        if (drawIndex(rounded)) {
          lastDrawnIndex = rounded;
        }
      }
    }

    resize();
    return { canvas, resize, loadRange, updateToProgress, count };
  }

  /* ==========================================================================
     4. HERO CHAPTERS & TELEMETRY
     ========================================================================== */
  function createHeroController() {
    const chapterEls = Array.from(document.querySelectorAll('.hero-chapter'));
    const hudChapter = document.getElementById('hud-chapter');
    const hudSpeed = document.getElementById('hud-speed');
    const hudDistance = document.getElementById('hud-distance');
    const progressFill = document.getElementById('hero-progress');
    const canvasEl = document.getElementById('hero-canvas');

    let lastChapterIdx = -1;

    return function updateHero(progress) {
      // Bottom 1px xenon progress bar
      progressFill.style.transform = `scaleX(${progress.toFixed(4)})`;

      // Canvas fades to solid black over last 5%
      const fadeStart = CONFIG.scrub.heroFadeStart;
      if (progress >= fadeStart) {
        const t = clamp((progress - fadeStart) / (1 - fadeStart), 0, 1);
        canvasEl.style.opacity = String(1 - t);
      } else {
        canvasEl.style.opacity = '1';
      }

      // Telemetry HUD
      const speed = Math.round(progress * CONFIG.heroTelemetry.speedMax);
      const dist = (progress * CONFIG.heroTelemetry.distanceMax).toFixed(1);
      hudSpeed.textContent = padNum(speed, 3);
      hudDistance.textContent = dist;

      // Active chapter indicator + opacity + line reveals
      let activeIdx = 0;
      CONFIG.heroChapters.forEach((ch, idx) => {
        const el = chapterEls[idx];
        if (!el) return;
        const [start, end] = ch.range;
        let alpha = 0;

        if (idx === 0) {
          if (progress <= ch.fadeOutStart) alpha = 1;
          else if (progress < end) alpha = 1 - (progress - ch.fadeOutStart) / (end - ch.fadeOutStart);
        } else if (idx === CONFIG.heroChapters.length - 1) {
          if (progress >= start && progress <= ch.fadeInEnd) {
            alpha = (progress - start) / (ch.fadeInEnd - start);
          } else if (progress > ch.fadeInEnd && progress <= ch.fadeOutStart) {
            alpha = 1;
          } else if (progress > ch.fadeOutStart) {
            alpha = clamp(1 - (progress - ch.fadeOutStart) / (1 - ch.fadeOutStart), 0, 1);
          }
        } else {
          if (progress >= start && progress < ch.fadeInEnd) {
            alpha = (progress - start) / (ch.fadeInEnd - start);
          } else if (progress >= ch.fadeInEnd && progress <= ch.fadeOutStart) {
            alpha = 1;
          } else if (progress > ch.fadeOutStart && progress < end) {
            alpha = 1 - (progress - ch.fadeOutStart) / (end - ch.fadeOutStart);
          }
        }

        alpha = clamp(alpha, 0, 1);
        // Chapter 01 stays interactive for the Explore Our Cars button
      el.style.opacity = alpha.toFixed(3);
        const visible = alpha > 0.08;
        el.classList.toggle('is-revealed', visible);
        if (el.classList.contains('hero-chapter--finale') || el.classList.contains('hero-chapter--opening')) {
          el.classList.toggle('is-inert', alpha < 0.25);
          el.style.pointerEvents = alpha >= 0.25 ? 'auto' : 'none';
        }

        if (progress >= start - 0.05) activeIdx = idx;
      });

      if (activeIdx !== lastChapterIdx) {
        lastChapterIdx = activeIdx;
        hudChapter.textContent = `${padNum(activeIdx + 1, 2)}/04`;
      }
    };
  }

  /* ==========================================================================
     5. SECTION 2 — STATEMENT WORD-BY-WORD SCROLL REVEAL
     ========================================================================== */
  function createStatementController() {
    const el = document.getElementById('statement-text');
    const section = document.getElementById('statement');
    if (!el || !section) return () => {};

    const words = el.textContent.trim().split(/\s+/);
    el.textContent = '';
    const spans = words.map((word, idx) => {
      const span = document.createElement('span');
      span.className = 'statement-word';
      span.textContent = word;
      el.appendChild(span);
      if (idx < words.length - 1) el.appendChild(document.createTextNode(' '));
      return span;
    });

    return function updateStatement() {
      const rect = section.getBoundingClientRect();
      const vh = window.innerHeight;
      // Progress from entering viewport (top at 85% vh) to centered (top at 10% vh)
      const p = clamp((vh * 0.85 - rect.top) / (vh * 0.78), 0, 1);
      const count = spans.length;
      spans.forEach((span, i) => {
        const wStart = (i / count) * 0.78;
        const wEnd = wStart + 0.22;
        const t = clamp((p - wStart) / (wEnd - wStart), 0, 1);
        span.style.opacity = (0.15 + t * 0.85).toFixed(3);
      });
    };
  }

  /* ==========================================================================
     6. SECTION 3 — DISMANTLE CALLOUTS (hairlines + xenon dots + labels)
     ========================================================================== */
  let calloutEls = [];

  function buildDismantleCallouts() {
    const container = document.getElementById('dismantle-callouts');
    if (!container) return;
    container.innerHTML = '';
    calloutEls = [];

    const svgNS = 'http://www.w3.org/2000/svg';

    CONFIG.dismantle.callouts.forEach((item) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'callout-item';
      wrapper.dataset.calloutId = item.id;

      // SVG 1px hairline connector from dot to label edge
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('class', 'dismantle-svg');
      svg.setAttribute('viewBox', '0 0 100 100');
      svg.setAttribute('preserveAspectRatio', 'none');

      const poly = document.createElementNS(svgNS, 'polyline');
      const barEndX = item.align === 'left'
        ? item.labelX + 16
        : item.labelX - 16;
      // Blueprint underscore polyline: label edge -> under-label anchor -> diagonal to component dot
      const points = `${item.labelX},${item.labelY} ${barEndX},${item.labelY} ${item.dotX},${item.dotY}`;
      poly.setAttribute('points', points);
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', 'rgba(237, 234, 228, 0.34)');
      poly.setAttribute('stroke-width', '1');
      poly.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.appendChild(poly);
      wrapper.appendChild(svg);

      // Small xenon dot on component
      const dot = document.createElement('span');
      dot.className = 'callout-dot';
      dot.style.left = `${item.dotX}%`;
      dot.style.top = `${item.dotY}%`;
      wrapper.appendChild(dot);

      // Mono label + one line of Inter body text
      const card = document.createElement('div');
      card.className = 'callout-card' + (item.align === 'right' ? ' callout-card--right' : '');
      card.style.left = `${item.labelX}%`;
      card.style.top = `${item.labelY}%`;

      const lbl = document.createElement('div');
      lbl.className = 'hud-text callout-card__label';
      lbl.textContent = item.label;

      const txt = document.createElement('div');
      txt.className = 'callout-card__text';
      txt.textContent = item.text;

      card.appendChild(lbl);
      card.appendChild(txt);
      wrapper.appendChild(card);

      container.appendChild(wrapper);
      calloutEls.push(wrapper);
    });
  }

  function updateDismantleCallouts(progress) {
    const progressFill = document.getElementById('dismantle-progress');
    if (progressFill) progressFill.style.transform = `scaleX(${progress.toFixed(4)})`;

    if (REDUCED_MOTION) return;
    const { revealStart, stagger, fadeWindow } = CONFIG.dismantle;
    calloutEls.forEach((el, idx) => {
      const start = revealStart + idx * stagger;
      const alpha = clamp((progress - start) / fadeWindow, 0, 1);
      el.style.opacity = alpha.toFixed(3);
    });
  }

  /* ==========================================================================
     7. SECTION 4 — LINEUP ACCORDION (hover desktop / tap mobile / arrows)
     ========================================================================== */
  let openSlideById = () => {};

  function buildLineupAccordion() {
    const accordion = document.getElementById('lineup-accordion');
    if (!accordion) return;
    accordion.innerHTML = '';

    const slides = [];
    let activeIndex = 0;
    let hoverTimer = null;

    function setActive(index) {
      if (index < 0 || index >= slides.length || index === activeIndex) return;
      activeIndex = index;
      slides.forEach((s, i) => {
        const isOpen = i === index;
        s.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        s.dataset.cursor = isOpen ? 'CONFIGURE' : 'OPEN';
        // Manage tabindex for inner controls so closed slides stay clean for keyboard users
        s.querySelectorAll('.swatch, .lineup-configure-link').forEach((ctrl) => {
          ctrl.setAttribute('tabindex', isOpen ? '0' : '-1');
        });
      });
    }

    CONFIG.lineup.forEach((model, idx) => {
      const isDefault = idx === 0;
      const slide = document.createElement('div');
      slide.className = 'lineup-slide';
      slide.id = `model-${model.id}`;
      slide.setAttribute('role', 'button');
      slide.setAttribute('tabindex', '0');
      slide.setAttribute('aria-expanded', isDefault ? 'true' : 'false');
      slide.setAttribute('aria-label', `${model.number} ${model.name} — ${model.tagline}`);
      slide.dataset.cursor = isDefault ? 'CONFIGURE' : 'OPEN';

      // Car media background
      const media = document.createElement('div');
      media.className = 'lineup-media';
      const img = document.createElement('img');
      img.className = 'lineup-img';
      img.src = model.image;
      img.alt = model.alt;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.style.setProperty('--crop-pos', model.cropPosition || '86% 62%');
      img.addEventListener('error', () => {
        if (img.dataset.fallbackApplied) return;
        img.dataset.fallbackApplied = '1';
        img.src = model.fallbackImage;
      });
      media.appendChild(img);
      slide.appendChild(media);

      // Shared 72% floor hairline
      const floor = document.createElement('div');
      floor.className = 'lineup-floor';
      floor.setAttribute('aria-hidden', 'true');
      slide.appendChild(floor);

      // Closed vertical rail
      const rail = document.createElement('div');
      rail.className = 'lineup-rail';
      rail.setAttribute('aria-hidden', 'true');
      rail.innerHTML = `<span class="hud-text lineup-rail__num">${model.number}</span><span class="hud-text lineup-rail__name">${model.name}</span>`;
      slide.appendChild(rail);

      // Open slide content
      const content = document.createElement('div');
      content.className = 'lineup-content';

      const top = document.createElement('div');
      top.className = 'lineup-content__top';
      top.innerHTML = `
        <h3 class="lineup-model-title lineup-stagger">${model.name}</h3>
        <span class="hud-text lineup-model-num">${model.number}</span>
      `;

      const bottom = document.createElement('div');
      bottom.className = 'lineup-content__bottom';

      const tagline = document.createElement('p');
      tagline.className = 'body-copy lineup-tagline lineup-stagger';
      tagline.textContent = model.tagline;

      const specs = document.createElement('div');
      specs.className = 'lineup-specs lineup-stagger';
      model.specs.forEach((sp) => {
        const cell = document.createElement('div');
        cell.innerHTML = `
          <span class="hud-text lineup-spec__label">${sp.label}</span>
          <span class="hud-text lineup-spec__value">${sp.value}</span>
        `;
        specs.appendChild(cell);
      });

      const actions = document.createElement('div');
      actions.className = 'lineup-actions lineup-stagger';

      const swatchRow = document.createElement('div');
      swatchRow.className = 'lineup-swatches';
      swatchRow.setAttribute('role', 'group');
      swatchRow.setAttribute('aria-label', `${model.name} paint finish`);

      model.swatches.forEach((sw, sIdx) => {
        const swBtn = document.createElement('button');
        swBtn.type = 'button';
        swBtn.className = 'swatch';
        swBtn.style.setProperty('--swatch-hex', sw.hex);
        swBtn.setAttribute('aria-label', sw.name);
        swBtn.setAttribute('aria-pressed', sIdx === 0 ? 'true' : 'false');
        swBtn.setAttribute('tabindex', isDefault ? '0' : '-1');
        swBtn.dataset.cursor = 'VIEW';
        swBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          swatchRow.querySelectorAll('.swatch').forEach((b) => b.setAttribute('aria-pressed', 'false'));
          swBtn.setAttribute('aria-pressed', 'true');
        });
        swatchRow.appendChild(swBtn);
      });

      const cfgLink = document.createElement('a');
      cfgLink.href = '#reserve';
      cfgLink.className = 'text-link hud-text lineup-configure-link';
      cfgLink.setAttribute('tabindex', isDefault ? '0' : '-1');
      cfgLink.dataset.cursor = 'CONFIGURE';
      cfgLink.innerHTML = 'Configure <span aria-hidden="true">→</span>';
      cfgLink.addEventListener('click', (e) => e.stopPropagation());

      actions.appendChild(swatchRow);
      actions.appendChild(cfgLink);

      bottom.appendChild(tagline);
      bottom.appendChild(specs);
      bottom.appendChild(actions);

      content.appendChild(top);
      content.appendChild(bottom);
      slide.appendChild(content);

      // Hover (desktop only, debounced 80ms)
      slide.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'mouse' || isMobileViewport()) return;
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => setActive(idx), CONFIG.scrub.hoverDebounceMs);
      });
      slide.addEventListener('pointerleave', () => {
        clearTimeout(hoverTimer);
      });

      // Click / Tap
      slide.addEventListener('click', () => setActive(idx));

      // Focus activates slide
      slide.addEventListener('focus', () => setActive(idx));

      // Arrow key navigation
      slide.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          const next = (idx + 1) % slides.length;
          slides[next].focus();
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          const prev = (idx - 1 + slides.length) % slides.length;
          slides[prev].focus();
        } else if (e.key === 'Enter' || e.key === ' ') {
          if (e.target === slide) {
            e.preventDefault();
            setActive(idx);
          }
        }
      });

      accordion.appendChild(slide);
      slides.push(slide);
    });

    // Expose model switcher for footer jump links
    openSlideById = (id) => {
      const idx = CONFIG.lineup.findIndex((m) => m.id === id);
      if (idx !== -1) setActive(idx);
    };

    document.querySelectorAll('[data-model-jump]').forEach((link) => {
      link.addEventListener('click', () => {
        openSlideById(link.dataset.modelJump);
      });
    });

    // Stagger entrance reveal when scrolled into view
    if (REDUCED_MOTION) {
      accordion.classList.add('is-entered', 'is-ready');
    } else {
      const io = new IntersectionObserver((entries, obs) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            accordion.classList.add('is-entered');
            setTimeout(() => accordion.classList.add('is-ready'), 1000);
            obs.disconnect();
          }
        });
      }, { threshold: 0.15 });
      io.observe(accordion);
    }
  }

  /* ==========================================================================
     8. SECTION REVEAL OBSERVER (non-pinned headlines)
     ========================================================================== */
  function initRevealObserver() {
    const targets = document.querySelectorAll('[data-reveal]');
    if (!targets.length) return;
    if (REDUCED_MOTION) {
      targets.forEach((el) => el.classList.add('reveal-visible'));
      return;
    }
    const io = new IntersectionObserver((entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('reveal-visible');
          obs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.2 });
    targets.forEach((el) => io.observe(el));
  }

  /* ==========================================================================
     9. NAV HIDE ON SCROLL DOWN / SHOW ON SCROLL UP
     ========================================================================== */
  function initNavBehavior() {
    const nav = document.getElementById('site-nav');
    if (!nav) return;
    let lastY = window.scrollY;
    window.addEventListener('scroll', () => {
      const y = window.scrollY;
      if (y > 90 && y > lastY + 4) {
        nav.classList.add('is-hidden');
      } else if (y < lastY - 4 || y <= 40) {
        nav.classList.remove('is-hidden');
      }
      lastY = y;
    }, { passive: true });
  }

  /* ==========================================================================
     10. CUSTOM HEADLIGHT CURSOR (desktop pointer: fine only)
     ========================================================================== */
  function initCursor() {
    if (!FINE_POINTER || REDUCED_MOTION) return () => {};
    const cursor = document.getElementById('custom-cursor');
    const labelEl = cursor.querySelector('.cursor__label');

    let targetX = -100;
    let targetY = -100;
    let curX = -100;
    let curY = -100;
    let pressTimer = null;

    document.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      targetX = e.clientX;
      targetY = e.clientY;
      cursor.classList.remove('is-hidden');

      const interactive = e.target.closest('[data-cursor], a, button, [role="button"]');
      if (interactive) {
        const txt = interactive.dataset.cursor || 'VIEW';
        labelEl.textContent = txt;
        cursor.classList.add('is-bar');
      } else {
        cursor.classList.remove('is-bar');
      }
    }, { passive: true });

    document.addEventListener('pointerleave', () => {
      cursor.classList.add('is-hidden');
    });

    document.addEventListener('mousedown', () => {
      cursor.classList.add('is-pressed');
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => cursor.classList.remove('is-pressed'), 120);
    });

    return function updateCursor() {
      curX = lerp(curX, targetX, CONFIG.scrub.cursorLerp);
      curY = lerp(curY, targetY, CONFIG.scrub.cursorLerp);
      cursor.style.transform = `translate3d(${curX.toFixed(2)}px, ${curY.toFixed(2)}px, 0)`;
    };
  }

  /* ==========================================================================
     11. RESERVE INTERACTION
     ========================================================================== */
  function initReserveButton() {
    const btn = document.getElementById('reserve-btn');
    const status = document.getElementById('reserve-status');
    if (!btn || !status) return;
    btn.addEventListener('click', () => {
      status.textContent = 'REQUEST LOGGED — PRIORITY SLOT #0142 (FICTIONAL DEMO)';
    });
  }

  /* ==========================================================================
     12. WRAPPER PROGRESS HELPER
     ========================================================================== */
  function getWrapperProgress(el) {
    const span = el.offsetHeight - window.innerHeight;
    if (span <= 0) return 0;
    return clamp(-el.getBoundingClientRect().top / span, 0, 1);
  }

  /* ==========================================================================
     13. BOOTSTRAP & SINGLE rAF LOOP
     ========================================================================== */
  function init() {
    if (REDUCED_MOTION) {
      initReducedMotion();
      return;
    }

    document.body.classList.add('is-loading');

    const preloader = document.getElementById('preloader');
    const preloaderLine = document.getElementById('preloader-line');
    const preloaderPct = document.getElementById('preloader-pct');

    const heroWrapper = document.getElementById('hero');
    const dismantleWrapper = document.getElementById('dismantle');

    const heroSeq = createSequence('hero-canvas', CONFIG.frames.hero);
    const dismantleSeq = createSequence('dismantle-canvas', CONFIG.frames.dismantle);

    const updateHero = createHeroController();
    const updateStatement = createStatementController();
    const updateCursor = initCursor();
    const renderGrain = initFilmGrain();

    buildDismantleCallouts();
    buildLineupAccordion();
    initRevealObserver();
    initNavBehavior();
    initReserveButton();

    let forceResizeRedraw = false;
    window.addEventListener('resize', () => {
      heroSeq.resize();
      dismantleSeq.resize();
      forceResizeRedraw = true;
    }, { passive: true });

    // Single requestAnimationFrame loop driving everything smoothly at 60fps
    function tick(now) {
      const heroP = getWrapperProgress(heroWrapper);
      const disP = getWrapperProgress(dismantleWrapper);

      heroSeq.updateToProgress(heroP, forceResizeRedraw);
      dismantleSeq.updateToProgress(disP, forceResizeRedraw);
      forceResizeRedraw = false;

      updateHero(heroP);
      updateStatement();
      updateDismantleCallouts(disP);
      updateCursor();
      if (renderGrain) renderGrain(now);

      requestAnimationFrame(tick);
    }

    // Load hero frames 1–40 first, then reveal page & continue loading in background
    const initialCount = Math.min(CONFIG.frames.hero.preloadInitial, CONFIG.frames.hero.count);
    heroSeq.loadRange(0, initialCount, 6, (done, total) => {
      const ratio = done / total;
      const pct = Math.round(ratio * 100);
      preloaderLine.style.transform = `scaleX(${ratio.toFixed(4)})`;
      preloaderPct.textContent = padNum(pct, 3);
    }).then(() => {
      // Reveal page smoothly
      preloaderLine.style.transform = 'scaleX(1)';
      preloaderPct.textContent = '100';
      preloader.classList.add('is-bright');

      setTimeout(() => {
        preloader.classList.add('is-done');
        document.body.classList.remove('is-loading');
        requestAnimationFrame(tick);
        setTimeout(() => preloader.remove(), 750);
      }, 220);

      // Background preload: remaining hero frames, then dismantle frames
      heroSeq.loadRange(initialCount, CONFIG.frames.hero.count, 4).then(() => {
        dismantleSeq.loadRange(0, CONFIG.frames.dismantle.count, 4);
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
