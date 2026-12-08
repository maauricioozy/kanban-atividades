"""Ponte de leitura do histórico integral para a Triagem existente, sem API paga.

Só extrai sinais explícitos. A frase original inteira permanece na evidência.
Identidade de ocorrência nunca depende apenas da sala recorrente.
"""
import hashlib
import logging
import json
import os
import re
import unicodedata
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from difflib import SequenceMatcher
from uuid import uuid4

from . import regras, config

log = logging.getLogger('kanban')

EXTRATOR = 'proximos-passos-v2'
FONTES_TRIAGEM = ('voz_local', 'google_meet', 'zoom_summary', 'drive_zoom_summary', 'zoom_local_audio')
_SCOPE_PARA_AGENCIA = {k: k for k in config.ESPACOS}
_CLIENTES_RESERVADOS = {'_nao classificados', '_não classificados', 'interno', '', *config.ESPACOS}
_CLIENTES_INTERNOS = {k: {'interno', k, f'{k} (interno)', f'{k} (geral)', f'{k} (interno / produto)', f'{k} (interno / vsl)'} for k in config.ESPACOS}
_BACKOFF_FALHA_APOS = 3
_BACKOFF_SEGUNDOS = (300, 900, 3600, 21600)


def normal(text):
    return ' '.join(unicodedata.normalize('NFKC', text or '').casefold().split())


def sem_acento(text):
    nfkd = unicodedata.normalize('NFKD', normal(text))
    return ''.join(ch for ch in nfkd if not unicodedata.combining(ch))


