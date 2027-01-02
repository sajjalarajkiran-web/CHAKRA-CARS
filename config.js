/* ============================================================================
   CHAKRA CARS — Central Configuration (Public Frontend Config Only)
   IMPORTANT: Never put SUPABASE_SERVICE_ROLE_KEY or admin passwords here.
   Only public Supabase Project URL + Anon Key belong in this file.
   ============================================================================ */

window.CHAKRA_CONFIG = {
  brand: 'CHAKRA CARS',
  subtitle: 'CAR RENTALS',
  tagline: 'Self-Drive Car Rentals | 24/7 Services',

  /* Public Supabase configuration (Project URL without /rest/v1/ + Publishable Key) */
  supabase: {
    url: 'https://adrydswyvvbnywphtgqo.supabase.co',
    anonKey: 'sb_publishable_5KrYgorCTZ01PDK-GkcyOA_0Cx2a6_x'
  },

  /* Default business info (overridden live from Supabase business_settings) */
  business: {
    name: 'CHAKRA CARS',
    subtitle: 'CAR RENTALS',
    tagline: 'Self-Drive Car Rentals | 24/7 Services',
    phonePrimary: '90004 90096',
    phoneSecondary: '90007 80970',
    whatsappNumber: '919000490096',
    pickupAddress: 'Saradanagar, Anantapur, Andhra Pradesh, India',
    city: 'Anantapur',
    googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=Saradanagar+Anantapur+Andhra+Pradesh+India',
    aboutText: 'CHAKRA CARS offers reliable, well-maintained self-drive cars from Saradanagar, Anantapur. Whether you need a car for city errands or an outstation journey, our 24/7 service keeps your travel simple and independent.',
    rentalTerms: [
      'Valid original driving licence and government ID are required at pickup.',
      'Collection and return take place strictly at our Saradanagar, Anantapur pickup location (no home delivery).',
      'All bookings start as PENDING and are confirmed only after manual administrator approval.',
      'Payments are handled offline only via Cash or UPI after approval. We never request PINs, passwords, or card details.',
      'Late returns may incur additional hourly charges based on configured pricing rules.'
    ],
    paymentInstructions: 'All payments are handled offline via Cash or UPI directly with CHAKRA CARS after booking approval. Never share UPI PINs, banking passwords, or card credentials online.'
  },

  /* Fallback initial fleet metadata used ONLY when Supabase is not yet connected.
     Zero fake bookings. Photo slots stay empty placeholders until uploaded in /admin.
     Unknown specifications are left null — never invented. */
  initialVehicles: [
    {
      id: 'mahindra-xuv-3xo-ax5',
      slug: 'mahindra-xuv-3xo-ax5',
      name: 'Mahindra XUV 3XO',
      variant: 'AX5 Petrol MT',
      daily_price: 3300,
      hourly_price: null,
      hourly_enabled: false,
      fuel_type: 'Petrol',
      transmission: 'Manual',
      seating_capacity: null,
      is_available: true,
      is_active: true,
      description: 'Available for self-drive local and outstation trips from Saradanagar, Anantapur.',
      policies: 'Pickup and return at Saradanagar, Anantapur only. Valid original driving licence required.',
      photo_1_url: null,
      photo_1_alt: 'Mahindra XUV 3XO AX5 Petrol MT front view',
      photo_2_url: null,
      photo_2_alt: 'Mahindra XUV 3XO AX5 Petrol MT side view'
    },
    {
      id: 'maruti-swift-dzire-zxi-cng',
      slug: 'maruti-swift-dzire-zxi-cng',
      name: 'Maruti Suzuki Swift Dzire',
      variant: 'ZXI CNG',
      daily_price: 2500,
      hourly_price: null,
      hourly_enabled: false,
      fuel_type: 'CNG',
      transmission: null,
      seating_capacity: null,
      is_available: true,
      is_active: true,
      description: 'Available for self-drive local and outstation trips from Saradanagar, Anantapur.',
      policies: 'Pickup and return at Saradanagar, Anantapur only. Valid original driving licence required.',
      photo_1_url: null,
      photo_1_alt: 'Maruti Suzuki Swift Dzire ZXI CNG front view',
      photo_2_url: null,
      photo_2_alt: 'Maruti Suzuki Swift Dzire ZXI CNG side view'
    }
  ],

  /* Responsive breakpoint where -mobile frame sets activate */
  mobileBreakpoint: 768,

  /* Scroll-scrubbing physics & rendering (preserved from original site) */
  scrub: {
    lerp: 0.15,
    maxDpr: 2,
    heroFadeStart: 0.95,
    cursorLerp: 0.18,
    hoverDebounceMs: 80
  },

  /* Section heights */
  sections: {
    heroHeight: '420vh',
    statementHeight: '80vh',
    dismantleHeight: '300vh'
  },

  /* Frame sequence definitions (preserved assets) */
  frames: {
    hero: {
      desktopPath: 'assets/frames/hero/',
      mobilePath: 'assets/frames/hero-mobile/',
      prefix: 'frame_',
      extension: '.webp',
      digits: 4,
      count: 306,
      preloadInitial: 36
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
      range: [0.00, 0.22],
      fadeInEnd: 0.03,
      fadeOutStart: 0.16,
      reducedFrame: 0.00,
      isTitle: true
    },
    {
      id: 'hero-ch-2',
      index: '02',
      range: [0.28, 0.48],
      fadeInEnd: 0.34,
      fadeOutStart: 0.42,
      reducedFrame: 0.35
    },
    {
      id: 'hero-ch-3',
      index: '03',
      range: [0.54, 0.74],
      fadeInEnd: 0.60,
      fadeOutStart: 0.68,
      reducedFrame: 0.65
    },
    {
      id: 'hero-ch-4',
      index: '04',
      range: [0.80, 1.00],
      fadeInEnd: 0.86,
      fadeOutStart: 0.96,
      reducedFrame: 1.00
    }
  ],

  /* Hero left-edge telemetry tied to scroll progress 0 -> 1 */
  heroTelemetry: {
    speedMax: 118,
    distanceMax: 4.2
  },

  /* Section 3 — Dismantle callouts (percentage coords relative to stage) */
  dismantle: {
    revealStart: 0.70,
    stagger: 0.055,
    fadeWindow: 0.08,
    callouts: [
      {
        id: 'roof-cabin',
        label: 'ROOF & CABIN',
        text: 'Reinforced body shell, sanitized cabin, and clear glass inspected every trip',
        dotX: 48,
        dotY: 18,
        labelX: 6,
        labelY: 27,
        align: 'left'
      },
      {
        id: 'headlamps',
        label: 'LED LIGHTING',
        text: 'C-shaped LED DRLs, headlamps, and electricals tested for safe night drives',
        dotX: 77,
        dotY: 63,
        labelX: 94,
        labelY: 36,
        align: 'right'
      },
      {
        id: 'wheels-brakes',
        label: 'WHEELS & BRAKES',
        text: 'Tyre tread, disc brakes, and suspension checked before every handover',
        dotX: 45,
        dotY: 82,
        labelX: 6,
        labelY: 80,
        align: 'left'
      },
      {
        id: 'powertrain',
        label: 'POWERTRAIN',
        text: 'Serviced engine, cooling, and underbody drivetrain for reliable outstation runs',
        dotX: 63,
        dotY: 74,
        labelX: 94,
        labelY: 81,
        align: 'right'
      }
    ]
  }
};
