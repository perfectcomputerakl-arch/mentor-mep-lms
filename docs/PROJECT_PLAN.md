# MENTOR MEP — Functional Scope

## Roles
- Student: profile, enrolled courses, batch timetable, live class links, attendance, lessons, assignments, exams, payments, certificates and notifications.
- Teacher: assigned batches, live sessions, attendance, lesson resources, assignments and grading.
- Admin: users, courses, batches, enrollments, fees, payments, video access, reports and site settings.

## Confirmed operating decisions
- Live classes use Zoom.
- Teacher records the class separately; admin uploads the recording.
- Recording access is limited to eligible enrolled students for five days.
- Student-specific visible watermark should display name/email.
- Start with a low-budget Cloudflare stack: Workers + D1 + R2.
- VdoCipher DRM is deferred until budget permits.
- No system can promise complete prevention of screenshots or screen recording.

## Security requirements before launch
- Set a strong AUTH_SECRET; never commit secrets.
- Restrict admin account creation to a protected admin workflow.
- Verify Razorpay signatures and webhook events server-side.
- Never trust a client-supplied role, price or enrollment status.
- Check enrollment and expiry on every lesson/video request.
- Do not expose permanent public R2 URLs for paid videos.
- Add rate limiting, audit logs, password reset and account recovery.
- Configure CORS to the real production domain rather than `*`.
- Add privacy policy, terms, refund policy and consent notices.

## Still to build
Admin CRUD UI, student/teacher dashboards, Zoom scheduling, R2 upload flow, protected playback endpoint, five-day expiry enforcement, Razorpay, attendance, assignments, exams, certificates, notifications, reporting, backups and Android packaging.
