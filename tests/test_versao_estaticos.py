"""R7: o HTML sai com ?v= igual ao hash do arquivo; mudar o arquivo muda a versão."""
import hashlib
import re
import shutil

from ajuda import AUTH
from app import versionar


def _versoes(html):
    return dict(re.findall(r'(?:src|href)="/static/([^"?#]+)\?v=([0-9a-f]+)"', html))


def test_index_usa_o_hash_de_cada_arquivo(client):
    html = client.get("/", auth=AUTH).text
    v = _versoes(html)
    for nome in ("app.js", "app.css", "tokens.css", "sortable.min.js", "favicon.svg"):
        assert nome in v, nome
    from app.main import STATIC_DIR
    assert v["app.js"] == hashlib.sha256((STATIC_DIR / "app.js").read_bytes()).hexdigest()[:12]
    assert all(re.fullmatch(r"[0-9a-f]{12}", valor) for valor in v.values())


def test_login_tambem_sai_versionado(client):
    html = client.get("/login").text
    assert "tokens.css?v=" in html and "?v=2\"" not in html


def test_arquivo_mudou_versao_muda(tmp_path):
    (tmp_path / "a.js").write_text("um", encoding="utf-8")
    (tmp_path / "p.html").write_text('<script src="/static/a.js?v=9"></script><img src="/static/falta.png?v=1">', encoding="utf-8")
    v1 = versionar.html(tmp_path, "p.html")
    assert "/static/falta.png?v=1" in v1  # arquivo que não existe fica como estava
    (tmp_path / "a.js").write_text("dois, com outro tamanho", encoding="utf-8")
    import os
    os.utime(tmp_path / "a.js", ns=(1, 10**18))
    v2 = versionar.html(tmp_path, "p.html")
    assert _versoes(v1)["a.js"] != _versoes(v2)["a.js"]
    versionar._cache.clear()


def test_modulos_do_front_revalidam_e_a_entrada_e_imutavel(client):
    """R8: a entrada sai com ?v= (imutável); os módulos que ela importa vão sem versão (no-cache)."""
    from app.main import STATIC_DIR
    entrada = (STATIC_DIR / "app.js").read_text(encoding="utf-8")
    mods = re.findall(r'^import \* as \w+ from "\./(js/[\w-]+\.js)";$', entrada, re.M)
    assert len(mods) >= 10
    em_disco = sorted("js/" + p.name for p in (STATIC_DIR / "js").glob("*.js"))
    assert sorted(mods) == em_disco  # nenhum módulo órfão nem faltando
    for rel in mods:
        txt = (STATIC_DIR / rel).read_text(encoding="utf-8")
        for dep in re.findall(r'^import \{[^}]*\} from "\./([\w-]+\.js)";$', txt, re.M):
            assert (STATIC_DIR / "js" / dep).exists(), (rel, dep)
        assert "?v=" not in "".join(re.findall(r"^import .*$", txt, re.M)), rel
    r = client.get("/static/" + mods[0], auth=AUTH)
    assert r.status_code == 200 and r.headers["cache-control"] == "no-cache"
    assert "javascript" in r.headers["content-type"]
    v = _versoes(client.get("/", auth=AUTH).text)["app.js"]
    r = client.get("/static/app.js?v=" + v, auth=AUTH)
    assert "immutable" in r.headers["cache-control"]
