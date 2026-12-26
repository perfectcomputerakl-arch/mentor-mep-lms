const ALLOWED_ROLES_ADMIN = ["admin"];
const STATUS_VALUES = ["active", "inactive", "suspended"];

function corsHeaders(env) {
  // Same-origin by default (Worker serves the site). Set PUBLIC_ORIGIN for any other origin.
  return env.PUBLIC_ORIGIN
    ? { "Access-Control-Allow-Origin": env.PUBLIC_ORIGIN, "Vary": "Origin",
        "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type,Authorization" }
    : {};
}

function json(data, status = 200, env = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(env) }
  });
}
function uid() { return crypto.randomUUID(); }
function slugify(s) {
  return String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

async function hashPassword(password, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(salt), iterations: 150000, hash: "SHA-256" }, key, 256);
  return [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function makePasswordHash(password) {
  const salt = uid();
  return `${salt}:${await hashPassword(password, salt)}`;
}
async function verifyPassword(password, stored) {
  const [salt, expected] = String(stored || "").split(":");
  if (!salt || !expected) return false;
  return (await hashPassword(password, salt)) === expected;
}

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function b64urlDecodeToBytes(str) {
  const b = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
async function hmacKey(secret, usage) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}
async function signToken(user, secret) {
  const payloadObj = { sub: user.id, role: user.role, exp: Math.floor(Date.now() / 1000) + 86400 };
  const payload = b64url(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), new TextEncoder().encode(payload));
  return `${payload}.${b64url(new Uint8Array(sig))}`;
}
// Verifies the signature, then loads the user from D1 so role/status are never taken from the token alone.
async function currentUser(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (!token || !env.AUTH_SECRET) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  let valid = false;
  try {
    valid = await crypto.subtle.verify("HMAC", await hmacKey(env.AUTH_SECRET, "verify"),
      b64urlDecodeToBytes(signature), new TextEncoder().encode(payload));
  } catch { return null; }
  if (!valid) return null;
  let data;
  try { data = JSON.parse(new TextDecoder().decode(b64urlDecodeToBytes(payload))); } catch { return null; }
  if (!data.sub || data.exp < Math.floor(Date.now() / 1000)) return null;
  const user = await env.DB.prepare("SELECT id,name,email,role,status FROM users WHERE id=?").bind(data.sub).first();
  if (!user || user.status !== "active") return null;
  return user;
}
async function requireRole(request, env, roles) {
  const user = await currentUser(request, env);
  if (!user) return { error: json({ success: false, message: "Please log in." }, 401, env) };
  if (!roles.includes(user.role)) return { error: json({ success: false, message: "Not allowed." }, 403, env) };
  return { user };
}
async function logActivity(env, actorId, action, target, detail = "") {
  await env.DB.prepare("INSERT INTO activity_logs (id,actor_id,action,target,detail) VALUES (?,?,?,?,?)")
    .bind(uid(), actorId, action, target || null, String(detail).slice(0, 500)).run();
}

