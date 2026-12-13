#!/usr/bin/env python3
"""Preenche resultados em falta em data/farense.json a partir do site da FPB.

Serve de reserva quando a API da NBN23 esta em baixo. A FPB publica os
resultados e parciais por periodo (nao tem estatisticas por jogador nem
play-by-play), partilhando os mesmos identificadores de jogo (o `fid` em
farense.json e o `internalID` na ficha de jogo da FPB).

A ficha de jogo demora a receber o resultado: por vezes a pagina da
competicao (/resultados/<compFid>) ja o tem. A segunda passagem le essa
pagina e usa o `internalID` de cada ficha como chave, sem comparar nomes.
Como essa pagina nao publica parciais, os jogos fechados assim voltam a
ficha (so nos 30 dias seguintes) para preencher os parciais quando ela
ficar completa, sem mexer no placar.

Uso:
    python3 fpb_fallback.py            # atualiza jogos passados ainda nao fechados
    python3 fpb_fallback.py --todos    # tenta todos os jogos nao fechados
"""
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, 'data', 'farense.json')
FICHA = 'https://www.fpb.pt/ficha-de-jogo?internalID={fid}'
RESULTADOS = 'https://www.fpb.pt/resultados/{comp}'
UA = 'Mozilla/5.0 (compatible; farense-basket/1.0)'
TODOS = '--todos' in sys.argv


def _get(url, tentativas=3):
    for n in range(tentativas):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read().decode('utf-8', 'ignore')
        except Exception:
            if n == tentativas - 1:
                raise
            time.sleep(2 * (n + 1))


def parse_ficha(html):
    """Devolve (casa_pts, fora_pts, parciais) ou None se o jogo nao tem resultado.

    parciais = [[periodo, casa, fora], ...]. casa/fora sao os pontos totais.
    """
    i = html.find('match-highlights')
    if i < 0:
        return None
    frag = html[i:i + 4000]
    # pontos totais: os dois primeiros <span> com numero no cabecalho
    nums = re.findall(r'<span[^>]*>\s*(\d{1,3})\s*</span>', frag)
    detag = re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', frag))
    parciais_raw = re.findall(r'Q(\d)\s*(\d+)\s*-\s*(\d+)', detag)
    if len(nums) < 2:
        return None
    casa_pts, fora_pts = int(nums[0]), int(nums[1])
    parciais = [[int(p), int(c), int(f)] for p, c, f in parciais_raw]
    # validacao: se ha parciais, a soma tem de bater com os totais
    if parciais:
        sc = sum(c for _, c, _ in parciais)
        sf = sum(f for _, _, f in parciais)
        if sc != casa_pts or sf != fora_pts:
            # cabecalho e parciais inconsistentes: confiar na soma dos parciais
            casa_pts, fora_pts = sc, sf
    # um jogo sem pontos nenhuns (0-0 sem parciais) nao esta jogado
    if casa_pts == 0 and fora_pts == 0 and not parciais:
        return None
    return casa_pts, fora_pts, parciais


# Na pagina da competicao cada jogo e um <a href="/ficha-de-jogo?internalID=...">
# com o placar em dois <h3 class="results_text">. O internalID e o mesmo `fid`.
# O jogo seguinte comeca no proximo href, por isso o placar e procurado apenas
# dentro do bloco de cada jogo: um jogo ainda sem resultado nao herda o placar
# do seguinte.
PADRAO_JOGO = re.compile(r'href="/ficha-de-jogo\?internalID=(?P<fid>\d+)"')
PADRAO_PLACAR = re.compile(
    r'class="results_text[^"]*"[^>]*>\s*(?P<casa>\d{1,3})\s*</h3>'
    r'.*?'
    r'class="results_text right[^"]*"[^>]*>\s*(?P<fora>\d{1,3})\s*</h3>',
    re.S)


def parse_resultados(html):
    """Devolve {fid: (casa_pts, fora_pts)} da pagina /resultados/<competicao>."""
    out = {}
    marcas = list(PADRAO_JOGO.finditer(html))
    for i, m in enumerate(marcas):
        fim = marcas[i + 1].start() if i + 1 < len(marcas) else len(html)
        p = PADRAO_PLACAR.search(html, m.end(), fim)
        if p:
            out[m.group('fid')] = (int(p.group('casa')), int(p.group('fora')))
    return out


def aplicar(g, casa_pts, fora_pts, parciais):
    em_casa = g.get('emCasa')
    meus = casa_pts if em_casa else fora_pts
    adv = fora_pts if em_casa else casa_pts
    g['meus'] = meus
    g['adv'] = adv
    g['resultado'] = 'V' if meus > adv else ('D' if meus < adv else 'E')
    g['parciais'] = parciais
    g['estado'] = 'CLOSED'
    g['jogado'] = True
    g['fonteResultado'] = 'fpb'  # marca a origem; sem stats por jogador