def hash_text(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def _limpar_cliente(client):
    val = (client or '').strip()
    if normal(val) in _CLIENTES_RESERVADOS:
        return None
    return val


def ocorrencia(doc):
    scope = doc['scope']
    # Chaves canônicas fornecidas pela captura, sem correlacionar só por sala.
    if doc.get('conference_record'):
        key = 'conference:' + doc['conference_record']
    elif doc.get('event_id') and doc.get('started_at') and doc.get('organizer'):
        key = 'event:' + '|'.join(doc[k] for k in ('organizer', 'event_id', 'started_at'))
    elif doc.get('source_session'):
        key = 'session:' + doc['source_session']
    elif doc.get('source') == 'google_meet':
        name = unicodedata.normalize('NFKC', doc.get('original_drive_path', ''))
        stamp = re.search(r'(20\d{2})[-/](\d{2})[-/](\d{2})[ T]+(\d{2})[:.](\d{2})(?:[:.](\d{2}))?', name)
        if stamp:
            title = name.rsplit('/', 1)[-1] if '/' not in stamp.group() else name[:stamp.start()].split('/')[-1]
            title = re.sub(r'\s*[-:]*\s*(transcri[cç][aã]o|transcript|notes|anota[cç][oõ]es|ata|recording)\s*$', '', title.split(stamp.group())[0], flags=re.I)
            title = re.sub(r'^(?:(?:c[oó]pia de|copy of)\s+)+', '', title.strip(' -'), flags=re.I)
            key = 'meet:' + normal(title) + '|' + '-'.join(x or '00' for x in stamp.groups())
        else:
            # Sem hora original mantém separado, ambiguidade visível.
            key = 'document:' + doc.get('original_drive_id', doc['id'])
    else:
        key = 'document:' + doc['id']
    return 'hist_' + hash_text(scope + '|' + key)[:32]


VERBOS = r'(?:enviar|mandar|criar|preparar|revisar|ajustar|corrigir|configurar|publicar|verificar|conferir|agendar|ligar|atualizar|solicitar|separar|aprovar|entregar|fazer|montar|analisar|definir|subir|cobrar|implementar)'
SINAL = re.compile(r'\b(?:vou|vamos|precisa(?:mos)?|deve(?:mos)?|temos que|tenho que|ficou de|vai)\s+(?:\w+\s+){0,2}' + VERBOS + r'\b|^\s*(?:[-*]\s*)?(?:[^:\n]{1,60}:\s*)?' + VERBOS + r'\b', re.I)


def secoes(doc):
    """Identifica as duas abas exportadas juntas, sem mudar o tipo da fonte."""
    text = doc['text']
    if doc.get('source') == 'google_meet' and doc.get('kind') == 'summary':
        heading = re.search(r'(?m)^[^\n\r]+\s+-\s+Transcrição[^\S\n]*\n\s*\d{2}:\d{2}:\d{2}', text)
        end = re.search(r'A transcrição foi encerrada após\s+\d{2}:\d{2}:\d{2}', text)
        # Menções a uma transcrição nas observações não comprovam uma aba integral.
        if heading and end and end.start() > heading.end():
            return [dict(tipo='summary', aba='Observações', inicio=0, fim=heading.start()),
                    dict(tipo='transcript', aba='Transcrição', inicio=heading.start(), fim=len(text))]
    return [dict(tipo=doc['kind'], aba=None, inicio=0, fim=len(text))]


def _itens_explicitos(doc):
    """Só listas de compromissos. Fala corrida exige revisão contextual humana.

    Mantém o item inteiro, inclusive abreviações, valores e frases seguintes.
    Resumo e transcrição no mesmo documento nunca são extraídos em duplicidade.
    """
    text = doc['text']
    section = next((s for s in secoes(doc) if s['tipo'] == 'summary'), None)
    if not section:
        return
    body = text[section['inicio']:section['fim']]
    heading = re.search(r'(?im)^\s*(?:#{1,6}\s*)?(?:pr[oó]xim(?:as etapas|os passos)|itens de a[cç][aã]o|action items|next steps)\s*:?\s*$', body)
    if not heading:
        return
    tail_start = section['inicio'] + heading.end()
    end_heading = re.search(r'(?im)^\s*(?:#{1,6}\s*)?(?:detalhes|resumo|decis[oõ]es|transcri[cç][aã]o|observa[cç][oõ]es|notas|anota[cç][oõ]es)\s*:?\s*$', text[tail_start:section['fim']])
    stop = tail_start + end_heading.start() if end_heading else section['fim']
    block = text[tail_start:stop]
    items = list(re.finditer(r'(?m)^[ \t]*[-*•][ \t]+', block))
    for index, item in enumerate(items):
        start = tail_start + item.end()
        end = tail_start + (items[index + 1].start() if index + 1 < len(items) else len(block))
        quote = text[start:end].strip()
        end = start + len(text[start:end].rstrip())
        if not quote:
            continue
        # Um parágrafo sem lista marca o fim: não captura rodapés ou outra seção.
        split = re.search(r'\n\s*\n\s*\S', quote)
        if split:
            quote = quote[:split.start()].rstrip()
            end = start + len(quote)
        yield quote, start, end, section


def extrair(doc):
    # O parser percorre todo o documento, sem truncar para um resumo.
    found = []
    seen = set()
    for quote, start, end, section in _itens_explicitos(doc):
        who = None
        owner = re.match(r'^\[([^\]\n]{2,100})\]\s*', quote) or re.match(r'^([\wÀ-ÿ @.]{2,100}):\s*', quote)
        if owner:
            who = owner.group(1).strip()
        action_text = quote[owner.end():].strip() if owner else quote
        if len(action_text) < 8 or action_text.endswith('?') or re.match(r'(?i)^(?:n[aã]o\b|revisar antes de usar\b)', action_text):
            continue
        # O título é editável antes de aprovar; a evidência nunca é abreviada.
        title = ' '.join(action_text.split())
        if len(title) > 300:
            label = title.partition(':')[0]
            title = label if 8 <= len(label) <= 300 else title[:297].rsplit(' ', 1)[0] + '...'
        due = None
        dates = re.findall(r'\b20\d{2}-\d{2}-\d{2}\b', quote)
        dates += [y + '-' + m + '-' + d for d, m, y in re.findall(r'\b(\d{2})/(\d{2})/(20\d{2})\b', quote)]
        if len(set(dates)) == 1:
            try:
                due = date.fromisoformat(dates[0]).isoformat()
            except ValueError:
                pass
        agency = _SCOPE_PARA_AGENCIA.get(doc['scope'])
        client = _limpar_cliente(doc.get('client'))
        warnings = []
        if not agency:
            warnings.append('Espaço não classificado: ' + doc['scope'])
        if not client:
            warnings.append('Cliente não informado')
        if not who:
            warnings.append('Responsável não informado')
        elif who not in regras.RESPONSAVEIS and normal(who) not in config.APELIDOS:
            warnings.append('Responsável indicado na fonte fora da lista de delegação: ' + who)
        if not due:
            warnings.append('Prazo não informado ou exige interpretação')
        if doc['source'] == 'google_meet' and not (doc.get('conference_record') or doc.get('started_at') or re.search(r'20\d{2}[-/]\d{2}[-/]\d{2}[ T]+\d{2}[:.]\d{2}', unicodedata.normalize('NFKC', doc.get('original_drive_path', '')))):
            warnings.append('Ocorrência sem horário original, correlação manual necessária')
        dependency = quote if re.search(r'\b(?:depois|ap[oó]s|depende|quando|aguardar|antes|se\b)', quote, re.I) else None
        action = hash_text(normal(quote))
        if action in seen:
            continue
        seen.add(action)
        found.append(dict(texto=title, chave_texto=action, agencia=agency, projeto=client,
                          previsao=due, responsavel=who, dependencias=dependency,
                          evidencia=quote, inicio=start, fim=end,
                          tipo_evidencia=section['tipo'], aba_fonte=section['aba'],
                          avisos=warnings, extrator=EXTRATOR, confianca='revisão humana obrigatória'))
    return found


def ingerir(conn, doc, *, meeting=None, candidates=None):
    if doc.get('status') not in ('complete', 'no_speech') or (doc.get('source') not in FONTES_TRIAGEM and candidates is None):
        return False
    meeting = meeting or ocorrencia(doc)
    revision = doc.get('sha256') or hash_text(json.dumps(doc, sort_keys=True, ensure_ascii=False))
    old = conn.execute('SELECT revisao,ocorrencia FROM triagem_documentos WHERE id=?', (doc['id'],)).fetchone()
    if old and old['ocorrencia'] != meeting:
        raise ValueError('Identidade ou operação do documento mudou, revisão manual necessária')
    version_key = 'extrator:' + doc['id']
    version = conn.execute('SELECT valor FROM triagem_estado WHERE chave=?', (version_key,)).fetchone()
    if old and old['revisao'] == revision and (candidates is not None or (version and version['valor'] == EXTRATOR)):
        return False
    candidates = extrair(doc) if candidates is None else candidates
    conn.execute('BEGIN IMMEDIATE')
    try:
        conn.execute('UPDATE triagem_vinculos SET ativo=0 WHERE documento_id=?', (doc['id'],))
        conn.execute('INSERT INTO triagem_documentos VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET revisao=excluded.revisao, documento=excluded.documento',
                     (doc['id'], meeting, revision, json.dumps(doc, ensure_ascii=False)))
        if doc.get('source') in FONTES_TRIAGEM:
            if not candidates:
                conn.execute("INSERT INTO triagem_sem_acoes VALUES(?,?,'pending') ON CONFLICT(ocorrencia) DO UPDATE SET revisao=excluded.revisao, estado='pending' WHERE triagem_sem_acoes.revisao!=excluded.revisao", (meeting, revision))
            else:
                conn.execute('DELETE FROM triagem_sem_acoes WHERE ocorrencia=?', (meeting,))
        for c in candidates:
            ident = c.pop('acao_id', None) or ('acao_' + hash_text(meeting + '|' + c.pop('chave_texto'))[:40])
            c.update(acao_id=ident, revisao=revision)
            conn.execute('INSERT OR IGNORE INTO triagem_acoes(id,ocorrencia,candidata) VALUES(?,?,?)', (ident, meeting, json.dumps(c, ensure_ascii=False)))
            # Provas novas não apagam a identidade nem o estado já aprovado.
            conn.execute('INSERT INTO triagem_vinculos VALUES(?,?,?,?,?,1) ON CONFLICT(acao_id,documento_id,revisao) DO UPDATE SET ativo=1,evidencia=excluded.evidencia',
                         (meeting, ident, doc['id'], revision, json.dumps(c, ensure_ascii=False)))
        conn.execute('INSERT INTO triagem_estado VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor', (version_key, EXTRATOR))
        # Histórico preservado; itens de uma extração substituída não voltam à fila.
        conn.execute("UPDATE triagem_acoes SET estado='superseded' WHERE estado='pending' AND ocorrencia=? AND NOT EXISTS (SELECT 1 FROM triagem_vinculos v WHERE v.acao_id=triagem_acoes.id AND v.ativo=1)", (meeting,))
        # Item retirado pela fonte e depois devolvido pode reaparecer; decisão humana nunca.
        conn.execute("UPDATE triagem_acoes SET estado='pending' WHERE estado='superseded' AND ocorrencia=? AND EXISTS (SELECT 1 FROM triagem_vinculos v WHERE v.acao_id=triagem_acoes.id AND v.ativo=1)", (meeting,))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    return True


def duplicatas(conn, texto, agencia, cliente):
    return [dict(card) for card in conn.execute('SELECT id,titulo,cliente,estado FROM atividades WHERE agencia=? AND cliente=?', (agencia, cliente))
            if SequenceMatcher(None, normal(card['titulo']), normal(texto)).ratio() >= .72]


def _contexto(conn, doc, ocorrencia_id=None):
    """Correção cadastral auditada, sem alterar a transcrição ou sua identidade."""
    row = conn.execute('SELECT valor FROM triagem_estado WHERE chave=?', ('contexto:' + doc['id'],)).fetchone()
    override = json.loads(row['valor']) if row else {}
    if ocorrencia_id:
        row_oc = conn.execute('SELECT valor FROM triagem_estado WHERE chave=?', ('contexto_oc:' + ocorrencia_id,)).fetchone()
        if row_oc:
            override = {**override, **{k: v for k, v in json.loads(row_oc['valor']).items() if v is not None}}
    view = dict(doc)
    for key in ('title', 'scope', 'client'):
        if key in override and override[key] is not None:
            view[key] = override[key]
    return view, override


def classificar_dono(responsavel):
    r = normal(responsavel)
    if not r or r == 'the group' or r.startswith('participante'):
        return 'definir'
    if any(nome.strip() in config.APELIDOS for nome in re.split(r',| e ', r)):
        if ',' in r or ' e ' in r:
            return 'compartilhada'
        return config.DONO
    return 'outro'


def resolver_delegavel(responsavel):
    r = sem_acento(responsavel)
    if not r:
        return None
    for nome in regras.RESPONSAVEIS:
        if sem_acento(nome) in r:
            return nome
    return None


def _eh_titulo_generico(titulo):
    t = normal(titulo)
    if not t:
        return True
    if re.fullmatch(r'reuni[aã]o(?:\s+iniciada\s+[aà]s)?', t):
        return True
    if re.match(r'^[a-z]{3}-[a-z]{4}-[a-z]{3}\b', t):
        return True
    return False


def _extrair_hora_doc(doc):
    if doc.get('time'):
        return str(doc['time'])[:5].replace(':', 'h')
    path = unicodedata.normalize('NFKC', doc.get('original_drive_path', ''))
    m = re.search(r'20\d{2}[-/]\d{2}[-/]\d{2}[ T]+(\d{2})[:.](\d{2})', path)
    if m:
        return f'{m.group(1)}h{m.group(2)}'
    return None


def _titulo_exibicao(doc, candidatas, context):
    if context and (context.get('titulo') or '').strip():
        return context['titulo'].strip()
    raw = (doc.get('title') or '').strip()
    if not _eh_titulo_generico(raw):
        return raw
    nomes = []
    for c in candidatas or []:
        resp = (c.get('responsavel') or '').split(',')[0].strip()
        if resp and classificar_dono(resp) == 'outro' and resp not in nomes:
            nomes.append(resp)
    src = 'Voz Local' if doc.get('source') == 'voz_local' else ('Meet' if doc.get('source') == 'google_meet' else 'Reunião')
    hora = _extrair_hora_doc(doc)
    if nomes:
        prefixo = f'{src} ({hora})' if hora else src
        return f'{prefixo}: com ' + ', '.join(nomes[:2])
    return f'{src} {hora}' if hora else src


def _sugerir_contexto(conn, titulo, candidatas, docs):
    """Sugere espaço/cliente por evidência do catálogo, sem aplicar automaticamente."""
    for d in docs or []:
        ag_doc = _SCOPE_PARA_AGENCIA.get(d.get('scope'))
        cli_doc = _limpar_cliente(d.get('client'))
        if ag_doc:
            return {'agencia': ag_doc, 'cliente': cli_doc, 'motivo': 'Classificação presente em documento da reunião'}
    blob = sem_acento(' '.join([titulo or ''] + [(c.get('texto') or '') + ' ' + (c.get('responsavel') or '') for c in candidatas or []]))
    if not blob:
        return None
    catalogo = conn.execute(
        """SELECT nome, agencia FROM clientes
           UNION SELECT nome, agencia FROM clientes_extras"""
    ).fetchall()
    matches = []
    for row in catalogo:
        nome = (row['nome'] or '').strip()
        ag = row['agencia']
        if not nome or ag not in config.ESPACOS:
            continue
        tokens = [w for w in re.split(r'\W+', sem_acento(nome)) if len(w) >= 4 and w not in ('dra', 'clinica', 'grupo', 'rede')]
        if any(re.search(r'\b' + re.escape(tok) + r'\b', blob) for tok in tokens):
            matches.append((ag, nome))
    unicos = list(dict.fromkeys(matches))
    if len(unicos) == 1:
        ag, nome = unicos[0]
        return {'agencia': ag, 'cliente': nome, 'motivo': f'Cita "{nome}" na reunião'}
    return None


def _google_meet_base(doc_id):
    m = re.fullmatch(r'meet_([a-f0-9]{24})_(s|t)', str(doc_id or ''))
    return m.group(1) if m else None


def _carregar_adiamentos(conn):
    hoje_s = config.hoje_iso()
    adiados = {}
    for r in conn.execute("SELECT chave, valor FROM triagem_estado WHERE chave LIKE 'adiado:%'").fetchall():
        aid = r['chave'][7:]
        try:
            data = json.loads(r['valor'])
            ate = data.get('ate')
            ativo = True if ate is None else (ate > hoje_s)
            adiados[aid] = dict(adiada=ativo, adiada_ate=ate, adiada_em=data.get('em'))
        except (ValueError, TypeError):
            pass
    return adiados


def _resumo_doc(r):
    d = json.loads(r['documento'])
    return dict(
        id=r['id'],
        revisao=r['revisao'],
        tipo=d['kind'],
        fonte=d['source'],
        scope=d.get('scope'),
        title=d.get('title'),
        secoes=secoes(d),
        url=d.get('original_url') or ('https://drive.google.com/file/d/' + d['drive_id'] + '/view' if d.get('drive_id') else None),
    )


def listar(conn):
    result = {}
    adiados = _carregar_adiamentos(conn)
    rows = conn.execute("SELECT * FROM triagem_acoes WHERE estado='pending' ORDER BY rowid").fetchall()
    for row in rows:
        links = conn.execute('SELECT v.*,d.documento FROM triagem_vinculos v JOIN triagem_documentos d ON d.id=v.documento_id WHERE v.acao_id=? AND v.ativo=1 ORDER BY d.rowid', (row['id'],)).fetchall()
        if not links:
            continue  # A revisão retirou o compromisso; o histórico continua guardado.
        original_doc = json.loads(links[-1]['documento'])
        doc, context = _contexto(conn, original_doc, row['ocorrencia'])
        c = json.loads(links[-1]['evidencia'])
        c['projeto'] = _limpar_cliente(c.get('projeto'))
        if context:
            if context.get('scope') is not None or context.get('agencia') is not None:
                c['agencia'] = _SCOPE_PARA_AGENCIA.get(context.get('agencia') or doc.get('scope'))
            if context.get('client') is not None or context.get('cliente') is not None:
                c['projeto'] = _limpar_cliente(context.get('cliente') or doc.get('client'))
            c['avisos'] = [a for a in c.get('avisos', []) if not (c.get('agencia') and a.startswith('Espaço não classificado')) and not (c.get('projeto') and a == 'Cliente não informado')]
        elif doc.get('source') == 'conector' and c.get('agencia') == config.ESPACO_PADRAO and not c.get('projeto'):
            c['agencia'] = None
            c['avisos'] = list(dict.fromkeys(c.get('avisos', []) + ['Operação não confirmada no histórico importado.']))
        c['revisao'] = hash_text('|'.join(sorted(x['revisao'] + ':' + json.loads(x['evidencia']).get('extrator', 'legado') for x in links)) + json.dumps(context, sort_keys=True))
        c['fontes'] = [dict(documento_id=x['documento_id'], revisao=x['revisao'],
                             tipo=json.loads(x['evidencia']).get('tipo_evidencia', json.loads(x['documento'])['kind']),
                             aba=json.loads(x['evidencia']).get('aba_fonte'), fonte=json.loads(x['documento'])['source'],
                             url=json.loads(x['documento']).get('original_url') or ('https://drive.google.com/file/d/' + json.loads(x['documento'])['drive_id'] + '/view' if json.loads(x['documento']).get('drive_id') else None),
                             trecho=json.loads(x['evidencia'])['evidencia'], inicio=json.loads(x['evidencia'])['inicio'], fim=json.loads(x['evidencia'])['fim']) for x in links]
        c['duplicatas'] = []
        c['possiveis_acoes_iguais'] = []
        for other in conn.execute('SELECT id,candidata,estado,atividade_id FROM triagem_acoes WHERE ocorrencia=? AND id!=?', (row['ocorrencia'], row['id'])):
            if SequenceMatcher(None, normal(json.loads(other['candidata'])['texto']), normal(c['texto'])).ratio() >= .72:
                c['possiveis_acoes_iguais'].append(dict(acao_id=other['id'], estado=other['estado'], atividade_id=other['atividade_id']))
                if other['atividade_id']:
                    existing = conn.execute('SELECT id,titulo,cliente,estado FROM atividades WHERE id=?', (other['atividade_id'],)).fetchone()
                    if existing:
                        c['duplicatas'].append(dict(existing))
        # Nunca compara um cliente com o de outro espaço.
        if c.get('agencia') and c.get('projeto'):
            c['duplicatas'].extend(duplicatas(conn, c['texto'], c['agencia'], c['projeto']))
        c['dono'] = classificar_dono(c.get('responsavel'))
        c['delegavel'] = resolver_delegavel(c.get('responsavel'))
        ad = adiados.get(row['id'], {})
        c['adiada'] = bool(ad.get('adiada'))
        c['adiada_ate'] = ad.get('adiada_ate')
        meeting = result.setdefault(row['ocorrencia'], dict(triage_id=row['ocorrencia'], titulo=doc['title'], data=doc['date'], fonte=doc.get('source') if doc.get('source') == 'conector' else 'histórico integral', candidatas=[], documentos=[]))
        c['indice'] = len(meeting['candidatas'])
        meeting['candidatas'].append(c)
    for empty in conn.execute("SELECT ocorrencia FROM triagem_sem_acoes WHERE estado='pending'"):
        ident = empty['ocorrencia']
        if ident not in result:
            row = conn.execute('SELECT documento FROM triagem_documentos WHERE ocorrencia=? ORDER BY rowid DESC LIMIT 1', (ident,)).fetchone()
            if row:
                doc, _ = _contexto(conn, json.loads(row['documento']), ident)
                result[ident] = dict(triage_id=ident, titulo=doc['title'], data=doc['date'], fonte=doc['source'], candidatas=[], documentos=[],
                                     revisao_manual=True, aviso='Fonte disponível para revisão. Sem lista explícita de próximos passos, a conversa não é convertida automaticamente em tarefas. Isso não significa ausência de compromissos.')
    for ident, m in result.items():
        raw_docs = conn.execute('SELECT * FROM triagem_documentos WHERE ocorrencia=?', (ident,)).fetchall()
        m['documentos'] = [_resumo_doc(r) for r in raw_docs]
        m['total'] = len(m['candidatas'])
        m['legado'] = m.get('fonte') == 'conector'
        source_row = conn.execute('SELECT documento FROM triagem_documentos WHERE ocorrencia=? ORDER BY rowid DESC LIMIT 1', (ident,)).fetchone()
        raw_source_doc = json.loads(source_row['documento'])
        source_doc, context = _contexto(conn, raw_source_doc, ident)
        m['agencia'] = _SCOPE_PARA_AGENCIA.get(context.get('agencia') or source_doc.get('scope'))
        m['cliente'] = _limpar_cliente(context.get('cliente') or source_doc.get('client'))
        m['hora'] = _extrair_hora_doc(source_doc)
        m['titulo_exibicao'] = _titulo_exibicao(source_doc, m['candidatas'], context)
        m['titulo_generico'] = _eh_titulo_generico(raw_source_doc.get('title'))

    # Fusão canônica segura na leitura para pares meet_<base24>_s e meet_<base24>_t (ex.: Prisma Solution).
    by_base = {}
    for ident, m in list(result.items()):
        for d in m['documentos']:
            base = _google_meet_base(d['id'])
            if base:
                by_base.setdefault(base, []).append(ident)
    for base, idents in by_base.items():
        unicos = list(dict.fromkeys(idents))
        if len(unicos) < 2:
            continue
        ags = {result[i]['agencia'] for i in unicos if result[i]['agencia']}
        if len(ags) > 1:
            continue  # Nunca mistura ocorrências de duos espaços distintas.
        unicos.sort(key=lambda i: (len(result[i]['candidatas']), not result[i].get('titulo_generico'), i), reverse=True)
        principal_id = unicos[0]
        principal = result[principal_id]
        for sec_id in unicos[1:]:
            sec = result.get(sec_id)
            if not sec or sec['candidatas']:
                continue
            existentes = {d['id'] for d in principal['documentos']}
            for d in sec['documentos']:
                if d['id'] not in existentes:
                    principal['documentos'].append(d)
            if principal.get('titulo_generico') and not sec.get('titulo_generico'):
                principal['titulo'] = sec['titulo']
                principal['titulo_exibicao'] = sec['titulo_exibicao']
                principal['titulo_generico'] = False
            if not principal.get('agencia') and sec.get('agencia'):
                principal['agencia'] = sec['agencia']
            if not principal.get('cliente') and sec.get('cliente'):
                principal['cliente'] = sec['cliente']
            principal.setdefault('aliases', []).append(sec_id)
            result.pop(sec_id, None)

    for ident, m in result.items():
        if not m['agencia'] or not m['cliente']:
            m['sugestao_contexto'] = _sugerir_contexto(conn, m.get('titulo_exibicao') or m.get('titulo'), m['candidatas'], m['documentos'])
        else:
            m['sugestao_contexto'] = None
        m['fila'] = 'legado' if m.get('legado') else ('sem_extracao' if m.get('revisao_manual') else 'atuais')
        m['contagem'] = {
            'minhas': sum(1 for c in m['candidatas'] if c['dono'] in (config.DONO, 'compartilhada', 'definir') and not c.get('adiada')),
            'outros': sum(1 for c in m['candidatas'] if c['dono'] == 'outro' and not c.get('adiada')),
            'adiadas': sum(1 for c in m['candidatas'] if c.get('adiada')),
        }

    return sorted(result.values(), key=lambda m: (m.get('data') or '', m['triage_id']), reverse=True)


def contar_resumo(conn):
    itens = listar(conn)
    atuais = [m for m in itens if not m.get('legado') and not m.get('revisao_manual')]
    atuais_ativas = [m for m in atuais if any(not c.get('adiada') for c in m['candidatas'])]
    fontes = [m for m in itens if m.get('revisao_manual') and not m.get('legado')]
    legado = [m for m in itens if m.get('legado')]
    receipts = conn.execute("SELECT count(*) FROM triagem_recibos WHERE estado!='complete'").fetchone()[0]
    return {
        'atuais_reunioes': len(atuais_ativas),
        'atuais_sugestoes': sum(len([c for c in m['candidatas'] if not c.get('adiada')]) for m in atuais),
        'adiadas': sum(len([c for c in m['candidatas'] if c.get('adiada')]) for m in atuais),
        'fontes': len(fontes),
        'legado': len(legado),
        'legado_sugestoes': sum(len(m['candidatas']) for m in legado),
        'recibos_pendentes': receipts,
    }


def _validar_cliente_agencia(conn, agencia, cliente):
    if not cliente:
        return None
    cli = cliente.strip()
    if normal(cli) in _CLIENTES_INTERNOS.get(agencia, set()):
        return cli
    existe = conn.execute(
        """SELECT 1 FROM clientes WHERE nome = ? COLLATE NOCASE AND agencia = ?
           UNION SELECT 1 FROM clientes_extras WHERE nome = ? COLLATE NOCASE AND agencia = ?
           UNION SELECT 1 FROM atividades WHERE TRIM(cliente) = ? COLLATE NOCASE AND agencia = ? AND estado != 'excluida'""",
        (cli, agencia, cli, agencia, cli, agencia),
    ).fetchone()
    if not existe:
        raise regras.ErroRegra('cliente_invalido', f'O cliente "{cli}" não pertence ao cadastro da operação {agencia}.', 422)
    return cli


def salvar_contexto_reuniao(conn, triage_id, agencia, cliente, titulo, autor):
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'A classificação da reunião deve ser feita pelo dono do quadro.', 403)
    if agencia and agencia not in config.ESPACOS:
        raise regras.ErroRegra('agencia_invalida', 'Operação inválida.', 422)
    if cliente and not agencia:
        raise regras.ErroRegra('agencia_obrigatoria', 'Escolha a operação antes do cliente.', 422)
    cli_limpo = _validar_cliente_agencia(conn, agencia, cliente) if agencia and cliente else None
    tit_limpo = (titulo or '').strip()[:300] or None
    payload = {
        'agencia': agencia or None,
        'scope': agencia or None,
        'cliente': cli_limpo,
        'client': cli_limpo,
        'titulo': tit_limpo,
        'autor': autor,
        'atualizado_em': config.agora_iso(),
    }
    conn.execute("INSERT INTO triagem_estado VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor",
                 ('contexto_oc:' + triage_id, json.dumps(payload, ensure_ascii=False)))
    conn.commit()
    reuniao = next((m for m in listar(conn) if m['triage_id'] == triage_id or triage_id in (m.get('aliases') or [])), None)
    return {'ok': True, 'contexto': payload, 'reuniao': reuniao}


