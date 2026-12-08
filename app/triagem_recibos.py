"""Aprovação humana: cards e recibo atômicos no Kanban, projeção legada opcional."""
import json
import re

from . import config, historico_triagem as historico, regras


def serial(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def ler(conn, ident):
    row = conn.execute('SELECT * FROM triagem_recibos WHERE id=?', (ident,)).fetchone()
    if not row:
        raise regras.ErroRegra('recibo_ausente', 'Recibo não encontrado.', 404)
    verificar_local(conn, row)
    result = json.loads(row['resultado'])
    result.update(recibo_id=ident, estado_recibo=row['estado'], erro=row['erro'])
    return result


def verificar_local(conn, row):
    """Confere IDs e vínculo persistente sem recriar ou executar nenhuma ação."""
    payload = json.loads(row['payload'])
    result = json.loads(row['resultado'])
    tasks = payload['tasks']
    if not tasks or len({t['action_id'] for t in tasks}) != len(tasks) or sorted(t['activity_id'] for t in tasks) != sorted(result['criados']):
        raise regras.ErroRegra('recibo_inconsistente', 'Os IDs do recibo precisam de conferência.', 409)
    for task in tasks:
        card = conn.execute('SELECT chave_externa FROM atividades WHERE id=?', (task['activity_id'],)).fetchone()
        action = conn.execute('SELECT estado,atividade_id FROM triagem_acoes WHERE id=?', (task['action_id'],)).fetchone()
        if not card or card['chave_externa'] != 'triagem:' + task['action_id'] or not action or action['estado'] != 'approved' or action['atividade_id'] != task['activity_id']:
            raise regras.ErroRegra('recibo_inconsistente', 'Card e ação não conferem com o recibo. Nenhum card foi recriado.', 409)


def recuperar(conn, ident, remote=None):
    row = conn.execute('SELECT * FROM triagem_recibos WHERE id=?', (ident,)).fetchone()
    if not row:
        return ler(conn, ident)
    verificar_local(conn, row)
    if row['estado'] == 'complete':
        return ler(conn, ident)
    if remote is None:
        conn.execute("UPDATE triagem_recibos SET estado='complete',erro=NULL,confirmado_em=? WHERE id=?", (config.agora_iso(), ident))
        conn.commit()
        return ler(conn, ident)
    payload = json.loads(row['payload'])
    try:
        response = remote('POST', '/api/kanban-triagem/recibos/' + ident, payload)
        if not response.get('ok') or response.get('recibo_id') != ident or response.get('hash') != row['hash']:
            raise ValueError('Conector não confirmou o mesmo recibo e conteúdo')
        conn.execute("UPDATE triagem_recibos SET estado='complete',erro=NULL,confirmado_em=? WHERE id=?", (config.agora_iso(), ident))
    except Exception as err:
        # Sem falas, nomes ou segredos no diagnóstico. A solicitação fica intacta.
        conn.execute("UPDATE triagem_recibos SET erro=? WHERE id=? AND estado!='complete'", (type(err).__name__, ident))
    conn.commit()
    return ler(conn, ident)


def aprovar(conn, triage_id, title, tasks, autor, remote, recibo_id=None):
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'A aprovação deve ser feita pelo dono do quadro na Triagem.', 403)
    if not tasks:
        raise regras.ErroRegra('triagem_vazia', 'Selecione ao menos uma tarefa para aprovar.', 422)
    canon = sorted([t.model_dump() for t in tasks], key=lambda t: (t.get('acao_id') or '', t['texto'], t['agencia']))
    # O hash inclui as escolhas humanas; não permite reutilizar recibo com escolhas diferentes.
    fingerprint = historico.hash_text(serial(dict(triage_id=triage_id, tarefas=canon)))
    ident = recibo_id or 'tr_' + fingerprint[:48]
    if not re.fullmatch(r'[a-zA-Z0-9_-]{1,100}', ident):
        raise regras.ErroRegra('recibo_invalido', 'Identificador de recibo inválido.', 422)
    conn.execute('BEGIN IMMEDIATE')
    try:
        old = conn.execute('SELECT hash FROM triagem_recibos WHERE id=?', (ident,)).fetchone()
        if old:
            if old['hash'] != fingerprint:
                raise regras.ErroRegra('recibo_conflito', 'O recibo já registra outras escolhas. Reabra a Triagem.', 409)
            conn.rollback()
            return recuperar(conn, ident, remote)
        meetings = [m for m in historico.listar(conn) if m['triage_id'] == triage_id or triage_id in (m.get('aliases') or [])]
        meeting_date = meetings[0]['data'] if meetings else None
        current = {c['acao_id']: c for m in meetings for c in m['candidatas']}
        created, dispatched, delegated = [], [], 0
        action_ids = set()
        for t in tasks:
            action = t.acao_id or ('leg_' + historico.hash_text(triage_id + '|' + historico.normal(t.texto)))
            if action in action_ids:
                raise regras.ErroRegra('acao_repetida', 'A mesma ação foi selecionada duas vezes.', 422, {'acao_id': action})
            action_ids.add(action)
            candidate = current.get(action)
            if not candidate or candidate['revisao'] != t.revisao:
                raise regras.ErroRegra('revisao_mudou', 'A fonte ou a ação mudou. Reabra a Triagem antes de aprovar.', 409, {'acao_id': action})
            if candidate['agencia'] and candidate['agencia'] != t.agencia:
                raise regras.ErroRegra('agencia_conflito', 'A fonte pertence a outro espaço. Revise a classificação na origem.', 409, {'acao_id': action})
            if not (t.projeto or '').strip() or not (t.responsavel or t.delegar_para or '').strip():
                raise regras.ErroRegra('classificacao_pendente', 'Informe cliente e responsável explicitamente para aprovar.', 422, {'acao_id': action})
            if any('Ocorrência sem horário original' in a for a in candidate['avisos']):
                raise regras.ErroRegra('ocorrencia_incompleta', 'A fonte Meet não identifica a ocorrência. Relacione o evento ou o horário original antes de aprovar.', 422, {'acao_id': action})
            duplicates = candidate['duplicatas'] or historico.duplicatas(conn, t.texto, t.agencia, t.projeto.strip())
            if duplicates and not t.confirmar_duplicata:
                raise regras.ErroRegra('duplicata_revisar', 'Existe card semelhante. Confira e confirme que é uma atividade diferente.', 409, {'acao_id': action})
            if t.delegar_para and t.delegar_para not in regras.RESPONSAVEIS:
                raise regras.ErroRegra('responsavel_invalido', 'Responsável para delegação desconhecido.', 422, {'acao_id': action})
            prazo_fonte = candidate.get('previsao')
            prazo = t.previsao or prazo_fonte
            if not prazo:
                raise regras.ErroRegra('prazo_pendente', 'Defina o prazo do cartão antes de gravar.', 422, {'acao_id': action})
            origem_prazo = 'fonte' if prazo == prazo_fonte and candidate.get('extrator') != 'manual' else 'triagem'
            rotulo_prazo = 'Prazo da fonte' if origem_prazo == 'fonte' else 'Acompanhamento definido na Triagem'
            key = 'triagem:' + action
            existing = conn.execute('SELECT * FROM atividades WHERE chave_externa=?', (key,)).fetchone()
            if existing:
                # Um recibo diferente não pode alterar/recriar ação aprovada.
                raise regras.ErroRegra('acao_aprovada', 'Esta ação já tem card. Consulte o recibo anterior.', 409, {'acao_id': action})
            client = (t.projeto or '').strip() or 'Não informado'
            parts = [f'Veio da triagem da reunião: {title}.', f'Ocorrência: {triage_id}', f'Ação: {action}', f'Recibo: {ident}',
                     'Responsável aprovado: ' + (t.responsavel or t.delegar_para or 'Não informado'),
                     f'{rotulo_prazo}: {prazo}']
            if candidate.get('dependencias'):
                parts.append('Dependências, trecho original: ' + candidate['dependencias'])
            for source in candidate.get('fontes', []):
                parts.append('Fonte: ' + serial(source))
            card = regras._inserir(conn, dict(titulo=t.texto, descricao='\n'.join(parts), agencia=t.agencia,
                              cliente=client, prioridade=t.prioridade, estado='delegada' if t.delegar_para else 'banco',
                              origem='reuniao', previsao_conclusao=prazo, chave_externa=key), autor, commit=False)
            if t.delegar_para:
                conn.execute('UPDATE atividades SET responsavel=? WHERE id=?', (t.delegar_para, card['id']))
                delegated += 1
            created.append(card['id'])
            conn.execute("UPDATE triagem_acoes SET estado='approved',atividade_id=? WHERE id=?", (card['id'], action))
            dispatched.append(dict(action_id=action, text=t.texto, destination='conector' if remote else 'kanban', agency=t.agencia, project=client,
                                   due_date=prazo, due_origin=origem_prazo, source_due_date=prazo_fonte,
                                   activity_id=card['id'], sources=candidate.get('fontes', [])))
        payload = dict(user=config.DONO, hash=fingerprint, triage_id=triage_id, meeting_title=title,
                       tasks=dispatched, approved_by=autor,
                       meeting_date=meeting_date)
        result = dict(ok=True, criados=created, todoist=0, delegadas=delegated, prazos=[
            dict(atividade_id=t['activity_id'], data=t['due_date'], origem=t['due_origin']) for t in dispatched
        ])
        stamp = config.agora_iso()
        conn.execute("INSERT INTO triagem_recibos(id,triage_id,hash,payload,resultado,estado,criado_em,confirmado_em) VALUES(?,?,?,?,?,?,?,?)",
                     (ident, triage_id, fingerprint, serial(payload), serial(result), 'conector_pending' if remote else 'complete', stamp, None if remote else stamp))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    return recuperar(conn, ident, remote)
