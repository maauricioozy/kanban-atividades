"""Quadro de exemplo da demonstração (`python run_local.py --demo`): pequeno, legível e com datas em volta de hoje.

Uso avulso:  KANBAN_DB=data/exemplo.db python scripts/exemplo.py
Recusa um arquivo que já tenha cartões. Pessoas, clientes e títulos são inventados.
Para um banco grande, de medir fluidez, use scripts/seed_demo.py.
"""
import os
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

ESPACOS = '{"trabalho":"Trabalho","estudos":"Estudos","casa":"Casa"}'
EQUIPE = "Ana, Bruno, Carla"
os.environ.setdefault("KANBAN_ESPACOS", ESPACOS)
os.environ.setdefault("KANBAN_EQUIPE", EQUIPE)

from app import config, db, recorrencia, regras  # noqa: E402

T, E, C = "trabalho", "estudos", "casa"
# título, espaço, projeto, prioridade, dias até o prazo
EM_EXECUCAO = [
    ("Gravar o vídeo de apresentação do ateliê", T, "Ateliê Kiwi", "P1", 0),
    ("Terminar o módulo 3 de fotografia", E, "Fotografia", "P2", 1),
    ("Comparar os três orçamentos da cozinha", C, "Reforma", "P2", 2),
]
PRIORIZADAS = [
    ("Enviar a proposta da vitrine nova", T, "Padaria do Bairro", "P1", 0),
    ("Revisar os textos do site", T, "Ateliê Kiwi", "P2", 1),
    ("Treinar a apresentação em inglês", E, "Inglês", "P2", 2),
    ("Separar os documentos do imposto", C, "Finanças", "P1", 3),
    ("Fotografar os produtos novos", T, "Padaria do Bairro", "P3", 4),
    ("Marcar a revisão do carro", C, "Carro", "P3", 5),
]
# com o motivo, o que libera e os dias até a próxima revisão
TRAVADAS = [
    ("Publicar o cardápio novo", T, "Padaria do Bairro", "P2", 3, "Falta a foto do bolo de cenoura", "Ana mandar a foto", 1),
    ("Instalar o armário da cozinha", C, "Reforma", "P2", 6, "A peça ainda não chegou", "Loja confirmar a entrega", 2),
    ("Escolher o tema do trabalho final", E, "Fotografia", "P3", 9, "Esperando resposta do professor", "Tema aprovado", 4),
]
BANCO = [
    ("Trocar o filtro da água", C, "Casa", "P3", 2),
    ("Ler dois capítulos do livro do mês", E, "Clube do livro", "P3", 3),
    ("Fazer a cópia de segurança do celular", C, "Casa", "P3", 4),
    ("Comprar o presente da Bia", C, "Família", "P2", 5),
    ("Planejar as postagens do próximo mês", T, "Ateliê Kiwi", "P2", 6),
    ("Testar a receita de pão integral", T, "Padaria do Bairro", "P3", 6),
    ("Cotar embalagens recicláveis", T, "Padaria do Bairro", "P3", 7),
    ("Montar o portfólio de retratos", E, "Fotografia", "P2", 10),
    ("Estudar iluminação com luz natural", E, "Fotografia", "P3", 11),
    ("Renovar o seguro do carro", C, "Carro", "P2", 12),
    ("Atualizar a lista de fornecedores", T, "Padaria do Bairro", "P3", 14),
    ("Gravar o depoimento de um cliente", T, "Ateliê Kiwi", "P3", 15),
    ("Revisar o contrato do aluguel", C, "Finanças", "P2", 16),
    ("Organizar as fotos da viagem", C, "Família", "P4", 20),
]
# título, espaço, projeto, prioridade, com quem está, dias até cobrar
DELEGADAS = [
    ("Responder as avaliações da semana", T, "Padaria do Bairro", "P2", "Ana", 0),
    ("Orçar a pintura da fachada", T, "Ateliê Kiwi", "P3", "Bruno", 2),
    ("Buscar o convite impresso", C, "Família", "P3", "Carla", 4),
]
# título, espaço, projeto, prioridade, há quantos dias terminou, quantos dias levou
FINALIZADAS = [
    ("Responder o orçamento da Padaria", T, "Padaria do Bairro", "P1", 0, 1),
    ("Pagar a conta de luz", C, "Finanças", "P1", 0, 2),
    ("Assistir à aula de composição", E, "Fotografia", "P3", 0, 3),
    ("Aprovar a arte da sacola", T, "Ateliê Kiwi", "P2", 1, 2),
    ("Agendar a consulta do dentista", C, "Saúde", "P2", 1, 1),
    ("Fazer a lição da unidade 8", E, "Inglês", "P3", 1, 2),
    ("Trocar a foto do perfil da loja", T, "Padaria do Bairro", "P3", 2, 1),
    ("Escrever a legenda dos retratos", E, "Fotografia", "P3", 2, 4),
    ("Medir a parede da cozinha", C, "Reforma", "P2", 3, 1),
    ("Montar a planilha de custos", T, "Padaria do Bairro", "P1", 3, 3),
    ("Cadastrar os produtos no site", T, "Ateliê Kiwi", "P2", 4, 5),
    ("Renovar a carteirinha da biblioteca", E, "Clube do livro", "P4", 5, 2),
    ("Escolher o piso com a família", C, "Reforma", "P2", 6, 4),
    ("Negociar o prazo da gráfica", T, "Ateliê Kiwi", "P1", 6, 1),
    ("Treinar a pronúncia do R", E, "Inglês", "P3", 7, 2),
    ("Fechar o caixa da semana", T, "Padaria do Bairro", "P2", 7, 1),
    ("Lavar o carro", C, "Carro", "P4", 8, 1),
    ("Gravar o áudio do anúncio", T, "Ateliê Kiwi", "P2", 9, 2),
    ("Entregar o exercício de luz", E, "Fotografia", "P2", 10, 5),
    ("Conferir o extrato do cartão", C, "Finanças", "P2", 11, 1),
    ("Desenhar a etiqueta do pão", T, "Padaria do Bairro", "P3", 12, 3),
    ("Organizar a gaveta de cabos", C, "Casa", "P4", 13, 1),
]