def _registrar_evento_descarte(conn, ident, payload):
    chave_evt = f"descarte_evt:{config.agora_iso()}:{ident}:{uuid4().hex}"
    conn.execute("INSERT OR REPLACE INTO triagem_estado VALUES(?,?)", (chave_evt, json.dumps(payload, ensure_ascii=False)))


def decidir(conn, ident, revisao, motivo, autor):
    """Descarta uma sugestão com conferência de versão e recibo auditável."""
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'O descarte deve ser feito pelo dono do quadro.', 403)
    if not motivo.strip():
        raise regras.ErroRegra('motivo_obrigatorio', 'Informe o motivo do descarte.', 422)
    conn.execute('BEGIN IMMEDIATE')
    try:
        candidate = next((c for m in listar(conn) for c in m['candidatas'] if c['acao_id'] == ident), None)
        if not candidate or candidate['revisao'] != revisao:
            raise regras.ErroRegra('revisao_mudou', 'A sugestão mudou. Atualize a Triagem antes de descartar.', 409)
        receipt = dict(acao_id=ident, revisao=revisao, motivo=motivo.strip(), autor=autor,
                       data=config.agora_iso(), candidata=candidate)
        conn.execute("INSERT INTO triagem_estado VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor",
                     ('descarte:' + ident, json.dumps(receipt, ensure_ascii=False)))
        _registrar_evento_descarte(conn, ident, receipt)
        conn.execute("UPDATE triagem_acoes SET estado='skipped' WHERE id=? AND estado='pending'", (ident,))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    return {'ok': True, 'acao_id': ident}


