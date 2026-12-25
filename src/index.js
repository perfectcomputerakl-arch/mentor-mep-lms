const corsHeaders = {
  "Access-Control-Allow-Origin": "https://mentor-mep.pages.dev",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization"
};
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type":"application/json; charset=utf-8", ...corsHeaders } });
}
function uid(){ return crypto.randomUUID(); }
async function hashPassword(password,salt){
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt:new TextEncoder().encode(salt),iterations:150000,hash:"SHA-256"},key,256);
  return [...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function makePasswordHash(password){const salt=uid();return `${salt}:${await hashPassword(password,salt)}`;}
async function verifyPassword(password,stored){const [salt,expected]=String(stored||"").split(":");return !!salt&&!!expected&&(await hashPassword(password,salt))===expected;}
function b64urlEncode(value){return btoa(unescape(encodeURIComponent(value))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");}
function b64urlDecode(value){return decodeURIComponent(escape(atob(value.replace(/-/g,"+").replace(/_/g,"/"))));}
async function signToken(user,secret){
  const payload=b64urlEncode(JSON.stringify({sub:user.id,exp:Math.floor(Date.now()/1000)+86400}));
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const sig=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(payload));
  return `${payload}.${btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_")}`;
}
async function currentUser(request,env){
  if(!env.AUTH_SECRET || env.AUTH_SECRET.length<32) return null;
  const token=(request.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
  const [payload,signature]=token.split(".");
  if(!payload||!signature) return null;
  try{
    const sig=Uint8Array.from(atob(signature.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
    const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(env.AUTH_SECRET),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
    if(!await crypto.subtle.verify("HMAC",key,sig,new TextEncoder().encode(payload))) return null;
    const data=JSON.parse(b64urlDecode(payload));
    if(data.exp<Date.now()/1000) return null;
    const user=await env.DB.prepare("SELECT id,name,email,role,status FROM users WHERE id=?").bind(data.sub).first();
    return user&&user.status==="active"?user:null;
  }catch{return null;}
}
async function audit(env,actor,action,targetType,targetId,details=""){
  await env.DB.prepare("INSERT INTO audit_logs(id,actor_id,action,target_type,target_id,details) VALUES(?,?,?,?,?,?)")
    .bind(uid(),actor?.id||null,action,targetType,targetId||null,String(details).slice(0,500)).run();
}
function slugify(s){return s.toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,70);}
function validEmail(s){return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);}
export default {
 async fetch(request,env){
  if(request.method==="OPTIONS") return new Response(null,{headers:corsHeaders});
  const url=new URL(request.url), path=url.pathname;
  try{
   if(path==="/api/health"){
    const row=await env.DB.prepare("SELECT 1 AS ok").first();
    return json({success:true,app:"MENTOR MEP",database:row?.ok===1?"connected":"unknown",adminSetup:!!env.ADMIN_BOOTSTRAP_SECRET,authConfigured:!!env.AUTH_SECRET});
   }
   if(path==="/api/auth/register"&&request.method==="POST"){
    const b=await request.json(),name=String(b.name||"").trim(),email=String(b.email||"").trim().toLowerCase(),phone=String(b.phone||"").trim(),password=String(b.password||"");
    if(!name||!validEmail(email)||password.length<8) return json({success:false,message:"Name, valid email and password (8+ characters) are required."},400);
    if(!env.AUTH_SECRET||env.AUTH_SECRET.length<32) return json({success:false,message:"Authentication is not configured. Contact the institute."},503);
    const id=uid(),ph=await makePasswordHash(password);
    await env.DB.prepare("INSERT INTO users(id,name,email,phone,password_hash,role) VALUES(?,?,?,?,?,'student')").bind(id,name,email,phone,ph).run();
    return json({success:true,message:"Registration successful. Please log in."},201);
   }
   if(path==="/api/auth/login"&&request.method==="POST"){
    if(!env.AUTH_SECRET||env.AUTH_SECRET.length<32) return json({success:false,message:"Authentication is not configured."},503);
    const b=await request.json(),email=String(b.email||"").trim().toLowerCase(),password=String(b.password||"");
    const user=await env.DB.prepare("SELECT id,name,email,password_hash,role,status FROM users WHERE email=?").bind(email).first();
    if(!user||user.status!=="active"||!(await verifyPassword(password,user.password_hash))) return json({success:false,message:"Invalid email or password."},401);
    const token=await signToken(user,env.AUTH_SECRET);
    return json({success:true,token,user:{id:user.id,name:user.name,email:user.email,role:user.role}});
   }
   if(path==="/api/admin/bootstrap"&&request.method==="POST"){
    if(!env.ADMIN_BOOTSTRAP_SECRET||!env.AUTH_SECRET||env.AUTH_SECRET.length<32) return json({success:false,message:"Admin bootstrap secrets are not configured."},503);
    const existing=await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").first();
    if(existing?.n>0) return json({success:false,message:"An admin account already exists. Bootstrap is permanently closed."},409);
    const supplied=request.headers.get("X-Admin-Bootstrap")||"";
    if(supplied!==env.ADMIN_BOOTSTRAP_SECRET) return json({success:false,message:"Unauthorized."},401);
    const b=await request.json(),name=String(b.name||"").trim(),email=String(b.email||"").trim().toLowerCase(),password=String(b.password||"");
    if(!name||!validEmail(email)||password.length<12) return json({success:false,message:"Name, valid email and password (minimum 12 characters) are required."},400);
    const id=uid(),ph=await makePasswordHash(password);
    await env.DB.prepare("INSERT INTO users(id,name,email,password_hash,role,status) VALUES(?,?,?,?,'admin','active')").bind(id,name,email,ph).run();
    await audit(env,{id},"admin.bootstrap","user",id,"First administrator created");
    return json({success:true,message:"Admin account created. Remove ADMIN_BOOTSTRAP_SECRET from Worker settings now."},201);
   }
   if(path.startsWith("/api/admin/")){
    const actor=await currentUser(request,env);
    if(!actor) return json({success:false,message:"Please sign in again."},401);
    if(actor.role!=="admin") return json({success:false,message:"Administrator access required."},403);
    if(path==="/api/admin/me"&&request.method==="GET") return json({success:true,user:actor});
    if(path==="/api/admin/overview"&&request.method==="GET"){
      const [u,c,b,e,p,a]=await Promise.all([
       env.DB.prepare("SELECT COUNT(*) total, SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) active FROM users WHERE role='student'").first(),
       env.DB.prepare("SELECT COUNT(*) total, SUM(published) published FROM courses").first(),
       env.DB.prepare("SELECT COUNT(*) total FROM batches").first(),
       env.DB.prepare("SELECT COUNT(*) total, SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) active FROM enrollments").first(),
       env.DB.prepare("SELECT COUNT(*) total, COALESCE(SUM(CASE WHEN status='paid' THEN amount_paise ELSE 0 END),0) revenue FROM payments").first(),
       env.DB.prepare("SELECT action,target_type,created_at FROM audit_logs ORDER BY created_at DESC LIMIT 8").all()
      ]);
      return json({success:true,stats:{students:u?.total||0,activeStudents:u?.active||0,courses:c?.total||0,publishedCourses:c?.published||0,batches:b?.total||0,enrollments:e?.total||0,activeEnrollments:e?.active||0,payments:p?.total||0,revenuePaise:p?.revenue||0},activity:a.results||[]});
    }
    if(path==="/api/admin/users"&&request.method==="GET"){
      const q="%"+String(url.searchParams.get("q")||"").trim().slice(0,80)+"%";
      const {results}=await env.DB.prepare("SELECT id,name,email,phone,role,status,created_at FROM users WHERE (?='%%' OR name LIKE ? OR email LIKE ?) ORDER BY created_at DESC LIMIT 100").bind(q,q,q).all();
      return json({success:true,users:results||[]});
    }
    if(path.startsWith("/api/admin/users/")&&request.method==="PATCH"){
      const id=path.split("/").pop(),b=await request.json(),status=String(b.status||"");
      if(!["active","inactive","suspended"].includes(status)) return json({success:false,message:"Invalid account status."},400);
      if(id===actor.id&&status!=="active") return json({success:false,message:"You cannot deactivate your own account."},400);
      const target=await env.DB.prepare("SELECT id,role FROM users WHERE id=?").bind(id).first();
      if(!target) return json({success:false,message:"User not found."},404);
      if(target.role==="admin") return json({success:false,message:"Admin accounts cannot be changed here."},403);
      await env.DB.prepare("UPDATE users SET status=? WHERE id=?").bind(status,id).run();
      await audit(env,actor,"user.status", "user",id,status);
      return json({success:true,message:"User status updated."});
    }
    if(path==="/api/admin/courses"&&request.method==="GET"){
      const {results}=await env.DB.prepare("SELECT c.*, (SELECT COUNT(*) FROM enrollments e WHERE e.course_id=c.id) enrollment_count FROM courses c ORDER BY c.created_at DESC").all();
      return json({success:true,courses:results||[]});
    }
    if(path==="/api/admin/courses"&&request.method==="POST"){
      const b=await request.json(),title=String(b.title||"").trim(),category=String(b.category||"MEP").trim(),description=String(b.description||"").trim(),duration=String(b.duration_label||"").trim(),fee=Number(b.fee_rupees||0),published=b.published?1:0;
      if(!title||title.length>150||!Number.isFinite(fee)||fee<0||fee>10000000) return json({success:false,message:"Enter a course title and valid fee."},400);
      const id=uid(),base=slugify(title)||id.slice(0,8),slug=base+"-"+id.slice(0,6);
      await env.DB.prepare("INSERT INTO courses(id,title,slug,category,description,duration_label,fee_paise,published) VALUES(?,?,?,?,?,?,?,?)").bind(id,title,slug,category,description,duration,Math.round(fee*100),published).run();
      await audit(env,actor,"course.create","course",id,title);
      return json({success:true,message:"Course created.",id},201);
    }
    if(path.startsWith("/api/admin/courses/")&&request.method==="PATCH"){
      const id=path.split("/").pop(),b=await request.json(),title=String(b.title||"").trim(),description=String(b.description||"").trim(),category=String(b.category||"MEP").trim(),duration=String(b.duration_label||"").trim(),fee=Number(b.fee_rupees||0),published=b.published?1:0;
      if(!title||!Number.isFinite(fee)||fee<0||fee>10000000) return json({success:false,message:"Invalid course details."},400);
      const r=await env.DB.prepare("UPDATE courses SET title=?,category=?,description=?,duration_label=?,fee_paise=?,published=? WHERE id=?").bind(title,category,description,duration,Math.round(fee*100),published,id).run();
      if(!r.meta?.changes) return json({success:false,message:"Course not found."},404);
      await audit(env,actor,"course.update","course",id,title);
      return json({success:true,message:"Course updated."});
    }
    if(path==="/api/admin/batches"&&request.method==="GET"){
      const {results}=await env.DB.prepare("SELECT b.*,c.title course_title,u.name teacher_name FROM batches b JOIN courses c ON c.id=b.course_id LEFT JOIN users u ON u.id=b.teacher_id ORDER BY b.start_date DESC").all();
      return json({success:true,batches:results||[]});
    }
    if(path==="/api/admin/batches"&&request.method==="POST"){
      const b=await request.json(),course=String(b.course_id||""),title=String(b.title||"").trim(),start=String(b.start_date||"")||null,end=String(b.end_date||"")||null;
      if(!course||!title) return json({success:false,message:"Course and batch title are required."},400);
      const c=await env.DB.prepare("SELECT id FROM courses WHERE id=?").bind(course).first();
      if(!c) return json({success:false,message:"Selected course not found."},404);
      const id=uid();
      await env.DB.prepare("INSERT INTO batches(id,course_id,title,teacher_id,start_date,end_date,status) VALUES(?,?,?,?,?,?,?)").bind(id,course,title,b.teacher_id||null,start,end,"upcoming").run();
      await audit(env,actor,"batch.create","batch",id,title);
      return json({success:true,message:"Batch created.",id},201);
    }
    return json({success:false,message:"Admin route not found."},404);
   }
   if(path==="/api/courses"&&request.method==="GET"){
    const {results}=await env.DB.prepare("SELECT id,title,slug,category,description,duration_label,fee_paise FROM courses WHERE published=1 ORDER BY created_at DESC").all();
    return json({success:true,courses:results||[]});
   }
   if(path.startsWith("/api/")) return json({success:false,message:"API route not found."},404);
   return env.ASSETS.fetch(request);
  }catch(err){
   if(String(err?.message||"").includes("UNIQUE constraint failed")) return json({success:false,message:"This email or record already exists."},409);
   return json({success:false,message:"Server error. Check Worker logs.",detail:env.ENVIRONMENT==="development"?String(err):undefined},500);
  }
 }
};
