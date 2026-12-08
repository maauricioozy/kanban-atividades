"""Prints de todas as telas, nos dois temas e em 1440 e 390 px, contra uma instância LOCAL.

Uso: python tests/prints_telas.py http://127.0.0.1:8078 <pasta_saida>
Grava <tela>-<tema>-<largura>.png e um console.json com os erros de console por print.
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8078"
SAIDA = Path(sys.argv[2] if len(sys.argv) > 2 else "shots-telas")
SAIDA.mkdir(parents=True, exist_ok=True)
TELAS = ["board", "hoje", "triagem", "delegadas", "recorrencias", "metricas", "arquivadas"]
LARGURAS = {1440: (1440, 900), 390: (390, 844)}


def main() -> None:
    erros_por_print = {}
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="msedge", headless=True)
        for tema in ("light", "dark"):
            for largura, (w, h) in LARGURAS.items():
                movel = largura < 768
                ctx = b.new_context(viewport={"width": w, "height": h}, is_mobile=movel, has_touch=movel,
                                    device_scale_factor=1)
                ctx.add_init_script(f"try {{ localStorage.setItem('kanban-tema', '{tema}'); }} catch (e) {{}}")
                p = ctx.new_page()
                erros = []
                p.on("console", lambda m: erros.append(m.text) if m.type == "error" else None)
                p.on("pageerror", lambda e: erros.append("pageerror: " + str(e)))
                p.goto(BASE + "/")
                p.wait_for_selector(".card", state="attached", timeout=15000)
                p.wait_for_timeout(900)
                for tela in TELAS:
                    erros.clear()
                    p.evaluate(f"irPara('{tela}')")
                    p.wait_for_timeout(1500)
                    # Espera o esqueleto sair (a Triagem consulta a fonte de reuniões e demora mais).
                    try:
                        p.wait_for_function("!document.querySelector('.visao:not([hidden]) .esq, .visao:not([hidden]) .esq-linha')", timeout=12000)
                    except Exception:
                        pass
                    nome = f"{tela}-{tema}-{largura}"
                    p.screenshot(path=str(SAIDA / f"{nome}.png"), full_page=True)
                    erros_por_print[nome] = list(erros)
                # Drawer de nova atividade
                erros.clear()
                p.evaluate("irPara('board')")
                p.wait_for_timeout(500)
                p.keyboard.press("n")
                p.wait_for_timeout(800)
                nome = f"drawer-{tema}-{largura}"
                p.screenshot(path=str(SAIDA / f"{nome}.png"))
                erros_por_print[nome] = list(erros)
                # Paleta de comandos com uma busca e o segundo resultado realçado
                erros.clear()
                p.keyboard.press("Escape")
                p.wait_for_timeout(500)
                p.keyboard.press("Control+k")
                p.wait_for_timeout(300)
                p.keyboard.type("drive")
                p.keyboard.press("ArrowDown")
                p.wait_for_timeout(400)
                nome = f"paleta-{tema}-{largura}"
                p.screenshot(path=str(SAIDA / f"{nome}.png"))
                erros_por_print[nome] = list(erros)
                ctx.close()
        # Login
        ctx = b.new_context(viewport={"width": 1440, "height": 900})
        p = ctx.new_page()
        p.goto(BASE + "/login")
        p.wait_for_timeout(800)
        p.screenshot(path=str(SAIDA / "login-light-1440.png"))
        ctx.close()
        b.close()
    (SAIDA / "console.json").write_text(json.dumps(erros_por_print, ensure_ascii=False, indent=2), encoding="utf-8")
    total = sum(len(v) for v in erros_por_print.values())
    print(f"{len(erros_por_print) + 1} prints em {SAIDA}; erros de console: {total}")
    for k, v in erros_por_print.items():
        if v:
            print(" ", k, v[:3])


if __name__ == "__main__":
    main()