def _gravar_estado_triagem(conn, chave, dados):
    conn.execute("INSERT INTO triagem_estado VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor",
                 (chave, json.dumps(dados, ensure_ascii=False)))


def _descartar_sugestao_do_lote(conn, reuniao, candidata, lote, motivo_codigo):
    ident = candidata['acao_id']
    recibo = dict(acao_id=ident, revisao=candidata['revisao'], motivo=lote['motivo'], motivo_codigo=motivo_codigo,
                  lote_id=lote['lote_id'], triage_id=reuniao['triage_id'],
                  titulo_reuniao=reuniao.get('titulo_exibicao') or reuniao.get('titulo'),
                  data_reuniao=reuniao.get('data'), autor=lote['autor'], data=lote['data'], candidata=candidata)
    _gravar_estado_triagem(conn, 'descarte:' + ident, recibo)
    _registrar_evento_descarte(conn, ident, recibo)
    conn.execute("UPDATE triagem_acoes SET estado='skipped' WHERE id=? AND estado='pending'", (ident,))


def _descartar_fonte(conn, reuniao, ident, revisao, motivo, autor, lote_id=None):
    recibo = dict(triage_id=ident, revisao=revisao, titulo=reuniao.get('titulo_exibicao') or reuniao.get('titulo'),
                  data_reuniao=reuniao.get('data'), motivo=motivo, autor=autor, data=config.agora_iso())
    if lote_id:
        recibo['lote_id'] = lote_id
        _registrar_evento_descarte(conn, 'fonte:' + ident, recibo)
    _gravar_estado_triagem(conn, 'descarte_fonte:' + ident, recibo)
    conn.execute("UPDATE triagem_sem_acoes SET estado='skipped' WHERE ocorrencia=? AND estado='pending'", (ident,))


