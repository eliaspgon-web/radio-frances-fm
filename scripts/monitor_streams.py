#!/usr/bin/env python3
"""Verifica se os streams das rádios estão no ar e avisa quando algum cai ou volta.

Lê as rádios de data/config.json (rádio nova do painel entra sozinha) e grava o
resultado em data/status-streams.json (o painel mostra). Avisos: app ntfy no
celular e e-mail, configurados no painel (config.json → "monitor").
"""
import json, time, urllib.request, urllib.parse, datetime, os, sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = os.path.join(RAIZ, "data", "config.json")
EST = os.path.join(RAIZ, "data", "status-streams.json")
FUSO = datetime.timezone(datetime.timedelta(hours=-3))

def normal(u):
    u = (u or "").strip()
    if not u: return ""
    if "://" not in u: u = "https://" + u.lstrip("/")
    return u

def testar(url):
    motivo = "não conectou"
    for tentativa in (1, 2):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "FrancesFM-Monitor/1.0", "Icy-MetaData": "0"})
            with urllib.request.urlopen(req, timeout=12) as r:
                if r.status >= 400: raise IOError("HTTP %s" % r.status)
                if r.read(2048): return True, ""
                motivo = "sem áudio"
        except Exception as e:
            motivo = str(getattr(e, "reason", "") or e)[:80] or "não conectou"
        if tentativa == 1: time.sleep(5)
    return False, motivo

def avisar(mon, titulo, msg, caiu):
    topico = (mon.get("ntfy") or "").strip()
    if not topico: return
    h = {"Title": titulo.encode("utf-8"), "Priority": "urgent" if caiu else "default",
         "Tags": "rotating_light" if caiu else "white_check_mark", "Click": "https://francesfm.com.br/#admin"}
    destino = (mon.get("email") or "").strip()
    if destino: h["Email"] = destino
    try:
        urllib.request.urlopen(urllib.request.Request("https://ntfy.sh/" + urllib.parse.quote(topico), data=msg.encode("utf-8"), headers=h, method="POST"), timeout=15)
    except Exception as e:
        print("aviso falhou:", e, file=sys.stderr)

def main():
    cfg = json.load(open(CFG, encoding="utf-8"))
    mon = cfg.get("monitor") or {}
    if mon.get("ativo") is False:
        print("Monitor desligado no painel."); return
    try: antes = json.load(open(EST, encoding="utf-8")).get("radios", {})
    except Exception: antes = {}
    agora = datetime.datetime.now(FUSO)
    novo = {}
    for r in cfg.get("radios", []):
        if r.get("ativo") is False or not r.get("stream"): continue
        url = normal(r["stream"])
        ok, motivo = testar(url)
        a = antes.get(r["id"])
        desde = a["desde"] if a and a.get("ok") == ok else agora.isoformat(timespec="seconds")
        novo[r["id"]] = {"nome": r.get("nome", r["id"]), "ok": ok, "motivo": motivo, "desde": desde}
        hora = agora.strftime("%H:%M")
        if ok and a and not a.get("ok"):
            avisar(mon, "Voltou: " + r["nome"], "%s voltou ao ar às %s." % (r["nome"], hora), False)
        elif not ok and (not a or a.get("ok")):
            avisar(mon, "Caiu: " + r["nome"], "%s saiu do ar às %s (%s).\n%s" % (r["nome"], hora, motivo, url), True)
        print(("OK   " if ok else "CAIU ") + r.get("nome", ""), motivo)
    if novo != antes:   # grava só quando algo mudou (evita publicar o site à toa)
        json.dump({"verificado": agora.isoformat(timespec="seconds"), "radios": novo}, open(EST, "w", encoding="utf-8"), ensure_ascii=False, indent=2)

if __name__ == "__main__":
    main()