def atualizar():
    d = json.load(open(OUT, encoding='utf-8'))
    agora = datetime.now(timezone.utc)
    vistos, atualizados, falhas = 0, [], []
    pendentes = {}  # compFid -> [(equipa, jogo)]
    sem_parciais = []  # fechados pela FPB cuja ficha ainda nao tinha parciais
    limite = agora - timedelta(days=30)  # nao revisitar fichas antigas

    for t in d['epocas'][-1]['equipas']:
        for g in t['jogos']:
            if g.get('jogado') and g.get('estado') == 'CLOSED':
                # O resultado veio da pagina da competicao, que nao tem
                # parciais. A ficha completa-se mais tarde: volta-se a ela
                # so para preencher o que falta, sem tocar no resultado.
                if (g.get('fonteResultado') == 'fpb' and not g.get('parciais')
                        and g.get('fid')):
                    try:
                        recente = datetime.fromisoformat(
                            g['data'].replace('Z', '+00:00')) >= limite
                    except Exception:
                        recente = False
                    if recente:
                        sem_parciais.append((t, g))
                continue
            # so jogos cuja data ja passou (salvo --todos)
            if not TODOS:
                try:
                    data_jogo = datetime.fromisoformat(g['data'].replace('Z', '+00:00'))
                except Exception:
                    continue
                if data_jogo > agora:
                    continue
            fid = g.get('fid')
            if not fid:
                continue
            vistos += 1
            try:
                html = _get(FICHA.format(fid=fid))
                r = parse_ficha(html)
            except Exception as e:
                falhas.append((fid, str(e)[:60]))
                continue
            if not r:
                # ainda sem resultado na ficha: tentar a pagina da competicao
                pendentes.setdefault(t.get('compFid'), []).append((t, g))
                continue
            casa_pts, fora_pts, parciais = r
            aplicar(g, casa_pts, fora_pts, parciais)
            atualizados.append((t['escalao'], t['nome'], fid,
                                f'{g["casa"]} {casa_pts}-{fora_pts} {g["fora"]}'))
            time.sleep(0.3)

    # A ficha demora a receber o resultado; a pagina da competicao costuma
    # actualizar primeiro. So se usa para os jogos que ficaram por fechar.
    for comp, lista in pendentes.items():
        if not comp:
            continue
        try:
            resultados = parse_resultados(_get(RESULTADOS.format(comp=comp)))
        except Exception as e:
            falhas.append((comp, str(e)[:60]))
            continue
        for t, g in lista:
            r = resultados.get(str(g.get('fid')))
            if not r:
                continue
            casa_pts, fora_pts = r
            aplicar(g, casa_pts, fora_pts, [])
            atualizados.append((t['escalao'], t['nome'], g['fid'],
                                f'{g["casa"]} {casa_pts}-{fora_pts} {g["fora"]}'))

    # O resultado veio da pagina da competicao, que nao publica parciais.
    # Quando a ficha ficar completa, os parciais entram sem mexer no placar.
    parciais_novos = []
    for t, g in sem_parciais:
        try:
            r = parse_ficha(_get(FICHA.format(fid=g['fid'])))
        except Exception as e:
            falhas.append((g['fid'], str(e)[:60]))
            continue
        if r and r[2]:
            g['parciais'] = r[2]
            parciais_novos.append((t['escalao'], t['nome'], g['fid'],
                                   f'{g["casa"]} {g.get("meus")}-{g.get("adv")} {g["fora"]}'))
        time.sleep(0.3)

    if parciais_novos:
        atualizados.extend(parciais_novos)

    if atualizados:
        d['atualizadoFPB'] = agora.strftime('%Y-%m-%d %H:%M')
        tmp = OUT + '.tmp'
        json.dump(d, open(tmp, 'w', encoding='utf-8'), ensure_ascii=False)
        os.replace(tmp, OUT)

    print(f'Jogos verificados (data passada, nao fechados): {vistos}')
    print(f'Atualizados a partir da FPB: {len(atualizados)}')
    for esc, nome, fid, res in atualizados:
        print(f'  [{esc}] {res}  (fid {fid})')
    if falhas:
        print(f'Falhas de rede: {len(falhas)}')
        for fid, err in falhas[:10]:
            print(f'  fid {fid}: {err}')
    return 0 if not falhas else 1


if __name__ == '__main__':
    sys.exit(atualizar())
