// Monitor dos streams da Rede Francês FM — Cloudflare Worker com Cron (a cada 1 minuto).
// Lê a lista de rádios do próprio site (data/config.json): rádio nova cadastrada no painel
// entra no monitor sozinha. Quando um stream cai (ou volta), avisa no celular (app ntfy)
// e por e-mail. Variáveis: NTFY_TOPIC, EMAIL (opcional), CONFIG_URL (opcional). KV: STATUS.
const CONFIG_PADRAO = "https://francesfm.com.br/data/config.json";

async function testar(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: "follow", headers: { "User-Agent": "FrancesFM-Monitor/1.0", "Icy-MetaData": "0" } });
    if (!r.ok || !r.body) return { ok: false, motivo: "HTTP " + r.status };
    const leitor = r.body.getReader();
    const { value } = await leitor.read();
    leitor.cancel().catch(() => {});
    return value && value.length ? { ok: true } : { ok: false, motivo: "sem áudio" };
  } catch (e) {
    return { ok: false, motivo: e.name === "AbortError" ? "sem resposta em 10 s" : "não conectou" };
  } finally { clearTimeout(t); }
}

async function avisar(env, titulo, msg, caiu) {
  if (!env.NTFY_TOPIC) return;
  const h = { Title: titulo, Priority: caiu ? "urgent" : "default", Tags: caiu ? "rotating_light" : "white_check_mark", Click: "https://francesfm.com.br/#admin" };
  if (env.EMAIL) h.Email = env.EMAIL;
  await fetch("https://ntfy.sh/" + encodeURIComponent(env.NTFY_TOPIC), { method: "POST", headers: h, body: msg }).catch(() => {});
}

async function verificar(env) {
  const cfg = await (await fetch((env.CONFIG_URL || CONFIG_PADRAO) + "?t=" + Date.now(), { cf: { cacheTtl: 0 } })).json();
  const radios = (cfg.radios || []).filter((r) => r.ativo !== false && r.stream);
  const agora = new Date().toISOString();
  const res = await Promise.all(radios.map(async (r) => {
    const url = /^[a-z]+:\/\//i.test(r.stream) ? r.stream.replace(/^http:\/\//i, "https://") : "https://" + r.stream;
    let x = await testar(url);
    if (!x.ok) { await new Promise((ok) => setTimeout(ok, 4000)); x = await testar(url); }   // confirma antes de avisar
    const chave = "st:" + r.id, antes = env.STATUS ? JSON.parse((await env.STATUS.get(chave)) || "null") : null;
    const est = { nome: r.nome, ok: x.ok, motivo: x.motivo || "", desde: antes && antes.ok === x.ok ? antes.desde : agora, visto: agora };
    if (env.STATUS) await env.STATUS.put(chave, JSON.stringify(est));
    const hora = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Maceio" });
    if (antes && antes.ok && !x.ok) await avisar(env, "🔴 Caiu: " + r.nome, `${r.nome} saiu do ar às ${hora} (${x.motivo}).\n${url}`, true);
    if (antes && !antes.ok && x.ok) await avisar(env, "🟢 Voltou: " + r.nome, `${r.nome} voltou ao ar às ${hora}.`, false);
    if (!antes && !x.ok) await avisar(env, "🔴 Fora do ar: " + r.nome, `${r.nome} está fora do ar (${x.motivo}).\n${url}`, true);
    return Object.assign({ id: r.id }, est);
  }));
  if (env.STATUS) await env.STATUS.put("ultimo", JSON.stringify({ verificado: agora, radios: res }));
  return { verificado: agora, radios: res };
}

export default {
  async scheduled(evento, env, ctx) { ctx.waitUntil(verificar(env)); },
  async fetch(req, env) {
    const cors = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
    const u = new URL(req.url);
    if (u.pathname === "/teste-aviso") { await avisar(env, "✅ Teste do monitor Francês FM", "Se você recebeu esta mensagem, os avisos de queda estão funcionando.", false); return new Response('{"enviado":true}', { headers: cors }); }
    if (u.pathname === "/agora") return new Response(JSON.stringify(await verificar(env)), { headers: cors });
    const ult = env.STATUS ? await env.STATUS.get("ultimo") : null;
    return new Response(ult || '{"verificado":null,"radios":[]}', { headers: cors });
  },
};
