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
  try { data = JSON.parse(new TextDecoder().decode(b64urlDecodeToBytes(payload