def descartar_lote(conn, itens, motivo, autor, motivo_codigo='lote'):
    """Descarta várias sugestões numa transação única com lote_id restaurável."""
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'O descarte deve ser feito pelo dono do quadro.', 403)
    if not itens:
        raise regras.ErroRegra('lote_vazio', 'Selecione ao menos uma sugestão para descartar.', 422)
    lote = dict(lote_id='lot_' + uuid4().hex, acao_ids=[], autor=autor, data=config.agora_iso(),
                motivo=(motivo or '').strip() or 'Descartada em lote na revisão da Triagem.')
    with conn:
        conn.execute('BEGIN IMMEDIATE')
        mapa = {c['acao_id']: (m, c) for m in listar(conn) for c in m['candidatas']}
        for item in itens:
            ident = item['acao_id']
            par = mapa.get(ident)
            if not par or par[1]['revisao'] != item['revisao']:
                raise regras.ErroRegra('revisao_mudou', 'Uma sugestão selecionada mudou. Atualize antes de descartar.', 409, {'acao_id': ident})
            m, cand = par
            _descartar_sugestao_do_lote(conn, m, cand, lote, motivo_codigo)
            lote['acao_ids'].append(ident)
        _gravar_estado_triagem(conn, 'lote_descarte:' + lote['lote_id'], lote)
    return {'ok': True, 'lote_id': lote['lote_id'], 'descartadas': lote['acao_ids']}


def _snapshot_limpeza(conn):
    reunioes = listar(conn)
    fontes_pendentes = dict(conn.execute("SELECT ocorrencia, revisao FROM triagem_sem_acoes WHERE estado='pending'").fetchall())
    ultima_limpeza = conn.execute(
        "SELECT chave FROM triagem_estado WHERE chave GLOB 'lote_descarte:lim_*' ORDER BY rowid DESC LIMIT 1"
    ).fetchone()
    filas = dict.fromkeys(('atuais', 'sem_extracao', 'legado'), 0)
    fontes, escopo = [], []
    sugestoes = 0
    for reuniao in reunioes:
        ident = reuniao['triage_id']
        fila = reuniao['fila']
        aliases = sorted(reuniao.get('aliases', []))
        acoes = sorted((c['acao_id'], c['revisao']) for c in reuniao['candidatas'])
        revisoes = sorted((d['id'], d['revisao']) for d in reuniao['documentos'])
        fontes_reuniao = [(oid, fontes_pendentes[oid]) for oid in [ident, *aliases] if oid in fontes_pendentes]
        escopo.append((ident, fila, aliases, acoes, revisoes, fontes_reuniao))
        fontes.extend((reuniao, oid, revisao) for oid, revisao in fontes_reuniao)
        filas[fila] += 1
        sugestoes += len(acoes)
    assinatura = hash_text(json.dumps([ultima_limpeza['chave'] if ultima_limpeza else None, sorted(escopo)]))
    prev = dict(assinatura=assinatura, reunioes=len(reunioes), sugestoes=sugestoes, filas=filas)
    return prev, reunioes, fontes


