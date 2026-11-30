#!/usr/bin/env python3
"""Preenche resultados em falta em data/farense.json a partir do site da FPB.

Serve de reserva quando a API da NBN23 esta em baixo. A FPB publica os
resultados e parciais por periodo (nao tem estatisticas por jogador nem
play-by-play), partilhando os mesmos identificadores de jogo (o `fid` em
farense.json e o `internalID` na ficha de jogo da FPB).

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
from datetime import datetime, timezone

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, 'data', 'farense.json')
FICHA = 'https://www.fpb.pt/ficha-de-jogo?internalID={fid}'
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


def atualizar():
    d = json.load(open(OUT, encoding='utf-8'))
    agora = datetime.now(timezone.utc)
    vistos, atualizados, falhas = 0, [], []

    for t in d['epocas'][-1]['equipas']:
        for g in t['jogos']:
            if g.get('jogado') and g.get('estado') == 'CLOSED':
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
                continue  # ainda sem resultado publicado
            casa_pts, fora_pts, parciais = r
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
            atualizados.append((t['escalao'], t['nome'], fid,
                                f'{g["casa"]} {casa_pts}-{fora_pts} {g["fora"]}'))
            time.sleep(0.3)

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
