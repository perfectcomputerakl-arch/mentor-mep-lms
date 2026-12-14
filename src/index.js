const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders }
  });
}
function uid() { return crypto.randomUUID(); }
async function hashPassword(password, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(salt), iterations: 150000, hash: "SHA-256" },
    key, 256
  );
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
async function signToken(user, secret) {
  const payload = btoa(unescape(encodeURIComponent(JSON.stringify({
    sub: user.id, email: user.email, role: user.role, exp: Math.floor(Date.now()/1000) + 86400
  })))).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const signature = btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${payload}.${signature}`;
}
async function currentUser(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "");
  if (!token || !env.AUTH_SECRET) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.AUTH_SECRET), {name:"HMAC",hash:"SHA-256"}, false, ["verify"]);
  const sig = Uint8Array.from(atob(signature.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
  const valid = await crypto.subtle.verify("HMAC", key, sig, new TextEncoder().encode(payload));
  if (!valid) return null;
  try {
    const data = JSON.parse(decodeURIComponent(escape(atob(payload.replace(/-/g,"+").replace(/_/g,"/")))));
    if (data.exp < Date.now()/1000) return null;
    return data;
  } catch { return null; }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health") {
        const row = await env.DB.prepare("SELECT 1 AS ok").first();
        return json({ success: true, app: "MENTOR MEP", database: row?.ok === 1 ? "connected" : "unknown" });
      }

      if (url.pathname === "/api/auth/register" && request.method === "POST") {
        const body = await request.json();
        const name = String(body.name || "").trim();
        const email = String(body.email || "").trim().toLowerCase();
        const phone = String(body.phone || "").trim();
        const password = String(body.password || "");
        if (!name || !email || password.length < 8) return json({success:false,message:"Name, valid email and password (8+ characters) are required."},400);
        const id = uid();
        const password_hash = await makePasswordHash(password);
        await env.DB.prepare("INSERT INTO users (id,name,email,phone,password_hash,role) VALUES (?,?,?,?,?,'student')")
          .bind(id,name,email,phone,password_hash).run();
        return json({success:true,message:"Registration successful. Please log in."},201);
      }

      if (url.pathname === "/api/auth/login" && request.method === "POST") {
        const body = await request.json();
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const user = await env.DB.prepare("SELECT id,name,email,password_hash,role,status FROM users WHERE email=?").bind(email).first();
        if (!user || user.status !== "active" || !(await verifyPassword(password,user.password_hash))) {
          return json({success:false,message:"Invalid email or password."},401);
        }
        const token = await signToken(user, env.AUTH_SECRET || "");
        return json({success:true,token,user:{id:user.id,name:user.name,email:user.email,role:user.role}});
      }

      if (url.pathname === "/api/courses" && request.method === "GET") {
        const { results } = await env.DB.prepare("SELECT id,title,slug,category,description,duration_label,fee_paise FROM courses WHERE published=1 ORDER BY created_at DESC").all();
        return json({success:true,courses:results || []});
      }

      if (url.pathname.startsWith("/api/")) return json({success:false,message:"API route not found"},404);
      return env.ASSETS.fetch(request);
    } catch (err) {
      if (String(err?.message || "").includes("UNIQUE constraint failed")) return json({success:false,message:"An account with this email already exists."},409);
      return json({success:false,message:"Server error. Check Worker logs.",detail:env.ENVIRONMENT === "development" ? String(err) : undefined},500);
    }
  }
};
