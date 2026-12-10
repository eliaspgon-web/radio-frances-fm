#!/usr/bin/env python3
"""Verifica se os streams das rádios estão no ar e avisa quando algum cai ou volta.

Lê as rádios de data/config.json (rádio nova do painel entra sozinha) e grava o
resultado em data/status-streams.json (o painel mostra). Avisos: app ntfy no
celular e e-mail, configurados no painel (config.json → "monitor").
"""
import json, time, urllib.request, urllib.parse, datetime, os, sys, subprocess
from concurrent.futures import ThreadPoolExecutor

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = os.path.join(RAIZ, "data", "config.json")
EST = os.path.join(RAIZ, "data", "status-streams.json")
FUSO = datetime.timezone(datetime.timedelta(hours=-3))

def normal(u):
    u = (u or "").strip()
    if not u: return ""
    if "://" not in u: u = "https://" + u.lstrip("/")
    return u

def testar(url, tentativas=2):
    motivo = "não conectou"
    for tentativa in range(1, tentativas + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "FrancesFM-Monitor/1.0", "Icy-MetaData": "0"})
            with urllib.request.urlopen(req, timeout=12) as r:
                if r.status >= 400: raise IOError("HTTP %s" % r.status)
                if r.read(2048): return True, ""
                motivo = "sem áudio"
        except Exception as e:
            motivo = str(getattr(e, "reason", "") or e)[:80] or "não conectou"
        if tentativa < tentativas: time.sleep(4)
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

def salvar_git(msg):
    """Publica data/status-streams.json (só roda dentro do GitHub Actions)."""
    if not os.environ.get("GITHUB_ACTIONS"): return
    try:
        subprocess.run(["git", "add", "data/status-streams.json"], cwd=RAIZ, check=True)
        if subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=RAIZ).returncode == 0: return
        subprocess.run(["git", "-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com", "commit", "-qm", msg], cwd=RAIZ, check=True)
        for _ in range(3):
            subprocess.run(["git", "pull", "--rebase", "-q"], cwd=RAIZ)
            if subprocess.run(["git", "push", "-q"], cwd=RAIZ).returncode == 0: return
            time.sleep(3)
    except Exception as e:
        print("não publicou o status:", e, file=sys.stderr)

def rodada(antes):
    cfg = json.load(open(CFG, encoding="utf-8"))
    mon = cfg.get("monitor") or {}
    if mon.get("ativo") is False:
        print("Monitor desligado no painel."); return antes, False
    radios = [r for r in cfg.get("radios", []) if r.get("ativo") is not False and r.get("stream")]
    with ThreadPoolExecutor(max_workers=10) as ex:
        resultados = list(ex.map(lambda r: testar(normal(r["stream"])), radios))
    agora = datetime.datetime.now(FUSO)
    novo = {}
    for r, (ok, motivo) in zip(radios, resultados):
        url = normal(r["stream"])
        a = antes.get(r["id"])
        desde = a["desde"] if a and a.get("ok") == ok else agora.isoformat(timespec="seconds")
        novo[r["id"]] = {"nome": r.get("nome", r["id"]), "ok": ok, "motivo": motivo, "desde": desde}
        hora = agora.strftime("%H:%M:%S")
        if ok and a and not a.get("ok"):
            avisar(mon, "Voltou: " + r["nome"], "%s voltou ao ar às %s." % (r["nome"], hora), False)
        elif not ok and (not a or a.get("ok")):
            avisar(mon, "Caiu: " + r["nome"], "%s saiu do ar às %s (%s).\n%s" % (r["nome"], hora, motivo, url), True)
    mudou = {k: v["ok"] for k, v in novo.items()} != {k: v.get("ok") for k, v in antes.items()}
    if mudou or not os.path.exists(EST):
        json.dump({"verificado": agora.isoformat(timespec="seconds"), "radios": novo}, open(EST, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(agora.strftime("%H:%M:%S"), " ".join(("OK " if v["ok"] else "CAIU ") + k for k, v in novo.items()))
    return novo, mudou

def main():
    # INTERVALO: segundos entre verificações; DURACAO: quanto tempo esta execução fica vigiando.
    intervalo = int(os.environ.get("INTERVALO", "0") or 0)
    duracao = int(os.environ.get("DURACAO", "0") or 0)
    try: antes = json.load(open(EST, encoding="utf-8")).get("radios", {})
    except Exception: antes = {}
    inicio = ultimo_pull = time.time()
    while True:
        t0 = time.time()
        antes, mudou = rodada(antes)
        if mudou: salvar_git("Status dos streams atualizado")
        if not intervalo or time.time() - inicio + intervalo > duracao: break
        if time.time() - ultimo_pull > 300 and os.environ.get("GITHUB_ACTIONS"):   # pega rádios novas do painel
            subprocess.run(["git", "pull", "--rebase", "-q"], cwd=RAIZ); ultimo_pull = time.time()
        time.sleep(max(1, intervalo - (time.time() - t0)))

if __name__ == "__main__":
    main()