// ---------- Public handlers ----------
async function register(request, env) {
  const body = await readJson(request);
  if (!body) return json({ success: false, message: "Invalid request body." }, 400, env);
  const name = String(body.name || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const phone = String(body.phone || "").trim();
  const password = String(body.password || "");
  if (!name || !email || password.length < 8) {
    return json({ success: false, message: "Name, valid email and password (8+ characters) are required." }, 400, env);
  }
  // Admin accounts are never created through public registration.
  if (env.ADMIN_EMAIL && email === env.ADMIN_EMAIL.toLowerCase()) {
    return json({ success: false, message: "This email cannot be registered here." }, 403, env);
  }
  const password_hash = await makePasswordHash(password);
  await env.DB.prepare("INSERT INTO users (id,name,email,phone,password_hash,role) VALUES (?,?,?,?,?,'student')")
    .bind(uid(), name, email, phone, password_hash).run();
  return json({ success: true, message: "Registration successful. Please log in." }, 201, env);
}

async function login(request, env) {
  const body = await readJson(request);
  if (!body) return json({ success: false, message: "Invalid request body." }, 400, env);
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const user = await env.DB.prepare(
    "SELECT id,name,email,password_hash,role,status FROM users WHERE email=?").bind(email).first();
  if (!user || user.status !== "active" || !(await verifyPassword(password, user.password_hash))) {
    return json({ success: false, message: "Invalid email or password." }, 401, env);
  }
  if (!env.AUTH_SECRET) return json({ success: false, message: "Server is not configured." }, 500, env);
  const token = await signToken(user, env.AUTH_SECRET);
  if (user.role === "admin") await logActivity(env, user.id, "admin.login", user.id);
  return json({ success: true, token, user: { id: user.id, name: user.name, email: user.email, role: user.role } }, 200, env);
}

async function listCourses(env) {
  const { results } = await env.DB.prepare(
    "SELECT id,title,slug,category,description,duration_label,fee_paise FROM courses WHERE published=1 ORDER BY created_at DESC").all();
  return json({ success: true, courses: results || [] }, 200, env);
}

// ---------- Admin handlers ----------
async function adminStats(env) {
  const one = async (sql, ...binds) => (await env.DB.prepare(sql).bind(...binds).first());
  const [students, activeStudents, courses, activeBatches, enrollments, revenue, recentUsers, recentPayments] = await Promise.all([
    one("SELECT COUNT(*) n FROM users WHERE role='student'"),
    one("SELECT COUNT(*) n FROM users WHERE role='student' AND status='active'"),
    one("SELECT COUNT(*) n FROM courses"),
    one("SELECT COUNT(*) n FROM batches WHERE status='active'"),
    one("SELECT COUNT(*) n FROM enrollments"),
    one("SELECT COALESCE(SUM(amount_paise),0) s FROM payments WHERE status='succeeded'"),
    env.DB.prepare("SELECT id,name,email,created_at FROM users WHERE role='student' ORDER BY created_at DESC LIMIT 5").all(),
    env.DB.prepare(`SELECT p.id,p.amount_paise,p.status,p.created_at,u.name AS student_name
                    FROM payments p JOIN users u ON u.id=p.student_id ORDER BY p.created_at DESC LIMIT 5`).all(),
  ]);
  return {
    totals: {
      students: students.n, activeStudents: activeStudents.n, courses: courses.n,
      activeBatches: activeBatches.n, enrollments: enrollments.n, revenuePaise: revenue.s
    },
    recentRegistrations: recentUsers.results || [],
    recentPayments: recentPayments.results || []
  };
}

async function listStudents(url, env) {
  const q = (url.searchParams.get("q") || "").trim();
  const like = `%${q}%`;
  const { results } = await env.DB.prepare(
    `SELECT id,name,email,phone,status,created_at FROM users
     WHERE role='student' AND (name LIKE ? OR email LIKE ? OR phone LIKE ?)
     ORDER BY created_at DESC LIMIT 100`).bind(like, like, like).all();
  return json({ success: true, students: results || [] }, 200, env);
}

async function setStudentStatus(id, request, actor, env) {
  const body = await readJson(request);
  const status = String(body?.status || "");
  if (!STATUS_VALUES.includes(status)) return json({ success: false, message: "Invalid status." }, 400, env);
  const res = await env.DB.prepare("UPDATE users SET status=? WHERE id=? AND role='student'").bind(status, id).run();
  if (!res.meta || res.meta.changes === 0) return json({ success: false, message: "Student not found." }, 404, env);
  await logActivity(env, actor.id, "student.status", id, status);
  return json({ success: true, message: `Student status set to ${status}.` }, 200, env);
}

async function listCoursesAdmin(env) {
  const { results } = await env.DB.prepare(
    "SELECT id,title,slug,category,description,duration_label,fee_paise,published,created_at FROM courses ORDER BY created_at DESC").all();
  return json({ success: true, courses: results || [] }, 200, env);
}

async function createCourse(request, actor, env) {
  const body = await readJson(request);
  if (!body) return json({ success: false, message: "Invalid request body." }, 400, env);
  const title = String(body.title || "").trim();
  const slug = slugify(body.slug || title);
  const fee = Number(body.fee_paise);
  if (!title || !slug) return json({ success: false, message: "Course title is required." }, 400, env);
  if (!Number.isInteger(fee) || fee < 0) return json({ success: false, message: "Fee must be a whole number of paise, 0 or more." }, 400, env);
  const id = uid();
  await env.DB.prepare(
    "INSERT INTO courses (id,title,slug,category,description,duration_label,fee_paise,published) VALUES (?,?,?,?,?,?,?,?)")
    .bind(id, title, slug, String(body.category || "MEP").trim(), String(body.description || ""),
      String(body.duration_label || ""), fee, body.published ? 1 : 0).run();
  await logActivity(env, actor.id, "course.create", id, title);
  return json({ success: true, id, message: "Course created." }, 201, env);
}

async function listLogs(env) {
  const { results } = await env.DB.prepare(
    `SELECT l.id,l.action,l.target,l.detail,l.created_at,u.name AS actor_name
     FROM activity_logs l LEFT JOIN users u ON u.id=l.actor_id
     ORDER BY l.created_at DESC LIMIT 100`).all();
  return json({ success: true, logs: results || [] }, 200, env);
}

async function routeAdmin(request, url, env) {
  const auth = await requireRole(request, env, ALLOWED_ROLES_ADMIN);
  if (auth.error) return auth.error;
  const actor = auth.user;
  const p = url.pathname;
  const m = request.method;

  if (p === "/api/admin/stats" && m === "GET") return json({ success: true, ...(await adminStats(env)) }, 200, env);
  if (p === "/api/admin/students" && m === "GET") return listStudents(url, env);
  const sm = p.match(/^\/api\/admin\/students\/([^/]+)\/status$/);
  if (sm && m === "PATCH") return setStudentStatus(sm[1], request, actor, env);
  if (p === "/api/admin/courses" && m === "GET") return listCoursesAdmin(env);
  if (p === "/api/admin/courses" && m === "POST") return createCourse(request, actor, env);
  if (p === "/api/admin/logs" && m === "GET") return listLogs(env);
  return json({ success: false, message: "API route not found" }, 404, env);
}

// ---------- Router ----------
export default {
  // ---------- Router ----------
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(env) });
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health" && request.method === "GET") {
        const row = await env.DB.prepare("SELECT 1 AS ok").first();
        return json({ success: true, app: "MENTOR MEP", database: row?.ok === 1 ? "connected" : "unknown" }, 200, env);
      }
      if (url.pathname === "/api/auth/register" && request.method === "POST") return await register(request, env);
      if (url.pathname === "/api/auth/login" && request.method === "POST") return await login(request, env);
      if (url.pathname === "/api/courses" && request.method === "GET") return await listCourses(env);
      if (url.pathname.startsWith("/api/admin/")) return await routeAdmin(request, url, env);
      if (url.pathname.startsWith("/api/")) return json({ success: false, message: "API route not found" }, 404, env);
      return await env.ASSETS.fetch(request);
    } catch (err) {
      console.error(err);
      if (String(err?.message || "").includes("UNIQUE constraint failed")) {
        return json({ success: false, message: "A record with this value already exists." }, 409, env);
      }
      return json({ success: false, message: "Server error. Check Worker logs." }, 500, env);
    }
  }
};
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(env) });
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health" && request.method === "GET") {
        const row = await env.DB.prepare("SELECT 1 AS ok").first();
        return json({ success: true, app: "MENTOR MEP", database: row?.ok === 1 ? "connected" : "unknown" }, 200, env);
      }
      if (url.pathname === "/api/auth/register" && request.method === "POST") return register(request, env);
      if (url.pathname === "/api/auth/login" && request.method === "POST") return login(request, env);
      if (url.pathname === "/api/courses" && request.method === "GET") return listCourses(env);
      if (url.pathname.startsWith("/api/admin/")) return routeAdmin(request, url, env);
      if (url.pathname.startsWith("/api/")) return json({ success: false, message: "API route not found" }, 404, env);
      return env.ASSETS.fetch(request);
    } catch (err) {
      if (String(err?.message || "").includes("UNIQUE constraint failed")) {
        return json({ success: false, message: "A record with this value already exists." }, 409, env);
      }
      return json({ success: false, message: "Server error. Check Worker logs." }, 500, env);
    }
  }
};
