"""Gera um banco demo com volume real para medir fluidez e tirar prints.

Uso:  KANBAN_DB=data/demo.db python scripts/seed_demo.py [--total 300] [--finalizadas 80]
Nunca aponte para o banco de produção: o script recusa se o arquivo já tiver cards.
Clientes e títulos são fictícios.
"""
import argparse
import os
import random
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import config, db, regras  # noqa: E402

TITULOS = [
    "Revisar campanha de pesquisa", "Roteiro do Reel da semana", "Ajustar orçamento diário",
    "Relatório mensal de ativação", "Responder briefing do cliente", "Subir criativos novos",
    "Conferir conversões no GA4", "Negativar termos de busca", "Atualizar landing page",
    "Reunião de alinhamento", "Planejar calendário editorial", "Auditar conta Meta",
    "Enviar proposta comercial", "Conferir pagamento da fatura", "Gravar vídeo com avatar",
    "Organizar pasta do Drive", "Configurar tag de conversão", "Revisar textos do site",
    "Montar dashboard de leads", "Treinar equipe no processo novo",
]
CLIENTES = {k: ["Oficina Âmbar", "Ateliê Kiwi", "Estúdio Prisma"] for k in config.ESPACOS}
PRIORIDADES = ["P1", "P2", "P2", "P3", "P3", "P3", "P4", "P4"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--total", type=int, default=300)
    ap.add_argument("--finalizadas", type=int, default=80)
    ap.add_argument("--semente", type=int, default=7)
    a = ap.parse_args()
    if not os.environ.get("KANBAN_DB"):
        sys.exit("Defina KANBAN_DB para um arquivo demo.")
    random.seed(a.semente)
    db.init_db()
    hoje = date.fromisoformat(config.hoje_iso())
    with db.conectar() as conn:
        if conn.execute("SELECT COUNT(*) FROM atividades").fetchone()[0]:
            sys.exit("O banco já tem cards: use um arquivo novo.")
        plano = (
            ["em_execucao"] * 3
            + ["travada"] * 12
            + ["priorizada"] * 35
            + ["finalizada"] * a.finalizadas
        )
        plano += ["banco"] * max(0, a.total - len(plano))
        for i, estado in enumerate(plano):
            agencia = random.choice(list(CLIENTES))
            prazo = hoje + timedelta(days=random.randint(-12, 30))
            c = {
                "titulo": f"{random.choice(TITULOS)} #{i + 1}",
                "descricao": "Contexto de exemplo para o card." if i % 3 == 0 else "",
                "prompt": "Prompt de exemplo com instruções." if i % 7 == 0 else "",
                "estado": estado,
                "prioridade": random.choice(PRIORIDADES),
                "agencia": agencia,
                "cliente": random.choice(CLIENTES[agencia]),
                "previsao_conclusao": prazo.isoformat(),
            }
            if estado == "travada":
                c["motivo_bloqueio"] = "Esperando retorno do cliente"
                c["condicao_desbloqueio"] = "Cliente mandar o material"
                c["data_revisao"] = (hoje + timedelta(days=random.randint(-5, 7))).isoformat()
            card = regras._inserir(conn, c, "demo", commit=False)
            if estado == "finalizada":
                dia = hoje - timedelta(days=random.randint(0, 13))
                conn.execute(
                    "UPDATE atividades SET data_conclusao = ? WHERE id = ?",
                    (dia.isoformat(), card["id"]),
                )
        conn.commit()
        banco = [r[0] for r in conn.execute("SELECT id FROM atividades WHERE estado='banco' ORDER BY id")]
        for i, aid in enumerate(banco[:10]):
            checkin = (hoje + timedelta(days=random.randint(-3, 6))).isoformat()
            regras.delegar_atividade(conn, aid, regras.RESPONSAVEIS[i % len(regras.RESPONSAVEIS)], checkin, "demo")
        for aid in banco[10:40]:
            dia = (hoje - timedelta(days=random.randint(15, 90))).isoformat()
            conn.execute(
                "UPDATE atividades SET estado='arquivada', data_conclusao=?, arquivada_em=? WHERE id=?",
                (dia, dia, aid),
            )
        conn.commit()
        from app import recorrencia  # noqa: E402

        prior = [r[0] for r in conn.execute("SELECT id FROM atividades WHERE estado='priorizada' ORDER BY id")]
        for aid, cad in zip(prior[:4], ["semanal", "quinzenal", "mensal", "semanal"]):
            recorrencia.criar_regra(conn, aid, cad)
        conn.commit()
        for estado, n in conn.execute("SELECT estado, COUNT(*) FROM atividades GROUP BY estado"):
            print(f"{estado}: {n}")


if __name__ == "__main__":
    main()