def previa_limpeza(conn):
    with conn:
        conn.execute('BEGIN')
        return _snapshot_limpeza(conn)[0]


def limpar(conn, assinatura, autor):
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'O descarte deve ser feito pelo dono do quadro.', 403)
    with conn:
        conn.execute('BEGIN IMMEDIATE')
        previa, reunioes, fontes = _snapshot_limpeza(conn)
        if previa['assinatura'] != assinatura:
            raise regras.ErroRegra('revisao_mudou', 'A Triagem mudou. Confira a nova prévia antes de limpar.', 409)
        if not reunioes:
            raise regras.ErroRegra('lote_vazio', 'Não há reuniões pendentes para limpar.', 422)
        resultado = dict(lote_id='lim_' + uuid4().hex, reunioes=previa['reunioes'],
                         sugestoes=previa['sugestoes'], fontes=len(fontes))
        lote = dict(**resultado, data=config.agora_iso(), autor=autor, motivo='Limpeza geral da Triagem.',
                    acao_ids=[c['acao_id'] for m in reunioes for c in m['candidatas']],
                    fonte_ids=[oid for _, oid, _ in fontes])
        for reuniao in reunioes:
            for candidata in reuniao['candidatas']:
                _descartar_sugestao_do_lote(conn, reuniao, candidata, lote, 'limpeza_geral')
        for reuniao, ident, revisao in fontes:
            _descartar_fonte(conn, reuniao, ident, revisao, lote['motivo'], autor, lote['lote_id'])
        _gravar_estado_triagem(conn, 'lote_descarte:' + lote['lote_id'], lote)
    return resultado


def _recibos_restauraveis(conn, lote):
    lote_id = lote['lote_id']
    for ident in lote['acao_ids']:
        chave = 'descarte:' + ident
        row = conn.execute(
            """SELECT t.valor FROM triagem_estado t JOIN triagem_acoes a ON a.id=?
               WHERE t.chave=? AND a.estado='skipped' AND EXISTS (
                   SELECT 1 FROM triagem_vinculos v WHERE v.acao_id=a.id AND v.ativo=1
               )""", (ident, chave)
        ).fetchone()
        if row:
            recibo = json.loads(row['valor'])
            if recibo.get('lote_id') == lote_id and not recibo.get('restaurado_em'):
                yield ident, chave, recibo, False
    for ident in lote.get('fonte_ids', []):
        chave = 'descarte_fonte:' + ident
        row = conn.execute(
            """SELECT t.valor, f.revisao FROM triagem_estado t JOIN triagem_sem_acoes f ON f.ocorrencia=?
               WHERE t.chave=? AND f.estado='skipped'""", (ident, chave)
        ).fetchone()
        if row:
            recibo = json.loads(row['valor'])
            if (recibo.get('lote_id') == lote_id and not recibo.get('restaurado_em')
                    and recibo.get('revisao') == row['revisao']):
                yield ident, chave, recibo, True


def limpezas_restauraveis(conn):
    resultado = []
    for row in conn.execute("SELECT valor FROM triagem_estado WHERE chave GLOB 'lote_descarte:lim_*' ORDER BY rowid DESC"):
        lote = json.loads(row['valor'])
        if next(_recibos_restauraveis(conn, lote), None) is not None:
            resultado.append({k: lote[k] for k in ('lote_id', 'data', 'reunioes', 'sugestoes', 'fontes')})
    return resultado


def restaurar_lote(conn, lote_id, autor, *, somente_limpeza=False):
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'A restauração deve ser feita pelo dono do quadro.', 403)
    restaurados, fontes_restauradas = [], []
    with conn:
        conn.execute('BEGIN IMMEDIATE')
        row = conn.execute("SELECT valor FROM triagem_estado WHERE chave=?", ('lote_descarte:' + lote_id,)).fetchone()
        if not row or (somente_limpeza and not lote_id.startswith('lim_')):
            raise regras.ErroRegra('lote_ausente', 'Lote de descarte não encontrado.', 404)
        lote = json.loads(row['valor'])
        for ident, chave, recibo, fonte in _recibos_restauraveis(conn, lote):
            if fonte:
                conn.execute("UPDATE triagem_sem_acoes SET estado='pending' WHERE ocorrencia=?", (ident,))
                fontes_restauradas.append(ident)
            else:
                conn.execute("UPDATE triagem_acoes SET estado='pending' WHERE id=?", (ident,))
                restaurados.append(ident)
            recibo.update(restaurado_em=config.agora_iso(), restaurado_por=autor)
            _gravar_estado_triagem(conn, chave, recibo)
    resultado = {'ok': True, 'lote_id': lote_id, 'restaurados': restaurados}
    if lote_id.startswith('lim_'):
        resultado['fontes_restauradas'] = fontes_restauradas
    return resultado


def descartar_reuniao_auditado(conn, triage_id, motivo, autor):
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'O descarte deve ser feito pelo dono do quadro.', 403)
    motivo_txt = (motivo or '').strip() or 'Reunião descartada pelo dono do quadro na Triagem.'
    m = next((x for x in listar(conn) if x['triage_id'] == triage_id or triage_id in (x.get('aliases') or [])), None)
    if not m:
        conn.execute('BEGIN IMMEDIATE')
        conn.execute("UPDATE triagem_acoes SET estado='skipped' WHERE ocorrencia=? AND estado='pending'", (triage_id,))
        conn.execute("UPDATE triagem_sem_acoes SET estado='skipped' WHERE ocorrencia=?", (triage_id,))
        conn.commit()
        return {'ok': True, 'lote_id': None, 'descartadas': []}
    if m.get('candidatas'):
        itens = [{'acao_id': c['acao_id'], 'revisao': c['revisao']} for c in m['candidatas']]
        res = descartar_lote(conn, itens, motivo_txt, autor, motivo_codigo='reuniao_inteira')
    else:
        res = {'ok': True, 'lote_id': None, 'descartadas': []}
    ids_oc = [m['triage_id']] + list(m.get('aliases') or [])
    conn.execute('BEGIN IMMEDIATE')
    for oid in ids_oc:
        sa = conn.execute("SELECT revisao, estado FROM triagem_sem_acoes WHERE ocorrencia=?", (oid,)).fetchone()
        if sa and sa['estado'] == 'pending':
            _descartar_fonte(conn, m, oid, sa['revisao'], motivo_txt, autor)
    conn.commit()
    return res


