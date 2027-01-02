# CHAKRA CARS — Setup, Security & Deployment Guide

This guide connects your upgraded **CHAKRA CARS** static rental platform to **Supabase** (PostgreSQL, Auth, Storage, RLS, and Edge Functions) and prepares it for production hosting.

> **Important Security Rule:** Never put `SUPABASE_SERVICE_ROLE_KEY`, passwords, or notification API keys in `config.js`, HTML, or GitHub. Only the public **Project URL** and **Anon Key** belong in `config.js`.

---

## 1. Create a Supabase Project

1. Go to [supabase.com](https://supabase.com/) and create a new project named `chakra-cars` (pick the **Mumbai / ap-south-1** region for fastest latency in Anantapur).
2. Copy your **Project URL** and **Anon (public) Key** from **Project Settings → API**.

---

## 2. Run Database Migrations & Seed

Open **SQL Editor** in your Supabase dashboard and run these three files **in order**:

1. `supabase/migrations/001_schema.sql` — creates all 8 tables (`admin_users`, `customers`, `vehicles`, `bookings`, `payments`, `pricing_settings`, `business_settings`, `booking_status_history`), the **confirmed-booking overlap exclusion constraint** (`btree_gist`), status history trigger, and privacy-safe `get_vehicle_booked_slots` RPC.
2. `supabase/migrations/002_rls.sql` — enables strict Row Level Security on every table and configures the `vehicle-photos` public-read, admin-write Storage bucket.
3. `supabase/seed.sql` — seeds Anantapur business settings, global default pricing settings, and the 2 initial vehicles (**Mahindra XUV 3XO AX5 Petrol MT** ₹3,300/day, **Maruti Suzuki Swift Dzire ZXI CNG** ₹2,500/day). Zero fake bookings or passwords are seeded.

---

## 3. Create the Two Individual Admin Accounts (Owner — Mama & Admin — You)

1. In Supabase Dashboard → **Authentication → Users → Add user**, create two separate accounts with strong passwords:
   - Owner account (Mama's email + password)
   - Admin account (Your email + password)
2. Copy both generated **User UUIDs**.
3. Run this SQL in **SQL Editor** (replace placeholders with the real UUIDs and emails):

```sql
insert into public.admin_users (user_id, email, display_name, role, is_active)
values
  ('MAMA_AUTH_USER_UUID', 'mama-email@example.com', 'Mama', 'owner', true),
  ('YOUR_AUTH_USER_UUID', 'your-email@example.com', 'Raj Kiran', 'admin', true);
```

Both accounts can now log in independently at **`/admin/`** (or `admin/index.html`).

---

## 4. Deploy the 4 Edge Functions

Using the Supabase CLI on a machine with Node/CLI installed:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF

# Set optional secrets (keep service_role server-only — Supabase injects it automatically)
supabase secrets set ALLOWED_ORIGIN=https://sajjalarajkiran-web.github.io,http://localhost:5500,http://127.0.0.1:5500
# Optional webhook for new booking & status alerts (WhatsApp Business API / Make / n8n / Email):
# supabase secrets set ADMIN_NOTIFY_WEBHOOK_URL=https://...
# supabase secrets set ADMIN_NOTIFY_WEBHOOK_SECRET=your-random-secret

# Deploy all 4 functions
supabase functions deploy calculate-quote --no-verify-jwt
supabase functions deploy create-booking --no-verify-jwt
supabase functions deploy booking-status --no-verify-jwt
supabase functions deploy admin-booking
```

---

## 5. Connect the Frontend

Edit `config.js` and fill in your two **public** values:

```js
supabase: {
  url: 'https://YOUR_PROJECT_REF.supabase.co',
  anonKey: 'YOUR_PUBLIC_ANON_KEY'
}
```

Push to GitHub — the site automatically switches from offline preview mode to live mode.

---

## 6. Upload Vehicle Photos & Confirm Exact Specs in `/admin`

1. Sign in at `/admin/`.
2. Open **Vehicles & Photos**.
3. For **Mahindra XUV 3XO (AX5 Petrol MT)** and **Maruti Suzuki Swift Dzire (ZXI CNG)**:
   - Confirm missing specs (seating capacity, Swift Dzire transmission) and save.
   - Upload **Photo 1 (Front / Main View)** and **Photo 2 (Side / Alternative View)**.
   - The admin dashboard previews each photo before upload and optimizes it to WebP automatically before saving to Supabase Storage (`vehicle-photos`).
4. Open **Pricing Rules** to optionally enable hourly rental rates, extra-hour charges, late-return fees, promotional discounts, or launch offers.
5. Open **Business Settings** to update phone numbers, Google Maps link, WhatsApp number, pickup address, or rental terms anytime.

---

## 7. Hosting & Deployment

The frontend stays **100% zero-build static HTML/CSS/JS** — works identically on:
- **GitHub Pages**: Repo Settings → Pages → Source: `Deploy from a branch` → `main` / `(root)`.
- **Netlify / Vercel**: Connect the GitHub repo with no build command and publish directory `.`.

---

## 8. Pre-Launch Testing Checklist

- [ ] Submit a booking request for tomorrow on `book.html` → verify status is `PENDING` (never `Confirmed`) and a unique `CHK-YYYYMMDD-XXXX` reference ID is issued.
- [ ] Attempt to submit a booking with tampered frontend JS price → verify `create-booking` ignores it and stores the server-computed total.
- [ ] Open `/admin/`, approve booking #1 → verify status becomes `CONFIRMED` and appears in `booking_status_history` and the `vehicle.html` calendar.
- [ ] Submit booking #2 overlapping booking #1's dates → verify `create-booking` blocks it (`409`).
- [ ] Submit two pending requests on free dates, approve the first, then try approving the second → verify `admin-booking` rejects the overlap atomically (`409` / PostgreSQL `23P01`).
- [ ] Record offline payment (`Cash` or `UPI`, `Partially Paid` / `Paid`) → verify Overview revenue updates immediately.
- [ ] Look up booking on `status.html` using Reference ID + last 4 mobile digits → verify full phone/email/DL are NOT exposed.
- [ ] Verify uploading, replacing, and deleting Photo 1 & Photo 2 in `/admin/` updates `index.html` and `vehicle.html` independently per car.
- [ ] Test layout on Android phone, iPhone, tablet, and desktop.
