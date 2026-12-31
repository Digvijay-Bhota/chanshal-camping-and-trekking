# Chanshal Camping & Trekking

A full-stack booking website for camps, a hotel and treks in the Chanshal Valley, Himachal Pradesh, India. Guests can browse stays and treks, book and pay online for camps and the hotel, see their bookings, and print a receipt. The owner manages stays, prices, availability and bookings from an admin area.

**Live site:** https://chanshal-camping-and-trekking-six.vercel.app

> **Payments are in Razorpay TEST mode.** No real money moves yet. The site is a working product that is being prepared for launch, and test bookings made today are cleared before real payments start.

## Screenshots

| Home | Treks |
| --- | --- |
| ![Home page on desktop](docs/screenshots/home-desktop.jpg) | ![Treks list on desktop](docs/screenshots/treks-desktop.jpg) |

| Trek page | Home on a phone |
| --- | --- |
| ![Trek details page on desktop](docs/screenshots/trek-detail-desktop.jpg) | ![Home page on a phone](docs/screenshots/home-mobile.jpg) |

## What works today

**For guests**

- Browse camps, the hotel and seven treks, each with details, photos and credits for any Wikimedia photos.
- Book a camp or hotel stay by choosing dates, guests and rooms. The price is worked out for the number of nights.
- Pay online with Razorpay, then see a success page and a printable receipt.
- Log in, see "My Bookings", and change the password.
- Treks: five treks take online booking and payment for dated batches (price per person, limited seats). The other two stay WhatsApp enquiry only.
- Policy pages: cancellation and refunds, terms, privacy, contact. Past events are hidden automatically.

**For the owner (admin)**

- Add and edit properties, price options, capacity and details.
- Open dated trek batches (date, price per person, seats) under Manage Treks.
- Block dates and manage availability.
- View, update and cancel bookings.

## How booking, payment and refunds work

1. **Choose.** The guest picks a stay, dates, guests and rooms on the Booking page. The browser shows a price preview, but the server calculates the real price and rejects past dates and over-capacity requests. The browser is a preview, the server is the authority.
2. **Hold.** The server creates a booking in a pending state and holds the dates. If the guest does not pay, the hold is released automatically after 30 minutes (a background sweep).
3. **Pay.** The server creates a Razorpay order and the guest pays in the Razorpay window.
4. **Confirm.** The payment is confirmed in two ways: the browser sends back Razorpay's signature, and Razorpay also calls a webhook. Both are checked with an HMAC-SHA256 signature against a secret kept on the server, and the booking is marked paid only if the signature is valid.
5. **Cancel and refund.** The refund amount depends on how many days before check-in the guest cancels, counted in Indian time. A background job retries refunds that did not complete at the payment gateway.

| Dates | 100% refund | 50% refund | No refund |
| --- | --- | --- | --- |
| Normal dates | 7 or more days before check-in | 3 to under 7 days | Under 3 days, or no-show |
| Peak dates (24 or 31 December) | 15 or more days before check-in | 8 to 14 days | Under 8 days, or no-show |

Partial (50%) refunds are arranged by hand on WhatsApp. The exact wording shown to guests lives in `frontend/src/config/policy.ts`, and the numbers used by the server are in `backend/src/config/cancellation-policy.ts`. The policy text is a plain-language draft and needs a human review before real payments start.

## Technology

| Part | Tools |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, React Router, Framer Motion |
| Backend | Node.js, Express, TypeScript, `pg`, Razorpay SDK |
| Database | PostgreSQL (Neon), plain SQL migrations in `database/migrations` |
| Tests | Vitest and Testing Library (frontend), Jest (backend) |
| Hosting | Vercel (frontend, deploys from `main`), Render (backend), GitHub Actions (backend CI) |

Some choices worth knowing about:

- Pages other than Home load on demand (route-based code splitting), so a first visit downloads less code.
- Login uses an `httpOnly` cookie, and login and password endpoints are rate limited.
- The backend reads only the public prefix of the Razorpay key (`rzp_test_` or `rzp_live_`) to report the payment mode. It refuses to start in production with live keys and no webhook secret.
- Booking creation is covered by concurrency tests so two guests cannot take the same dates.

## Project structure

```
chanshal-camping-and-trekking/
├── frontend/     React and Vite app (pages, components, config for treks, events and policies)
├── backend/      Express API (bookings, payments, properties, auth) and its tests
├── database/     SQL migrations, numbered in the order they must be applied
├── docs/         Screenshots used in this README
└── render.yaml   Render service definition for the backend
```

## Run it locally

You need Node.js 20 or newer, npm and a PostgreSQL database.

**1. Database.** Create an empty PostgreSQL database and run the files in `database/migrations` in numeric order (`001_...` first).

**2. Backend**

```bash
cd backend
npm install
cp .env.example .env     # then fill in the values listed below
npm run dev              # API on http://localhost:4000 (or the PORT you set)
```

**3. Frontend**

```bash
cd frontend
npm install
npm run dev              # app on http://localhost:5173
```

The frontend talks to `http://localhost:4000` by default. To point it elsewhere, set `VITE_API_URL` in `frontend/.env`.

### Environment variables (backend)

| Name | What it is |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Long random secret used to sign login tokens |
| `RAZORPAY_KEY_ID` | Razorpay key id. Use a `rzp_test_...` key while developing |
| `RAZORPAY_KEY_SECRET` | Razorpay key secret |
| `RAZORPAY_WEBHOOK_SECRET` | Secret set on the Razorpay webhook. Required when live keys are used in production |
| `FRONTEND_URL` | Address of the frontend, used for CORS |
| `PORT` | Port for the API (optional) |

Never commit real keys. Use test keys on your own machine and set production values only in the Render and Vercel dashboards.

### Checks before you push

```bash
cd backend  && npm run build && npm test
cd frontend && npm run build && npm test
```

## Deployment

- **Frontend:** Vercel, root directory `frontend`. Every merge to `main` deploys to production.
- **Backend:** Render, defined in `render.yaml`. The health check is `GET /api/health/db`.
- **Database:** Apply a new migration **before** merging code that needs it. Migrations are written so old code keeps working while the new column or table exists.

## Roadmap

- Photo galleries for camps and the hotel, managed by the owner.
- Owner dashboards.
- Switching Razorpay from test to live keys, after the account is activated and the test bookings are cleared.

## Photo credits

Some trek photos come from Wikimedia Commons under Creative Commons licences. The photographer and licence are shown next to each photo on the site.

## Security notes

- Secrets live only in environment variables. Do not paste them into chat, issues or pull requests.
- Rotate the Razorpay keys immediately if they are ever exposed.
- Payment confirmation always depends on the server verifying the signature, never on the browser saying "paid".

## Contributing

1. Create a branch from `main`.
2. Make a small, focused change and run the checks above.
3. Open a pull request against `main` and wait for CI to pass before merging.
