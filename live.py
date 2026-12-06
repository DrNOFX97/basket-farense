#!/usr/bin/env python3
"""Estado ao vivo do Farense, por polling a API NBN23.

A API nao tem WebSocket nem subscriptions: cada accao da mesa e escrita no
backend durante o jogo, por isso polling da o mesmo resultado com 3 a 5 s de
atraso.

Mantem a agenda em cache 5 minutos e so consulta os jogos que estao a decorrer.
"""
import datetime
import json
import os
import threading
import time

from swish_client import Swish

# Mesmas janelas e TTL que netlify/functions/live.mjs.
TTL_AGENDA = 300
TTL_AGENDA_JOGO = 30
JANELA_ANTES = datetime.timedelta(minutes=30)
JANELA_DEPOIS = datetime.timedelta(hours=4)
# Jogos acabados ha pouco continuam em `terminados` ate o JSON os ter.
JANELA_TERMINADOS = datetime.timedelta(hours=5)
timedelta0 = datetime.timedelta(0)
TTL_TERMINADO = 300



def limpar_foto(v):
    """A API usa 'N/A' quando o jogador nao tem fotografia."""
    v = str(v or '').strip()
    return None if not v or v.upper() in ('N/A', 'NA', 'NULL') else v


BASE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(BASE, 'data', 'farense.json')

Q_SCHED = """query S($projectKey: String!, $competitionFid: String!, $teamFid: String!) {
  teamMatch(projectKey: $projectKey, competitionFid: $competitionFid, teamFid: $teamFid) {
    fid date timeStatus { status period time }
    homeTeam { id name } awayTeam { id name }
    scores { total { homeScore awayScore } }
  } }"""

Q_MATCH = """query L($projectKey: String!, $fid: String!) {
  matchBy(projectKey: $projectKey, fid: $fid) {
    fid status date roundName
    homeTeam { fid name } awayTeam { fid name }
    scores { total { homeScore awayScore }
             partials { period homeScore awayScore } }
    timeStatus { status period time }
    stats { biggestLead { homeTeam awayTeam } timesTied leadChanges }
    boxscore {
      homeTeam { players { player { fid name lastName number photo } stats {
        timePlayed points inArcThrowsMade outArcThrowsMade freeThrowsMade
        freeThrowsFailed fouls receivedFouls fibaRating plusMinus } } }
      awayTeam { players { player { fid name lastName number photo } stats {
        timePlayed points inArcThrowsMade outArcThrowsMade freeThrowsMade
        freeThrowsFailed fouls receivedFouls fibaRating plusMinus } } } }
    actions { period time actor { fid type } code subCode value result teamFid createdAt isEdited sequence }
    events { code createdAt }
  } }"""


def equipas():
    d = json.load(open(DATA, encoding='utf-8'))
    vistas, out = set(), []
    for ep in d['epocas']:
        for t in ep['equipas']:
            k = (t['projectKey'], t['compFid'], t['teamFid'])
            if k in vistas:
                continue
            vistas.add(k)
            out.append(t)
    return out


def pontos_do_fluxo(out):
    """O placard da Swish so atualiza no fim de cada periodo; o fluxo de jogo
    (accoes) e em direto. Marcador, parciais, periodo e pontos por jogador saem da soma das accoes de pontos
    (igual ao overlay.html). Sem accoes, ficam os valores do placard."""
    tot, per, por_jog = {'casa': 0, 'fora': 0}, {}, {}
    viu = False
    for a in out['accoes']:
        if a[4] != 'POINTS' or not a[7]:
            continue
        lado = ('casa' if str(a[8]) == str(out['casaFid'])
                else 'fora' if str(a[8]) == str(out['foraFid']) else None)
        if not lado:
            continue
        v = a[6] or (1 if a[5] == 'FREE_THROW' else 3 if a[5] == 'OUT_ARC' else 2)
        tot[lado] += v
        per.setdefault(a[0], {'casa': 0, 'fora': 0})[lado] += v
        if a[2]:
            por_jog[str(a[2])] = por_jog.get(str(a[2]), 0) + v
        viu = True
    if not viu:
        return
    out['pontos'] = [tot['casa'], tot['fora']]
    out['parciais'] = [[p, d['casa'], d['fora']] for p, d in sorted(per.items())]
    # Pontos por jogador (melhores marcadores) saem tambem das accoes.
    for lista in out['jogadores'].values():
        for j in lista:
            j['pts'] = por_jog.get(str(j['fid']), 0)
    # Periodo: um SOQ por periodo iniciado; sem eventos, o maior periodo das accoes.
    soq = sum(1 for e in out['eventos'] if e[0] == 'SOQ')
    per_acc = max((a[0] or 0) for a in out['accoes'])
    out['periodo'] = soq or per_acc or out['periodo']


