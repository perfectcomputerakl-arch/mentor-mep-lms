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

## Phase 1 admin (backend)
- Apply migration: `npx wrangler d1 migrations apply mentor-mep-db --remote`
- Create the first admin (public registration never creates admins). Register the account normally, then run:
  `npx wrangler d1 execute mentor-mep-db --remote --command "UPDATE users SET role='admin' WHERE email='you@example.com'"`
- Admin API (Bearer token from login, admin role required):
  - `GET /api/admin/stats`
  - `GET /api/admin/students?q=`
  - `PATCH /api/admin/students/:id/status` with `{ "status": "active|inactive|suspended" }`
  - `GET /api/admin/courses`, `POST /api/admin/courses` with `{ title, slug?, category?, description?, duration_label?, fee_paise, published? }`
  - `GET /api/admin/logs`
- Payments count as revenue only when `status = 'succeeded'`.
- Recording access: `lessons.uploaded_at` and `lessons.access_expires_at` (upload date + 5 days). Playback endpoint comes in Phase 5.
- Live classes use Google Meet links, stored in `batches.zoom_url` (column name kept for compatibility).
