import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret" };
const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });
const PUB_KEY = "sb_publishable_jSPNkpMdoBRbDUmmylCfRw_3pKtwotM";
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  let step = "start";
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!sk) return out({ error: "SUPABASE_SERVICE_ROLE_KEY مش موجود" }, 500);
    const db = createClient(url, sk);
    const input = await req.json().catch(() => ({}));
    let title = "", body = "", targetEmail = "";
    step = "auth";
    if (input.mode === "auto") {
      const cron = Deno.env.get("CRON_SECRET");
      if (!cron || req.headers.get("x-cron-secret") !== cron) return out({ error: "forbidden" }, 403);
      const { data: st } = await db.from("settings").select("key,value").in("key", ["auto_push", "auto_push_title", "auto_push_body"]);
      const S: Record<string, any> = {};
      (st ?? []).forEach((r: any) => (S[r.key] = r.value));
      if (S.auto_push === false) return out({ auto: true, skipped: "off" });
      const now = new Date(), iso = now.toISOString();
      const cutoff = new Date(now.getTime() - 15 * 60000).toISOString();
      const { data: qs, error: qe } = await db.from("questions").update({ notified_at: iso })
        .is("notified_at", null).lte("opens_at", iso).gte("opens_at", cutoff).gt("closes_at", iso).select("id");
      if (qe) return out({ error: "claim failed: " + qe.message }, 500);
      if (!qs?.length) return out({ auto: true, due: 0 });
      title = S.auto_push_title || "سؤال اليوم نزل 🌙";
      body = S.auto_push_body || "ادخل جاوب دلوقتي وخد النقاط.";
    } else {
      const user = createClient(url, PUB_KEY, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
      const { data: ok, error: e1 } = await user.rpc("is_admin");
      if (e1) return out({ error: "فحص الأدمن فشل: " + e1.message }, 500);
      if (ok !== true) return out({ error: "الحساب ده مش أدمن" }, 403);
      title = input.title; body = input.body; targetEmail = (input.email ?? "").trim();
    }
    step = "vapid";
    const pub = Deno.env.get("VAPID_PUBLIC"), pri = Deno.env.get("VAPID_PRIVATE");
    if (!pub || !pri) return out({ error: "مفاتيح VAPID ناقصة في Secrets" }, 500);
    webpush.setVapidDetails("mailto:hodaalsawy3@gmail.com", pub, pri);
    step = "inbox";
    let uid: string | null = null;
    if (targetEmail) {
      const { data: u } = await db.rpc("uid_by_email", { p_email: targetEmail });
      if (!u) return out({ error: "مفيش حساب بالإيميل ده" }, 404);
      uid = u as string;
    }
    const { error: ie } = await db.from("notifications").insert({ user_id: uid, title, body });
    if (ie) return out({ error: "حفظ الإشعار في الصندوق فشل: " + ie.message }, 500);
    step = "subs";
    const subs: any[] = [];
    for (let from = 0; ; from += 1000) {
      let q = db.from("push_subs").select("id,endpoint,p256dh,auth"); if (uid) q = q.eq("user_id", uid);
      const { data, error } = await q.range(from, from + 999);
      if (error) return out({ error: "قراءة الاشتراكات فشلت: " + error.message }, 500);
      if (!data?.length) break;
      subs.push(...data);
      if (data.length < 1000) break;
    }
    step = "send";
    const payload = JSON.stringify({ title, body, url: "./" });
    let sent = 0, lastErr = ""; const dead: number[] = [];
    for (let i = 0; i < subs.length; i += 100) {
      await Promise.all(subs.slice(i, i + 100).map(async (s) => {
        try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: "high" }); sent++; }
        catch (e: any) {
          if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.id);
          else lastErr = `${e.statusCode ?? ""} ${e.body ?? e.message ?? e}`;
        }
      }));
    }
    if (dead.length) await db.from("push_subs").delete().in("id", dead);
    return out({ sent, total: subs.length, removed: dead.length, failed: subs.length - sent - dead.length, lastErr, auto: input.mode === "auto", inbox: true });
  } catch (e) { return out({ error: `خطأ في خطوة ${step}: ${String(e)}` }, 500); }
});
