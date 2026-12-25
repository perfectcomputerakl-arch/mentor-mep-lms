# MENTOR MEP — LMS Starter Project

Responsive MEP training website + LMS starter for Cloudflare Workers, D1 and R2.

## Included
- Public landing page and course catalogue UI
- Student login/register UI and dashboard shell
- Admin dashboard shell
- Cloudflare Worker API starter (`/api/health`, register, login, courses)
- D1 schema for users, courses, batches, enrollments, attendance, lessons, video access, payments, assignments, exams, certificates and notifications
- R2 setup notes and security design notes

## Important status
This is the **first runnable project foundation**, not a finished production LMS. Zoom meeting creation, Razorpay checkout/webhooks, secure video delivery, admin CRUD screens, certificates, Android packaging and production hardening still need implementation and testing.

## Deploy on Cloudflare
1. Create a GitHub repository, for example `mentor-mep-lms`.
2. Upload all files from this folder to the repository root.
3. In Cloudflare, create a D1 database named `mentor-mep-db`.
4. Copy its database ID into `wrangler.toml`.
5. Apply the migration:
   `npx wrangler d1 migrations apply mentor-mep-db --remote`
6. Create an R2 bucket named `mentor-mep-videos`.
7. Add Worker secrets:
   - `AUTH_SECRET` — long random secret (32+ characters)
   - `ADMIN_EMAIL` — your admin email
   - `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` only when payment integration is implemented
8. Deploy:
   `npx wrangler deploy`

## Local preview
Install Node.js, then run:
`npm install`
`npm run dev`

## Current API
- `GET /api/health`
- `POST /api/auth/register` — `{ "name", "email", "phone", "password" }`
- `POST /api/auth/login` — `{ "email", "password" }`
- `GET /api/courses`

The first version intentionally does not expose raw R2 object URLs. Video playback must be implemented through short-lived, authenticated access URLs or a Worker streaming endpoint, with authorization checked on every request.

## Video policy
Planned workflow: teacher hosts live class on Zoom; recording is uploaded separately by admin; access is granted only to enrolled batch/course students for five days. Add a visible dynamic watermark with the student's name/email. Watermarks discourage sharing but cannot guarantee prevention of screenshots or screen recording.

## Suggested next milestones
1. Confirm company logo, exact contact details and course fees.
2. Complete admin CRUD and student enrollment.
3. Add Zoom links/scheduling and attendance.
4. Add five-day protected R2 video delivery.
5. Integrate Razorpay with verified webhooks.
6. Add assignments, exams, certificates and placement module.
7. QA on Android phones and package as Android app.


## Admin panel — Phase 1

The first administration module is available at `/admin.html` after deployment. It includes overview metrics, user/student status management, course CRUD, batch creation/listing and audit activity.

### Required Worker secrets

Configure these in Cloudflare Pages/Workers settings (Production and Preview as appropriate):

- `AUTH_SECRET`: a cryptographically random secret of at least 32 characters.
- `ADMIN_BOOTSTRAP_SECRET`: a temporary one-time secret used only to create the first administrator.

Do not put either secret in GitHub or frontend files.

### Apply the new migration

Run:

```bash
npx wrangler d1 migrations apply mentor-mep-db --remote
```

### Create the first administrator

Only after setting both secrets and applying migrations, send a POST request to `/api/admin/bootstrap` with JSON:

```json
{"name":"Institute Admin","email":"admin@example.com","password":"Use-A-Unique-Password-12"}
```

Include the header `X-Admin-Bootstrap: <your ADMIN_BOOTSTRAP_SECRET>`. Use a secure API client; never share the secret in chat or commit it. The endpoint closes permanently once an admin exists. After successful creation, remove `ADMIN_BOOTSTRAP_SECRET` from Worker settings.

The admin signs in through the homepage Student Login form; accounts with the `admin` role are redirected to `/admin.html`.

### Current Phase 1 scope

- Admin overview metrics and recent audit activity
- Student/user listing and account activation/suspension
- Course create, edit and publish/draft controls
- Batch creation and listing
- Server-side role checks and signed 24-hour authentication tokens

Not yet implemented: teacher assignment UI, enrollment management, payment reconciliation, full reports, student portal and instructor portal. These remain later phases.