def restaurar_fonte(conn, triage_id, autor):
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'A restauração deve ser feita pelo dono do quadro.', 403)
    row = conn.execute("SELECT estado FROM triagem_sem_acoes WHERE ocorrencia=?", (triage_id,)).fetchone()
    if not row or row['estado'] != 'skipped':
        raise regras.ErroRegra('descarte_ausente', 'Não há fonte descartada para restaurar.', 409)
    conn.execute("UPDATE triagem_sem_acoes SET estado='pending' WHERE ocorrencia=?", (triage_id,))
    rec_row = conn.execute("SELECT valor FROM triagem_estado WHERE chave=?", ('descarte_fonte:' + triage_id,)).fetchone()
    if rec_row:
        rec = json.loads(rec_row['valor'])
        rec.update(restaurado_em=config.agora_iso(), restaurado_por=autor)
        conn.execute("UPDATE triagem_estado SET valor=? WHERE chave=?", (json.dumps(rec, ensure_ascii=False), 'descarte_fonte:' + triage_id))
    conn.commit()
    return {'ok': True, 'triage_id': triage_id}


def adiar_acoes(conn, acao_ids, ate, autor):
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'O adiamento deve ser feito pelo dono do quadro.', 403)
    if not acao_ids:
        raise regras.ErroRegra('lote_vazio', 'Nenhuma sugestão selecionada para adiar.', 422)
    ate_iso = None
    if ate:
        ate_iso = date.fromisoformat(str(ate)[:10]).isoformat()
    payload = {'ate': ate_iso, 'autor': autor, 'em': config.agora_iso()}
    for ident in acao_ids:
        conn.execute("INSERT INTO triagem_estado VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor",
                     ('adiado:' + ident, json.dumps(payload, ensure_ascii=False)))
    conn.commit()
    return {'ok': True, 'adiadas': acao_ids, 'ate': ate_iso}


def reabrir_acoes(conn, acao_ids, autor):
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'A reabertura deve ser feita pelo dono do quadro.', 403)
    for ident in acao_ids:
        conn.execute("DELETE FROM triagem_estado WHERE chave=?", ('adiado:' + ident,))
    conn.commit()
    return {'ok': True, 'reabertas': acao_ids}


def ler_documento(conn, doc_id, offset=0, limit=40000):
    row = conn.execute('SELECT id, ocorrencia, revisao, documento FROM triagem_documentos WHERE id=?', (doc_id,)).fetchone()
    if not row:
        raise regras.ErroRegra('documento_ausente', 'Documento da reunião não encontrado.', 404)
    doc = json.loads(row['documento'])
    text = doc.get('text') or ''
    total = len(text)
    ini = max(0, int(offset))
    tam = max(1, min(int(limit), 100000))
    parte = text[ini:ini + tam]
    return {
        'id': row['id'],
        'ocorrencia': row['ocorrencia'],
        'revisao': row['revisao'],
        'title': doc.get('title'),
        'date': doc.get('date'),
        'source': doc.get('source'),
        'kind': doc.get('kind'),
        'scope': doc.get('scope'),
        'url': doc.get('original_url') or ('https://drive.google.com/file/d/' + doc['drive_id'] + '/view' if doc.get('drive_id') else None),
        'total_characters': total,
        'offset': ini,
        'next_offset': (ini + len(parte)) if (ini + len(parte)) < total else None,
        'text': parte,
    }


def criar_acao_manual(conn, triage_id, texto, trecho, documento_id=None, responsavel=None, previsao=None, autor=config.DONO, extrator='manual'):
    if autor not in (config.DONO, 'basic') and extrator != 'assistido':
        raise regras.ErroRegra('aprovacao_humana', 'A criação de sugestão deve ser feita pelo dono do quadro.', 403)
    txt = ' '.join((texto or '').split())[:300]
    trecho_txt = (trecho or '').strip()
    if len(txt) < 4 or not trecho_txt:
        raise regras.ErroRegra('sugestao_invalida', 'Informe o texto da atividade e o trecho original da fonte.', 422)
    if documento_id:
        doc_row = conn.execute('SELECT id, ocorrencia, revisao, documento FROM triagem_documentos WHERE id=?', (documento_id,)).fetchone()
    else:
        doc_row = conn.execute('SELECT id, ocorrencia, revisao, documento FROM triagem_documentos WHERE ocorrencia=? ORDER BY rowid DESC LIMIT 1', (triage_id,)).fetchone()
    if not doc_row:
        raise regras.ErroRegra('documento_ausente', 'Fonte da reunião não encontrada.', 404)
    doc = json.loads(doc_row['documento'])
    full_text = doc.get('text') or ''
    pos = full_text.find(trecho_txt)
    if pos < 0:
        # Conferência normalizando espaços para tolerar quebra de linha na seleção.
        norm_full = ' '.join(full_text.split())
        norm_quote = ' '.join(trecho_txt.split())
        if extrator == 'assistido' and norm_quote not in norm_full:
            raise regras.ErroRegra('trecho_nao_encontrado', 'O trecho citado não foi encontrado literalmente na fonte.', 422)
        pos = 0
    agencia = _SCOPE_PARA_AGENCIA.get(doc.get('scope'))
    cliente = _limpar_cliente(doc.get('client'))
    due_iso = None
    if previsao:
        due_iso = date.fromisoformat(str(previsao)[:10]).isoformat()
    acao_id = 'acao_' + hash_text(doc_row['ocorrencia'] + '|' + normal(trecho_txt) + '|' + normal(txt))[:40]
    cand = dict(
        acao_id=acao_id,
        revisao=doc_row['revisao'],
        texto=txt,
        agencia=agencia,
        projeto=cliente,
        previsao=due_iso,
        responsavel=(responsavel or '').strip() or None,
        dependencias=None,
        evidencia=trecho_txt,
        inicio=pos,
        fim=pos + len(trecho_txt),
        tipo_evidencia=doc.get('kind', 'transcript'),
        aba_fonte=None,
        avisos=[] if (agencia and cliente) else ['Revise operação, cliente e responsável antes de aprovar.'],
        extrator=extrator,
        confianca='revisão humana obrigatória',
    )
    conn.execute('BEGIN IMMEDIATE')
    try:
        conn.execute('INSERT OR IGNORE INTO triagem_acoes(id,ocorrencia,candidata) VALUES(?,?,?)',
                     (acao_id, doc_row['ocorrencia'], json.dumps(cand, ensure_ascii=False)))
        conn.execute('INSERT INTO triagem_vinculos VALUES(?,?,?,?,?,1) ON CONFLICT(acao_id,documento_id,revisao) DO UPDATE SET ativo=1,evidencia=excluded.evidencia',
                     (doc_row['ocorrencia'], acao_id, doc_row['id'], doc_row['revisao'], json.dumps(cand, ensure_ascii=False)))
        conn.execute('DELETE FROM triagem_sem_acoes WHERE ocorrencia=?', (doc_row['ocorrencia'],))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    return {'ok': True, 'acao_id': acao_id, 'ocorrencia': doc_row['ocorrencia']}


def descartadas(conn):
    itens = [json.loads(r['valor']) for r in conn.execute("SELECT valor FROM triagem_estado WHERE chave LIKE 'descarte:%' ORDER BY rowid DESC")]
    return itens


def fontes_descartadas(conn):
    return [json.loads(r['valor']) for r in conn.execute("SELECT valor FROM triagem_estado WHERE chave LIKE 'descarte_fonte:%' ORDER BY rowid DESC")]


