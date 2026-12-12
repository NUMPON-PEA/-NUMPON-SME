// อ่านบิล/ใบเสร็จ/ใบส่งของด้วย Claude (vision) → รายการสินค้า จำนวน ราคาต่อหน่วย
// ตั้งค่า: Supabase Dashboard → Edge Functions → Secrets → ANTHROPIC_API_KEY (จำเป็น)
//          ALLOWED_EMAILS = อีเมลที่ใช้ได้ คั่นด้วยจุลภาค (ไม่ตั้ง = ใช้ได้เฉพาะ numpon.boo.pea@gmail.com)
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MODEL = Deno.env.get("RECEIPT_MODEL") || "claude-sonnet-5-5";
const PROMPT = `You read purchase receipts / delivery notes / invoices (Thai and English; photo may be rotated, skewed or a screenshot).
Extract every purchased product line and return ONLY a JSON object, no prose, in this exact shape:
{"vendor": string|null, "date": "YYYY-MM-DD"|null, "items":[{"code": string|null, "name": string, "unit": string|null, "qty": number, "unit_cost": number, "line_total": number}], "discount": number, "total_payable": number|null}
Rules:
- name: the product name exactly as printed (keep Thai spelling, sizes and specs; join wrapped lines).
- unit_cost: price per ONE unit as printed (before any bill-level discount). qty × unit_cost should equal line_total; if the print is unclear, derive the missing number from the other two.
- code: product code/SKU if printed on that line, else null.
- discount: total bill-level discount as a positive number (0 if none). total_payable: final amount the buyer pays.
- Skip headers, totals, tax lines, payment lines, shipping unless it is a purchased product.
- Convert Thai (Buddhist era) years to Gregorian (subtract 543) for date.
- If you cannot read any product lines return {"items":[]}.`;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const key = Deno.env.get("ANTHROPIC_API_KEY");
  const gkey = Deno.env.get("GEMINI_API_KEY");
  if (!key && !gkey) return json({ error: "ai_not_configured" }, 503);

  // ต้องล็อกอิน และอีเมลต้องอยู่ในรายชื่อที่อนุญาต (กันคนอื่นสมัครแล้วใช้โควตา AI)
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: u, error: ue } = await sb.auth.getUser(token);
  if (ue || !u?.user?.email) return json({ error: "unauthorized" }, 401);
  const allowed = (Deno.env.get("ALLOWED_EMAILS") || "numpon.boo.pea@gmail.com")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(u.user.email.toLowerCase())) return json({ error: "forbidden" }, 403);

  let body: { image?: string; mime?: string };
  try { body = await req.json(); } catch { return json({ error: "bad_request" }, 400); }
  const mime = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(body.mime || "") ? body.mime! : "image/jpeg";
  const img = (body.image || "").replace(/^data:[^,]+,/, "");
  if (!img || img.length > 7_000_000) return json({ error: "image_missing_or_too_large" }, 413);

  let text = "";
  if (gkey) {
    const models = [Deno.env.get("GEMINI_MODEL"), "gemini-3.5-flash", "gemini-3.5-flash-lite"].filter(Boolean) as string[];
    let r: Response | null = null;
    for (const gm of models) {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${gm}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": gkey, "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ inline_data: { mime_type: mime, data: img } }, { text: PROMPT }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0 },
        }),
      });
      if (r.status !== 404) break;
      console.error("gemini model unavailable", gm);
    }
    if (!r || !r.ok) {
      console.error("gemini", r?.status, r ? (await r.text()).slice(0, 300) : "");
      return json({ error: "ai_failed", status: r?.status }, 502);
    }
    const out = await r.json();
    text = (out.candidates?.[0]?.content?.parts || []).map((c: { text?: string }) => c.text || "").join("");
  } else {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 4000,
        messages: [{ role: "user", content: [
          { type: "image", source: { type: "base64", media_type: mime, data: img } },
          { type: "text", text: PROMPT },
        ] }],
      }),
    });
    if (!r.ok) {
      console.error("anthropic", r.status, (await r.text()).slice(0, 300));
      return json({ error: "ai_failed", status: r.status }, 502);
    }
    const out = await r.json();
    text = (out.content || []).map((c: { text?: string }) => c.text || "").join("");
  }
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return json({ error: "ai_bad_output" }, 502);
  try {
    const j = JSON.parse(m[0]);
    const items = (Array.isArray(j.items) ? j.items : []).slice(0, 80).map((x: Record<string, unknown>) => ({
      code: x.code ? String(x.code).slice(0, 40) : null,
      name: String(x.name || "").slice(0, 200),
      unit: x.unit ? String(x.unit).slice(0, 20) : null,
      qty: Number(x.qty) || 0,
      unit_cost: Number(x.unit_cost) || 0,
      line_total: Number(x.line_total) || 0,
    })).filter((x: { name: string; qty: number }) => x.name && x.qty > 0);
    return json({ vendor: j.vendor ?? null, date: j.date ?? null, items, discount: Number(j.discount) || 0, total_payable: j.total_payable == null ? null : Number(j.total_payable) });
  } catch {
    return json({ error: "ai_bad_output" }, 502);
  }
});
