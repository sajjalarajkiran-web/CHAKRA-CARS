/* ============================================================================
   CHAKRA CARS — Central Configuration
   Tune frame counts, paths, section heights, chapter ranges, HUD metrics,
   dismantle callout coordinates, and lineup model data here.
   ============================================================================ */

window.CHAKRA_CONFIG = {
  brand: 'CHAKRA CARS',

  /* Responsive breakpoint where -mobile frame sets and mobile accordion activate */
  mobileBreakpoint: 768,

  /* Scroll-scrubbing physics & rendering */
  scrub: {
    lerp: 0.15,          // Smoothing factor toward target frame each rAF tick
    maxDpr: 2,           // Cap canvas devicePixelRatio for 60fps performance
    heroFadeStart: 0.95, // Hero canvas fades to solid --asphalt over last 5%
    cursorLerp: 0.18,    // Custom headlight cursor smoothing
    hoverDebounceMs: 80  // Hover debounce on lineup slides
  },

  /* Section heights (CSS lengths; used on scroll wrappers and panels) */
  sections: {
    heroHeight: '600vh',
    statementHeight: '100vh',
    dismantleHeight: '350vh',
    lineupHeight: '100vh',
    reserveHeight: '100vh'
  },

  /* Frame sequence definitions (1-indexed: frame_0001.webp … frame_NNNN.webp) */
  frames: {
    hero: {
      desktopPath: 'assets/frames/hero/',
      mobilePath: 'assets/frames/hero-mobile/',
      prefix: 'frame_',
      extension: '.webp',
      digits: 4,
      count: 306,          // clip1 (192) + clip2 (19, skipped join dup) + clip3 (95, skipped join dup)
      preloadInitial: 40   // Reveal page once frames 1–40 are ready
    },
    dismantle: {
      desktopPath: 'assets/frames/dismantle/',
      mobilePath: 'assets/frames/dismantle-mobile/',
      prefix: 'frame_',
      extension: '.webp',
      digits: 4,
      count: 96
    }
  },

  /* Section 1 — Hero story chapters (scroll progress 0.0 -> 1.0) */
  heroChapters: [
    {
      id: 'hero-ch-1',
      index: '01',
      range: [0.00, 0.12],
      fadeInEnd: 0.02,
      fadeOutStart: 0.09,
      reducedFrame: 0.00,
      isTitle: true
    },
    {
      id: 'hero-ch-2',
      index: '02',
      range: [0.22, 0.40],
      fadeInEnd: 0.27,
      fadeOutStart: 0.35,
      reducedFrame: 0.35
    },
    {
      id: 'hero-ch-3',
      index: '03',
      range: [0.50, 0.68],
      fadeInEnd: 0.55,
      fadeOutStart: 0.63,
      reducedFrame: 0.65
    },
    {
      id: 'hero-ch-4',
      index: '04',
      range: [0.80, 1.00],
      fadeInEnd: 0.85,
      fadeOutStart: 0.96, // Stay crisp almost to end before handing off
      reducedFrame: 1.00
    }
  ],

  /* Hero left-edge telemetry tied to scroll progress 0 -> 1 */
  heroTelemetry: {
    speedMax: 118,   // KM/H
    distanceMax: 4.2 // KM
  },

  /* Section 3 — Dismantle callouts (percentage coords relative to stage) */
  dismantle: {
    revealStart: 0.70,   // Begin fading callouts in after 70% progress
    stagger: 0.055,      // Progress offset between each callout
    fadeWindow: 0.08,    // Progress span for each callout to reach full opacity
    callouts: [
      {
        id: 'body',
        label: 'BODY',
        text: 'Carbon composite monocoque',
        dotX: 47,
        dotY: 28,
        labelX: 6,
        labelY: 27,
        align: 'left'
      },
      {
        id: 'light',
        label: 'LIGHT',
        text: 'Single-line LED signature',
        dotX: 76,
        dotY: 57,
        labelX: 94,
        labelY: 36,
        align: 'right'
      },
      {
        id: 'battery',
        label: 'BATTERY',
        text: '110 kWh structural pack',
        dotX: 46,
        dotY: 75,
        labelX: 6,
        labelY: 80,
        align: 'left'
      },
      {
        id: 'drive',
        label: 'DRIVE',
        text: 'Dual axial-flux motors, 680 kW',
        dotX: 64,
        dotY: 73,
        labelX: 94,
        labelY: 81,
        align: 'right'
      }
    ]
  },

  /* Section 4 — Lineup models (flat colours, no gradients) */
  lineup: [
    {
      id: 'gt-e',
      number: '01',
      name: 'GT-E',
      tagline: 'The grand tourer.',
      image: 'assets/cars/gt-e.webp',
      fallbackImage: 'assets/frames/dismantle/frame_0001.webp',
      alt: 'CHAKRA CARS GT-E matte graphite grand tourer coupe in side profile facing right',
      cropPosition: '82% 53%', // Focuses closed slide tightly on the front light bar
      specs: [
        { label: 'RANGE', value: '640 KM' },
        { label: '0–100 KM/H', value: '3.1 S' },
        { label: 'POWER', value: '680 KW' }
      ],
      swatches: [
        { name: 'Matte Graphite', hex: '#2B2E33' },
        { name: 'Obsidian', hex: '#111214' },
        { name: 'Bone White', hex: '#EDEAE4' },
        { name: 'Midnight Blue', hex: '#192638' }
      ]
    },
    {
      id: 's',
      number: '02',
      name: 'S',
      tagline: 'Four doors, no compromise.',
      image: 'assets/cars/s.webp',
      fallbackImage: 'assets/frames/dismantle/frame_0001.webp',
      alt: 'CHAKRA CARS S satin bone white four-door electric sport sedan in side profile facing right',
      cropPosition: '82% 53%',
      specs: [
        { label: 'RANGE', value: '600 KM' },
        { label: '0–100 KM/H', value: '3.6 S' },
        { label: 'POWER', value: '520 KW' }
      ],
      swatches: [
        { name: 'Satin Bone', hex: '#EDEAE4' },
        { name: 'Graphite', hex: '#2E3238' },
        { name: 'Storm Grey', hex: '#5A6069' },
        { name: 'Deep Slate', hex: '#161A20' }
      ]
    },
    {
      id: 'x',
      number: '03',
      name: 'X',
      tagline: 'Higher, never heavier.',
      image: 'assets/cars/x.webp',
      fallbackImage: 'assets/frames/dismantle/frame_0001.webp',
      alt: 'CHAKRA CARS X midnight blue electric coupe SUV in side profile facing right',
      cropPosition: '82% 48%',
      specs: [
        { label: 'RANGE', value: '560 KM' },
        { label: '0–100 KM/H', value: '4.2 S' },
        { label: 'POWER', value: '480 KW' }
      ],
      swatches: [
        { name: 'Midnight Blue', hex: '#1A2B42' },
        { name: 'Forest Carbon', hex: '#233026' },
        { name: 'Satin Graphite', hex: '#2D3035' },
        { name: 'Bone White', hex: '#EDEAE4' }
      ]
    },
    {
      id: 'r',
      number: '04',
      name: 'R',
      tagline: 'Built for the track.',
      image: 'assets/cars/r.webp',
      fallbackImage: 'assets/frames/dismantle/frame_0001.webp',
      alt: 'CHAKRA CARS R satin black two-seat track coupe with fixed rear wing and red accents facing right',
      cropPosition: '82% 58%',
      specs: [
        { label: 'RANGE', value: '420 KM' },
        { label: '0–100 KM/H', value: '2.4 S' },
        { label: 'POWER', value: '900 KW' }
      ],
      swatches: [
        { name: 'Satin Black', hex: '#141518' },
        { name: 'Taillight Red', hex: '#E1251B' },
        { name: 'Raw Titanium', hex: '#696D73' },
        { name: 'Bone White', hex: '#EDEAE4' }
      ]
    },
    {
      id: 'one',
      number: '05',
      name: 'ONE',
      tagline: 'The future, early.',
      image: 'assets/cars/one.webp',
      fallbackImage: 'assets/frames/dismantle/frame_0001.webp',
      alt: 'CHAKRA CARS ONE liquid silver electric concept hypercar in side profile facing right',
      cropPosition: '82% 56%',
      specs: [
        { label: 'RANGE', value: 'CONCEPT' },
        { label: '0–100 KM/H', value: '—' },
        { label: 'POWER', value: '—' }
      ],
      swatches: [
        { name: 'Liquid Silver', hex: '#B9BFC7' },
        { name: 'Xenon Silver', hex: '#CFE3FF' },
        { name: 'Graphite', hex: '#282B30' },
        { name: 'Void Black', hex: '#0D0E10' }
      ]
    }
  ]
};
