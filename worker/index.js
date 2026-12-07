/* Cloudflare Worker entry: serves the static site from Workers Static Assets
   and runs the HattorIA endpoint (api/hattoria.js, written for Node req/res)
   through a small adapter that streams its NDJSON output. */
import hattoria from "../api/hattoria.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/hattoria") return runNodeHandler(hattoria, request, ctx);
    return env.ASSETS.fetch(request);
  },
};

async function runNodeHandler(handler, request, ctx) {
  const text = request.method === "POST" ? await request.text() : "";
  let body = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = {}; }
  const headers = Object.fromEntries(request.headers);
  headers["x-forwarded-for"] = request.headers.get("cf-connecting-ip") || headers["x-forwarded-for"] || "";
  const req = { method: request.method, headers, body, socket: {} };

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  let resolveResponse, started = false, ended = false;
  const responded = new Promise((r) => { resolveResponse = r; });
  const outHeaders = new Headers();
  const start = () => { if (!started) { started = true; resolveResponse(new Response(readable, { status: res.statusCode, headers: outHeaders })); } };
  const res = {
    statusCode: 200,
    setHeader(k, v) { outHeaders.set(k, String(v)); },
    write(chunk) { start(); writer.write(typeof chunk === "string" ? enc.encode(chunk) : chunk).catch(() => {}); return true; },
    end(chunk) { if (ended) return; ended = true; if (chunk != null) res.write(chunk); start(); writer.close().catch(() => {}); },
  };

  const run = Promise.resolve().then(() => handler(req, res)).catch((err) => {
    console.error(JSON.stringify({ evt: "hattoria_crash", msg: String(err && err.message || err) }));
    if (!started) { res.statusCode = 500; outHeaders.set("Content-Type", "application/json"); }
    if (!ended) res.end(started ? "" : JSON.stringify({ error: "server_error" }));
  }).finally(() => { if (!ended) res.end(); });
  ctx.waitUntil(run);
  return responded;
}