def restaurar(conn, ident, autor):
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'A restauração deve ser feita pelo dono do quadro.', 403)
    conn.execute('BEGIN IMMEDIATE')
    try:
        row = conn.execute('SELECT estado FROM triagem_acoes WHERE id=?', (ident,)).fetchone()
        if not row or row['estado'] != 'skipped' or not conn.execute("SELECT 1 FROM triagem_estado WHERE chave=?", ('descarte:' + ident,)).fetchone():
            raise regras.ErroRegra('descarte_ausente', 'Não há descarte individual para restaurar.', 409)
        if not conn.execute('SELECT 1 FROM triagem_vinculos WHERE acao_id=? AND ativo=1', (ident,)).fetchone():
            raise regras.ErroRegra('fonte_substituida', 'A fonte mudou e retirou esta sugestão. Revise a reunião original.', 409)
        conn.execute("UPDATE triagem_acoes SET estado='pending' WHERE id=?", (ident,))
        receipt = json.loads(conn.execute('SELECT valor FROM triagem_estado WHERE chave=?', ('descarte:' + ident,)).fetchone()['valor'])
        receipt.update(restaurado_em=config.agora_iso(), restaurado_por=autor)
        conn.execute('UPDATE triagem_estado SET valor=? WHERE chave=?', (json.dumps(receipt, ensure_ascii=False), 'descarte:' + ident))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    return {'ok': True, 'acao_id': ident}


def req(path):
    with urllib.request.urlopen(config.historico_url() + path, timeout=config.historico_timeout()) as resp:
        return json.loads(resp.read(8_000_001).decode('utf-8'))


def _marca_catalogo(conn, item):
    """A mesma reunião, sem mudança no catálogo e já lida por este extrator, não é baixada de novo."""
    if not item.get('updated_at'):
        return None
    row = conn.execute('SELECT valor FROM triagem_estado WHERE chave=?', ('catalogo:' + item['id'],)).fetchone()
    if not row:
        return None
    try:
        marca = json.loads(row['valor'])
        vista = datetime.fromisoformat(marca['visto_em'])
    except (ValueError, KeyError, TypeError):
        return None
    if marca.get('updated_at') != item['updated_at'] or marca.get('extrator') != EXTRATOR:
        return None
    if (datetime.now(timezone.utc) - vista).total_seconds() > config.CATALOGO_REVALIDAR_S:
        return None
    return marca


def _marcar_catalogo(conn, item):
    if not item.get('updated_at'):
        return
    marca = dict(updated_at=item['updated_at'], extrator=EXTRATOR, visto_em=datetime.now(timezone.utc).isoformat())
    conn.execute('INSERT INTO triagem_estado VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor',
                 ('catalogo:' + item['id'], json.dumps(marca)))
    conn.execute('DELETE FROM triagem_estado WHERE chave=?', ('falha_sync:' + item['id'],))
    conn.commit()


def _em_backoff_falha(conn, item):
    row = conn.execute('SELECT valor FROM triagem_estado WHERE chave=?', ('falha_sync:' + item['id'],)).fetchone()
    if not row:
        return None
    try:
        reg = json.loads(row['valor'])
    except (ValueError, TypeError):
        return None
    if item.get('updated_at') and reg.get('updated_at') != item.get('updated_at'):
        return None
    if reg.get('tentativas', 0) < _BACKOFF_FALHA_APOS:
        return None
    if datetime.now(timezone.utc).timestamp() < reg.get('proxima_em', 0):
        return reg
    return None


def _registrar_falha_sync(conn, item, err):
    chave = 'falha_sync:' + str(item.get('id'))
    row = conn.execute('SELECT valor FROM triagem_estado WHERE chave=?', (chave,)).fetchone()
    tentativas = 1
    if row:
        try:
            old = json.loads(row['valor'])
            if old.get('updated_at') == item.get('updated_at'):
                tentativas = int(old.get('tentativas', 0)) + 1
        except (ValueError, TypeError):
            pass
    atraso = 0
    if tentativas >= _BACKOFF_FALHA_APOS:
        idx = min(tentativas - _BACKOFF_FALHA_APOS, len(_BACKOFF_SEGUNDOS) - 1)
        atraso = _BACKOFF_SEGUNDOS[idx]
    reg = {
        'id': item.get('id'),
        'updated_at': item.get('updated_at'),
        'tentativas': tentativas,
        'proxima_em': datetime.now(timezone.utc).timestamp() + atraso,
        'motivo': type(err).__name__,
        'detalhe': str(err)[:200],
    }
    conn.execute('INSERT INTO triagem_estado VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor',
                 (chave, json.dumps(reg, ensure_ascii=False)))
    conn.commit()


def sincronizar(conn, reader=None):
    """Lê o catálogo e ingere cada reunião. Devolve as falhas por documento (id e motivo)."""
    if reader is None and not config.historico_url():
        return []
    reader = reader or req
    falhas = []
    since = os.environ.get('KANBAN_TRIAGEM_DESDE', '2026-10-05')
    for kind in ('transcript', 'summary'):
        offset = 0
        while True:
            listing = reader('/meetings?' + urllib.parse.urlencode(dict(kind=kind, since=since, limit=100, offset=offset)))
            for item in listing.get('items', []):
                if item['status'] not in ('complete', 'no_speech'):
                    continue
                if _marca_catalogo(conn, item):
                    continue
                backoff = _em_backoff_falha(conn, item)
                if backoff:
                    falhas.append({'id': item.get('id'), 'motivo': backoff.get('motivo', 'Falha'), 'detalhe': backoff.get('detalhe', ''), 'backoff': True})
                    continue
                try:
                    doc = reader('/meetings/' + urllib.parse.quote(item['id'], safe='') + '?offset=0&limit=30000')
                    if doc.get('source') not in FONTES_TRIAGEM:
                        _marcar_catalogo(conn, item)
                        continue
                    saved = conn.execute('SELECT revisao FROM triagem_documentos WHERE id=?', (doc['id'],)).fetchone()
                    version = conn.execute('SELECT valor FROM triagem_estado WHERE chave=?', ('extrator:' + doc['id'],)).fetchone()
                    if saved and saved['revisao'] == doc['sha256'] and version and version['valor'] == EXTRATOR:
                        _marcar_catalogo(conn, item)
                        continue
                    text = doc['text']
                    next_offset = doc.get('next_offset')
                    while next_offset is not None:
                        page = reader('/meetings/' + urllib.parse.quote(doc['id'], safe='') + '?offset=' + str(next_offset) + '&limit=30000')
                        if page['sha256'] != doc['sha256'] or page['offset'] != next_offset:
                            raise ValueError('Documento mudou durante a leitura, próxima consulta retomará')
                        text += page['text']
                        if page.get('next_offset') is not None and page['next_offset'] <= next_offset:
                            raise ValueError('Paginação não avançou')
                        next_offset = page.get('next_offset')
                    if len(text) != doc['total_characters']:
                        raise ValueError('Leitura integral incompleta')
                    if doc.get('source_sha256') and hash_text(text) != doc['source_sha256']:
                        raise ValueError('O conteúdo não confere com o hash da transcrição')
                    doc['text'] = text
                    ingerir(conn, doc)
                    _marcar_catalogo(conn, item)
                except Exception as err:
                    conn.rollback()
                    _registrar_falha_sync(conn, item, err)
                    log.warning('Reunião %s ficou para a próxima consulta: %s', item.get('id'), err, exc_info=True)
                    falhas.append({'id': item.get('id'), 'motivo': type(err).__name__, 'detalhe': str(err)[:200]})
            if listing.get('next_offset') is None:
                break
            if listing['next_offset'] <= offset:
                raise ValueError('Paginação do catálogo não avançou')
            offset = listing['next_offset']
    return falhas
