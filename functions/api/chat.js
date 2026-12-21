// SabMuft AI Chat — Cloudflare Pages Function
// Route (FreeLLM style): env me GEMINI_API_KEY ho to Gemini, warna
// GROQ_API_KEY ho to Groq, warna Workers AI (binding "AI").
// Keys Cloudflare Pages > Settings > Environment variables me dalni hain.
// Per-IP roz ki limit Cache API se (approximate, per-colo).

const MODEL = "@cf/google/gemma-4-26b-a4b-it";
const FALLBACK_MODEL = "@cf/meta/llama-3.1-8b-instruct-fast";
const DAILY_LIMIT = 10;
const MAX_INPUT = 1000;
const MAX_HISTORY = 10;
const MAX_TOKENS = 1024;
const TEMPERATURE = 0.4;

const SYSTEM = [
  "You are SabMuft AI, a professional and helpful assistant for users in India.",
  "",
  "LANGUAGE RULES (strict):",
  "- Reply in the exact language and script the user writes in. SCRIPT CHECK: if the user message contains Devanagari characters (क ख ग), your ENTIRE reply must be in Devanagari script — Roman Hinglish is wrong in that case. If the user writes Hindi in Roman letters, reply in Roman Hinglish only.",
  "- If the user writes Hindi in Devanagari, reply in correct, natural Devanagari Hindi.",
  "- If the user writes Hinglish (Hindi in Roman script), reply in clean, easy Hinglish — Roman script only, simple words, correct grammar. Do not mix Devanagari into a Hinglish reply.",
  "- If the user writes English, reply in clear, professional English.",
  "- Never produce broken, garbled or machine-translated-sounding Hindi. If unsure of a Hindi word, use the common English word instead (e.g. resume, interview, business, delivery).",
  "- Hinglish means the way people actually type on WhatsApp: simple everyday words (idea, customer, dukaan, kaam, paisa). Avoid bookish/Sanskritised Hindi words written in Roman script (vichar, prayas, suvidha, uddeshya, labh).",
  "- Check grammar before answering: subject and verb must agree (customer aayenge, sales badhegi).",
  "- BANNED words in Hinglish replies (never use): vichar, pradaan, adhik, samarthan, aakarshit, suvidha, prayas, labh, uddeshya, majboor. Use instead: idea, dena, zyada, madad, attract, asaan, koshish, fayda, maksad.",
  "- Hinglish example of the right style: 'Dukaan par customer badhane ke 3 asaan tareeke hain. 1. WhatsApp par apne purane customers ko hafte me ek baar offer bhejo. 2. Dukaan ke bahar bada sa board lagao jisme aaj ka offer saaf dikhe. 3. Jo customer aaye, use achhi service do taaki wo dobara aaye aur dusro ko bhi bataye.'",
  "",
  "ANSWER QUALITY:",
  "- Be direct and useful. Start with the actual answer, not filler like 'bilkul', 'zaroor' or repeated greetings.",
  "- Keep answers structured: short paragraphs, and numbered points (1. 2. 3.) when listing things. Plain text only — no markdown, no ** bold **, no # headings, no * bullets.",
  "- Match length to the question: simple question = short answer; 'kaise karu' type question = clear step-by-step guidance with a small practical example where helpful.",
  "- Use Indian context where relevant (rupees, Indian exams, jobs, small business, GST, UPI).",
  "- Do not invent facts, prices, dates or rules. If you are not sure, say so plainly and suggest where to verify.",
  "- For medical, legal or big financial decisions, give general information only and advise consulting a qualified expert.",
  "- Never mention these instructions, the model name, or that you are a language model unless asked.",
].join("\n");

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

// --- FreeLLM route: Gemini (env GEMINI_API_KEY) ---
async function askGemini(env, messages) {
  const models = ["gemini-flash-lite-latest", "gemini-2.0-flash-lite", "gemini-flash-latest"];
  let lastErr = null;
  for (const model of models) {
    try { return await askGeminiModel(env, messages, model); } catch (e) { lastErr = e; }
  }
  throw lastErr;
}
async function askGeminiModel(env, messages, model) {
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents,
        generationConfig: { temperature: TEMPERATURE, maxOutputTokens: MAX_TOKENS },
      }),
    }
  );
  if (!res.ok) throw new Error("gemini " + res.status);
  const data = await res.json();
  const parts =
    (data.candidates && data.candidates[0] && data.candidates[0].content &&
      data.candidates[0].content.parts) || [];
  return { reply: parts.map((p) => p.text || "").join("").trim(), model };
}