def main() -> None:
    db.init_db()
    hoje = date.fromisoformat(config.hoje_iso())
    dia = lambda n: (hoje + timedelta(days=n)).isoformat()  # noqa: E731
    with db.conectar() as conn:
        if conn.execute("SELECT COUNT(*) FROM atividades").fetchone()[0]:
            sys.exit("O banco já tem cartões: use um arquivo novo.")

        def novo(titulo, espaco, projeto, prioridade, prazo, estado="banco", criado=-9, **extra):
            card = regras._inserir(conn, dict(titulo=titulo, agencia=espaco, cliente=projeto, prioridade=prioridade,
                                              estado=estado, previsao_conclusao=dia(prazo), **extra), config.DONO, commit=False)
            conn.execute("UPDATE atividades SET data_criacao=? WHERE id=?", (dia(criado), card["id"]))
            return card["id"]

        ativos = [novo(*c, estado="em_execucao", data_inicio=dia(-1)) for c in EM_EXECUCAO]
        fila = [novo(*c, estado="priorizada", criado=-6 + i % 5) for i, c in enumerate(PRIORIZADAS)]
        for t, e, p, pr, prazo, motivo, libera, rever in TRAVADAS:
            novo(t, e, p, pr, prazo, estado="travada", criado=-12, motivo_bloqueio=motivo,
                 condicao_desbloqueio=libera, data_revisao=dia(rever))
        for i, c in enumerate(BANCO):
            novo(*c, criado=-13 + i % 12)
        for t, e, p, pr, quem, cobrar in DELEGADAS:
            aid = novo(t, e, p, pr, cobrar + 3, criado=-4)
            conn.commit()
            regras.delegar_atividade(conn, aid, quem if quem in regras.RESPONSAVEIS else regras.RESPONSAVEIS[0], dia(cobrar), config.DONO)
        # As concluídas de hoje aparecem no quadro. A repetição recuada dá histórico às métricas.
        for volta in range(4):
            for i, (t, e, p, pr, ha, levou) in enumerate(FINALIZADAS):
                if volta and (i + volta) % 4 == 0:
                    continue
                fim = -(ha + 14 * volta)
                aid = novo(t, e, p, pr, fim + 1, estado="finalizada", criado=fim - levou - 1)
                velha = -fim >= 14
                conn.execute("UPDATE atividades SET data_inicio=?, data_conclusao=?, estado=?, arquivada_em=? WHERE id=?",
                             (dia(fim - levou), dia(fim), "arquivada" if velha else "finalizada", dia(fim + 1) if velha else None, aid))
        conn.commit()

        base = datetime.combine(hoje, datetime.min.time(), tzinfo=config.FUSO)
        for i, (aid, minutos, atras) in enumerate([(ativos[0], 85, 1), (ativos[0], 50, 2), (ativos[1], 50, 1), (ativos[2], 25, 2), (fila[1], 75, 3)]):
            inicio = base - timedelta(days=atras) + timedelta(hours=9 + i)
            regras.registrar_foco(conn, aid, SimpleNamespace(inicio_ms=int(inicio.timestamp() * 1000), segundos=minutos * 60, chave=f"exemplo-{i}"))
        for aid, texto in [(ativos[0], "Roteiro aprovado. Falta gravar a abertura."), (ativos[2], "O segundo orçamento inclui a instalação."),
                           (fila[0], "Incluir a opção com iluminação.")]:
            regras._inserir_comentario(conn, aid, texto, config.DONO)
        conn.commit()
        for aid, cadencia in [(fila[2], "semanal"), (fila[3], "mensal"), (fila[5], "quinzenal")]:
            recorrencia.criar_regra(conn, aid, cadencia)
        conn.commit()
        total = conn.execute("SELECT COUNT(*) FROM atividades").fetchone()[0]
    print(f"Quadro de exemplo pronto, com {total} cartões inventados.")


if __name__ == "__main__":
    if not os.environ.get("KANBAN_DB"):
        sys.exit("Defina KANBAN_DB para um arquivo de exemplo.")
    main()