class Estado:
    def __init__(self):
        self.c = Swish()
        self.equipas = equipas()
        self.lock = threading.Lock()
        self.schedules = {}
        self.tsched = 0.0
        self.snap = {'atualizado': None, 'jogos': [], 'erro': None}
        self.ultimo_erro = None
        self.terminado_cache = {}  # fid -> (jogo, instante)
        self.ultimo_bom = {}  # fid -> (jogo, instante) do último detalhe obtido sem erro

    # -- agenda ---------------------------------------------------------
    @staticmethod
    def em_janela(m, agora):
        # As horas da API sao locais mas terminam em Z: compara-se sem fusos.
        try:
            dt = datetime.datetime.strptime((m.get('date') or '')[:19], '%Y-%m-%dT%H:%M:%S')
        except ValueError:
            return False
        ts = m.get('timeStatus') or {}
        return (ts.get('status') != 'FINISHED'
                and dt - agora < JANELA_ANTES and agora - dt < JANELA_DEPOIS)

    def ha_jogo_na_janela(self):
        agora = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
        return any(self.em_janela(e['m'], agora) for e in self.schedules.values())

    def agenda(self):
        max_idade = TTL_AGENDA_JOGO if self.ha_jogo_na_janela() else TTL_AGENDA
        if self.schedules and time.time() - self.tsched < max_idade:
            return self.schedules
        sched = {}
        for t in self.equipas:
            try:
                st, d = self.c.gql(Q_SCHED, {'projectKey': t['projectKey'],
                                             'competitionFid': t['compFid'],
                                             'teamFid': t['teamFid']})
                if st != 200:
                    self.ultimo_erro = f'{t["nome"]}: HTTP {st}'
                    continue
                for m in (d.get('data') or {}).get('teamMatch') or []:
                    sched[m['fid']] = {'m': m, 'eq': t}
            except Exception as e:  # rede, token, o que for
                self.ultimo_erro = f'{t["nome"]}: {e}'
        if sched:
            self.schedules = sched
            self.tsched = time.time()
        return self.schedules

    def candidatos(self):
        sched = self.agenda()
        # LIVE na agenda, ou dentro da janela horaria: a agenda pode estar
        # atrasada e o detalhe do jogo diz a verdade.
        agora = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
        return [fid for fid, e in sched.items()
                if (e['m'].get('timeStatus') or {}).get('status') == 'LIVE'
                or self.em_janela(e['m'], agora)]

    def recentes(self, excluir):
        # Acabados nas ultimas horas: a agenda da-os como CLOSED.
        agora = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
        out = []
        for fid, e in self.agenda().items():
            if fid in excluir:
                continue
            try:
                dt = datetime.datetime.strptime((e['m'].get('date') or '')[:19], '%Y-%m-%dT%H:%M:%S')
            except ValueError:
                continue
            estado = (e['m'].get('timeStatus') or {}).get('status')
            if estado in ('FINISHED', 'CLOSED') and timedelta0 < agora - dt < JANELA_TERMINADOS:
                out.append(fid)
        return out

    def terminado(self, fid):
        c = self.terminado_cache.get(fid)
        if c and time.time() - c[1] < TTL_TERMINADO:
            return c[0]
        j = self.jogo(fid)
        if j and j['status'] != 'CLOSED':
            j = None
        self.terminado_cache[fid] = (j, time.time())
        return j

    # -- jogo -----------------------------------------------------------
    def jogo(self, fid):
        e = self.agenda().get(fid)
        if not e:
            return None
        t = e['eq']
        st, d = self.c.gql(Q_MATCH, {'projectKey': t['projectKey'], 'fid': fid})
        if st != 200:
            raise RuntimeError(f'HTTP {st}')
        if d.get('errors'):
            self.ultimo_erro = d['errors'][0].get('message')
        m = ((d.get('data') or {}).get('matchBy') or [None])[0]
        if not m:
            return None
        ts = m.get('timeStatus') or {}
        sc = (m.get('scores') or {}).get('total') or {}
        out = {
            'fid': fid, 'status': m.get('status'), 'inicio': m.get('date'),
            'jornada': m.get('roundName'),
            'periodo': ts.get('period'), 'relogio': ts.get('time'),
            'casa': (m.get('homeTeam') or {}).get('name'),
            'fora': (m.get('awayTeam') or {}).get('name'),
            'casaFid': (m.get('homeTeam') or {}).get('fid'),
            'foraFid': (m.get('awayTeam') or {}).get('fid'),
            'pontos': [sc.get('homeScore'), sc.get('awayScore')],
            'parciais': [[q['period'], q['homeScore'], q['awayScore']]
                         for q in ((m.get('scores') or {}).get('partials') or [])],
            'lideranca': None,
            'jogadores': {'casa': [], 'fora': []},
            'accoes': [], 'eventos': [],
            'equipa': {'id': t['id'], 'nome': t['nomeCurto'],
                       'teamFid': t['teamFid'], 'compFid': t['compFid'],
                       'competicao': t['competicao'], 'epoca': t['epoca']},
        }
        stt = m.get('stats') or {}
        if stt.get('biggestLead'):
            out['lideranca'] = {
                'maiorCasa': (stt['biggestLead'] or {}).get('homeTeam'),
                'maiorFora': (stt['biggestLead'] or {}).get('awayTeam'),
                'empates': stt.get('timesTied'), 'trocas': stt.get('leadChanges')}
        for side, k in (('casa', 'homeTeam'), ('fora', 'awayTeam')):
            for r in (((m.get('boxscore') or {}).get(k) or {}).get('players') or []):
                if not r.get('stats'):
                    continue
                p, s = r.get('player') or {}, r['stats']
                out['jogadores'][side].append({
                    'fid': p.get('fid'), 'num': p.get('number'),
                    'nome': ((p.get('name') or '') + ' ' + (p.get('lastName') or '')).strip(),
                    'min': s.get('timePlayed'), 'pts': s.get('points'),
                    'c2': s.get('inArcThrowsMade'), 'c3': s.get('outArcThrowsMade'),
                    'cll': s.get('freeThrowsMade'), 'fll': s.get('freeThrowsFailed'),
                    'foto': limpar_foto(p.get('photo')),
                    'ft': s.get('fouls'), 'fr': s.get('receivedFouls'),
                    'val': s.get('fibaRating'), 'pm': s.get('plusMinus')})
        for a in sorted(m.get('actions') or [],
                        key=lambda a: (a.get('period') or 0, a.get('time') or 0)):
            out['accoes'].append([
                a.get('period'), a.get('time'),
                (a.get('actor') or {}).get('fid'), (a.get('actor') or {}).get('type'),
                a.get('code'), a.get('subCode'), a.get('value'),
                a.get('result'), a.get('teamFid'),
                a.get('createdAt'), bool(a.get('isEdited')),
                int(a['sequence']) if a.get('sequence') is not None else None])
        out['eventos'] = sorted(([e.get('code'), e.get('createdAt')]
                                 for e in m.get('events') or []), key=lambda e: e[1] or '')
        pontos_do_fluxo(out)
        return out

    # -- ciclo ----------------------------------------------------------
    def atualizar(self):
        jogos, terminados = [], []
        self.ultimo_erro = None
        try:
            cands = self.candidatos()
            for fid in cands:
                try:
                    j = self.jogo(fid)
                    if j and j['status'] == 'LIVE':
                        jogos.append(j)
                        self.ultimo_bom[fid] = (j, time.time())
                    elif j and j['status'] == 'CLOSED':
                        terminados.append(j)
                except Exception as e:
                    self.ultimo_erro = f'jogo {fid}: {e}'
                    # Falha pontual: mantém o último estado bom (90 s) em vez de
                    # fazer o jogo desaparecer do direto (igual ao live.mjs).
                    ant = self.ultimo_bom.get(fid)
                    if ant and time.time() - ant[1] < 90:
                        jogos.append(ant[0])
            for fid in self.recentes(set(cands)):
                try:
                    j = self.terminado(fid)
                    if j:
                        terminados.append(j)
                except Exception as e:
                    self.ultimo_erro = f'terminado {fid}: {e}'
        except Exception as e:
            self.ultimo_erro = str(e)
        snap = {
            'atualizado': datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
            'jogos': jogos, 'terminados': terminados, 'erro': self.ultimo_erro,
        }
        with self.lock:
            self.snap = snap
        return snap

    def loop(self):
        while True:
            try:
                s = self.atualizar()
                vivo = any(j['status'] == 'LIVE' for j in s['jogos'])
                time.sleep(4 if vivo else 25)
            except Exception:
                time.sleep(15)