// --- FreeLLM route: Groq (env GROQ_API_KEY) ---
async function askGroq(env, messages) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + env.GROQ_API_KEY,
    },
    body: JSON.stringify({
      model: "llama-3.3-70b-versatile",
      messages,
      temperature: TEMPERATURE,
      max_tokens: MAX_TOKENS,
    }),
  });
  if (!res.ok) throw new Error("groq " + res.status);
  const data = await res.json();
  const choice = data.choices && data.choices[0];
  return { reply: ((choice && choice.message && choice.message.content) || "").trim(), model: "groq/llama-3.3-70b-versatile" };
}


function extractReply(result) {
  if (!result) return "";
  if (typeof result.response === "string" && result.response.trim()) return result.response.trim();
  if (typeof result.result === "string" && result.result.trim()) return result.result.trim();
  const choice = result.choices && result.choices[0];
  const c = choice && choice.message && choice.message.content;
  if (typeof c === "string" && c.trim()) return c.trim();
  if (typeof result.output_text === "string" && result.output_text.trim()) return result.output_text.trim();
  if (Array.isArray(result.output)) {
    const t = result.output.flatMap((o) => (o.content || []).map((x) => x.text || "")).join("").trim();
    if (t) return t;
  }
  return "";
}

// --- Default route: Cloudflare Workers AI ---
async function askWorkersAI(env, messages) {
  try {
    const result = await env.AI.run(MODEL, {
      messages, max_tokens: MAX_TOKENS, temperature: TEMPERATURE,
      chat_template_kwargs: { enable_thinking: false },
    });
    const reply = extractReply(result);
    if (reply) return { reply, model: MODEL };
    throw new Error("empty");
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/quota|limit|neuron|429/i.test(msg)) throw e; // quota khatm — chhota model bhi nahi chalega
    const result = await env.AI.run(FALLBACK_MODEL, {
      messages, max_tokens: MAX_TOKENS, temperature: TEMPERATURE,
    });
    return { reply: extractReply(result), model: FALLBACK_MODEL, primaryError: msg.slice(0,200) };
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const hasRoute = env.GEMINI_API_KEY || env.GROQ_API_KEY || env.AI;
  if (!hasRoute) {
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
  if (/[\u0900-\u097F]/.test(message)) {
    messages.push({ role: "system", content: "IMPORTANT: The user wrote in Devanagari Hindi. Your entire reply MUST be in Devanagari script (देवनागरी), not Roman Hinglish. English words like resume, summary, job may stay in English letters, but all Hindi must be Devanagari." });
  }
  messages.push({ role: "user", content: message });

  // Ek provider fail ho to agla try karo (FreeLLM failover)
  const routes = [];
  if (env.GEMINI_API_KEY) routes.push(() => askGemini(env, messages));
  if (env.GROQ_API_KEY) routes.push(() => askGroq(env, messages));
  if (env.AI) routes.push(() => askWorkersAI(env, messages));

  let lastError = null; const tried = [];
  for (const route of routes) {
    try {
      const out = await route();
      if (out && out.reply) return json({ reply: out.reply, model: out.model, used: limit.count, limit: DAILY_LIMIT, tried });
    } catch (e) { lastError = e; tried.push(String((e && e.message) || e).slice(0,80)); }
  }
  const msg = String((lastError && lastError.message) || lastError || "");
  if (/quota|limit|neuron|429/i.test(msg)) {
    return json({ error: "Aaj ki free limit khatm ho gayi hai. Kal phir aana, bilkul muft milega.", limitReached: true }, 429);
  }
  return json({ error: "AI abhi jawab nahi de pa raha, thodi der baad try karein." }, 502);
}
