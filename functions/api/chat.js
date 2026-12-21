// SabMuft AI Chat — Cloudflare Pages Function
// Workers AI binding "AI" chahiye (wrangler.toml / dashboard).
// Per-IP roz ki limit Cache API se (approximate, per-colo).

const MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";
const DAILY_LIMIT = 20;
const MAX_INPUT = 1000;
const MAX_HISTORY = 10;

const SYSTEM =
  "Tum SabMuft ke dostana AI assistant ho. User jis bhasha me likhe, usi me jawab do — Hinglish (Roman Hindi) likhe to Hinglish me, Hindi likhe to Hindi me, English likhe to English me. Jawab chhota, saaf aur kaam ka rakho. Roz-marra ke sawaal, padhai, naukri, dukaan/business aur aam jaankari me madad karo. Galat jaankari mat do; pakka na pata ho to saaf bolo. Medical, legal ya paiso ke bade faislo par expert se salah lene ko kaho.";

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function checkLimit(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const day = new Date().toISOString().slice(0, 10);
  const key = new Request("https://sabmuft.in/__ai-limit/" + day + "/" + encodeURIComponent(ip));
  const cache = caches.default;
  let count = 0;
  try {
    const hit = await cache.match(key);
    if (hit) count = parseInt(await hit.text(), 10) || 0;
  } catch (e) { /* cache na mile to aage badho */ }
  if (count >= DAILY_LIMIT) return { ok: false, count };
  try {
    await cache.put(key, new Response(String(count + 1), {
      headers: { "Cache-Control": "max-age=90000" },
    }));
  } catch (e) { /* ignore */ }
  return { ok: true, count: count + 1 };
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.AI) {
    return json({ error: "AI abhi setup ho raha hai, thodi der baad try karein." }, 503);
  }
  let body;
  try { body = await request.json(); } catch (e) {
    return json({ error: "Message samajh nahi aaya, dobara bhejein." }, 400);
  }
  const message = String(body.message || "").trim().slice(0, MAX_INPUT);
  if (!message) return json({ error: "Pehle kuch likhein, phir bhejein." }, 400);

  const limit = await checkLimit(request);
  if (!limit.ok) {
    return json({ error: "Aaj ki free limit khatm ho gayi hai. Kal phir aana, bilkul muft milega.", limitReached: true }, 429);
  }

  const history = Array.isArray(body.history) ? body.history.slice(-MAX_HISTORY) : [];
  const messages = [{ role: "system", content: SYSTEM }];
  for (const h of history) {
    if (h && (h.role === "user" || h.role === "assistant") && typeof h.content === "string") {
      messages.push({ role: h.role, content: h.content.slice(0, MAX_INPUT) });
    }
  }
  messages.push({ role: "user", content: message });

  try {
    const result = await env.AI.run(MODEL, { messages, max_tokens: 512, temperature: 0.7 });
    const reply = (result && (result.response || result.result)) || "";
    if (!reply) return json({ error: "AI se jawab nahi aaya, dobara try karein." }, 502);
    return json({ reply: String(reply).trim(), used: limit.count, limit: DAILY_LIMIT });
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/quota|limit|neuron|429/i.test(msg)) {
      return json({ error: "Aaj ki free limit khatm ho gayi hai. Kal phir aana, bilkul muft milega.", limitReached: true }, 429);
    }
    return json({ error: "AI abhi jawab nahi de pa raha, thodi der baad try karein." }, 502);
  }
}
