#!/usr/bin/env python3
"""Gera data/adversarios.json: os melhores marcadores de cada equipa adversaria.

Fica num ficheiro a parte (e nao em farense.json) para a app so o pedir quando
alguem abre o cartao de uma equipa na classificacao. So cobre a epoca mais
recente. Para cada equipa da classificacao de cada escalao (menos a nossa):
  - groupStatsByTeamPlayers: jogos, pontos, minutos, faltas e lances livres
    (convertidos e falhados) por jogador;
  - player: nome e numero (so dos que entram no top; guardados no proprio
    ficheiro, por isso um jogador so e pedido uma vez).

Uso:
    python3 adversarios.py

Se a API falhar a meio, sai com erro e o ficheiro anterior fica como estava.
"""
import json
import os
import sys
import time

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)
import build_data as b  # noqa: E402  (reaproveita cliente, cache e queries)

FARENSE = os.path.join(BASE, 'data', 'farense.json')
OUT = os.path.join(BASE, 'data', 'adversarios.json')
TOP = 5

Q_JOGADORES = """query G($projectKey: String!, $competitionFid: String!, $groupFid: String!, $teamFid: String!) {
  groupStatsByTeamPlayers(projectKey: $projectKey, competitionFid: $competitionFid, groupFid: $groupFid, teamFid: $teamFid) {
    playerFid games points pointsAVG timePlayedAVG fouls freeThrowsMade freeThrowsFailed } }"""
Q_JOGADOR = """query P($projectKey: String!, $competitionFid: String!, $teamFid: String!, $fid: String!) {
  player(projectKey: $projectKey, competitionFid: $competitionFid, teamFid: $teamFid, fid: $fid) {
    fid name lastName number } }"""


def nomes_anteriores():
    """fid do jogador -> (nome, numero), lidos do ficheiro anterior."""
    if not os.path.exists(OUT):
        return {}
    try:
        antes = json.load(open(OUT, encoding='utf-8'))
    except (OSError, ValueError):
        return {}
    out = {}
    for ep in (antes.get('epocas') or {}).values():
        for esc in ep.values():
            for lista in esc.values():
                for m in lista:
                    if m.get('nome'):
                        out[str(m['fid'])] = (m['nome'], m.get('num'))
    return out


def main():
    dados = json.load(open(FARENSE, encoding='utf-8'))
    ep = dados['epocas'][-1]
    conhecidos = nomes_anteriores()
    saida, equipas, chamadas = {}, 0, 0

    for t in ep['equipas']:
        grupos = t.get('classificacao') or []
        if not grupos:
            continue
        pk, cf, tf = t['projectKey'], t['compFid'], t['teamFid']
        d = b.gql(f'stand_{tf}_{cf}', b.Q_STAND, {'projectKey': pk, 'competitionFid': cf, 'teamFid': tf})
        lista = (d.get('data') or {}).get('standingsByTeam') or []
        gfid = ((lista[0] if lista else {}).get('group') or {}).get('fid')
        if not gfid:
            print(f"  {t['nomeCurto']}: sem grupo na classificacao; ignorado")
            continue
        por_equipa = {}
        for l in grupos[0].get('linhas') or []:
            adv = str(l['fid'])
            if adv == str(tf):
                continue
            # Chave com 'll': as respostas antigas em cache nao tinham os lances livres.
            r = b.gql(f'advjogll_{adv}_{cf}', Q_JOGADORES,
                      {'projectKey': pk, 'competitionFid': cf, 'groupFid': gfid, 'teamFid': adv})
            chamadas += 1
            stats = [s for s in ((r.get('data') or {}).get('groupStatsByTeamPlayers') or [])
                     if s.get('points')]
            stats.sort(key=lambda s: s['points'], reverse=True)
            top = []
            for s in stats[:TOP]:
                fid = str(s['playerFid'])
                if fid not in conhecidos:
                    p = b.gql(f'jogador_{adv}_{fid}', Q_JOGADOR,
                              {'projectKey': pk, 'competitionFid': cf, 'teamFid': adv, 'fid': fid})
                    chamadas += 1
                    pj = (p.get('data') or {}).get('player') or {}
                    nome = ((pj.get('name') or '') + ' ' + (pj.get('lastName') or '')).strip()
                    conhecidos[fid] = (nome or None, pj.get('number'))
                nome, num = conhecidos[fid]
                top.append({
                    'fid': fid, 'nome': nome, 'num': num, 'j': s.get('games'),
                    'pts': s['points'], 'ppg': round(s.get('pointsAVG') or 0, 1),
                    'min': round(s.get('timePlayedAVG') or 0), 'ft': s.get('fouls'),
                # Lances livres convertidos e tentados (a API da os falhados).
                'llc': s.get('freeThrowsMade') or 0,
                'lla': (s.get('freeThrowsMade') or 0) + (s.get('freeThrowsFailed') or 0)})
            por_equipa[adv] = top
            equipas += 1
        saida[t['id']] = por_equipa
        print(f"  {t['nomeCurto']:12} {len(por_equipa)} equipas")

    if not equipas:
        raise SystemExit('ERRO: nenhuma equipa adversaria encontrada; ficheiro anterior mantido.')

    out = {'gerado': time.strftime('%Y-%m-%d %H:%M'), 'epocas': {ep['id']: saida}}
    tmp = OUT + '.tmp'
    json.dump(out, open(tmp, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, OUT)
    print(f'\n{OUT}  {os.path.getsize(OUT) / 1024:.0f} KB  |  {equipas} equipas, {chamadas} pedidos a API')


if __name__ == '__main__':
    main()
