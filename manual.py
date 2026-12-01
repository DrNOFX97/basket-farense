#!/usr/bin/env python3
"""Junta estatisticas manuais (data/manual.json) ao boxscore da Swish.

A Swish tem prioridade e nunca e alterada nem comparada: do manual so entra o
que ela nao regista (campo `man` em cada jogador):
    f2, f3   2 e 3 pontos falhados (tentados - convertidos, da propria imagem)
    ro, rd   ressaltos ofensivos / defensivos (null se a imagem so tem o total)
    res      ressaltos totais (da imagem, ou ro + rd)
    ast, rb, blq, to   assistencias, roubos de bola, bloqueios, perdas

Os jogadores sao ligados pelo nome. A unica validacao e a da transcricao da
propria imagem (pts = 2*c2 + 3*c3 + cll por jogador e soma = linha TOTAL), para
apanhar erros de leitura; nao ha confronto com os valores da Swish. Jogador sem
correspondencia, ou jogo sem boxscore da Swish: ignorado com aviso.

Uso:
    python3 manual.py            # valida e aplica a data/farense.json (idempotente)
    python3 manual.py --validar  # so valida, nao escreve

Tambem e chamado por build_data.py depois de reconstruir os dados.
"""
import json
import os
import sys
import unicodedata

BASE = os.path.dirname(os.path.abspath(__file__))
MANUAL = os.path.join(BASE, 'data', 'manual.json')
OUT = os.path.join(BASE, 'data', 'farense.json')

SOMAS = ('min', 'pts', 'c2', 'a2', 'c3', 'a3', 'cll', 'tll', 'ro', 'rd', 'res', 'ast', 'rb', 'blq', 'to', 'fal')


def _norm(s):
    s = unicodedata.normalize('NFKD', str(s or ''))
    return ' '.join(''.join(c for c in s if not unicodedata.combining(c)).lower().split())


def validar_interno(fid, e, jogo=None):
    """Erros de consistencia da propria entrada (a transcricao da imagem)."""
    erros = []
    js = e.get('jogadores') or []
    for p in js:
        pts = 2 * p['c2'] + 3 * p['c3'] + p['cll']
        if pts != p['pts']:
            erros.append(f"{fid} {p['nome']}: pts {p['pts']} mas 2*{p['c2']}+3*{p['c3']}+{p['cll']} = {pts}")
        if all(k in p for k in ('ro', 'rd', 'res')) and p['ro'] + p['rd'] != p['res']:
            erros.append(f"{fid} {p['nome']}: res {p['res']} mas ro+rd = {p['ro'] + p['rd']}")
        for a, c in (('a2', 'c2'), ('a3', 'c3'), ('tll', 'cll')):
            if p[a] < p[c]:
                erros.append(f"{fid} {p['nome']}: {a} {p[a]} menor que {c} {p[c]}")
    tot = e.get('total') or {}
    for k in SOMAS:
        if k in tot and all(k in p for p in js) and sum(p[k] for p in js) != tot[k]:
            erros.append(f"{fid} total {k}: jogadores somam {sum(p[k] for p in js)}, total diz {tot[k]}")
    return erros


def aplicar(epocas, manual=None, escrever_avisos=True):
    """Anexa `man` aos jogadores. Devolve a lista de avisos/erros (texto)."""
    if manual is None:
        if not os.path.exists(MANUAL):
            return []
        manual = json.load(open(MANUAL, encoding='utf-8'))
    avisos = []
    for fid, e in manual.items():
        achado = None
        for ep in epocas:
            for t in ep['equipas']:
                if e.get('equipa') and t['id'] != e['equipa']:
                    continue
                for g in t['jogos']:
                    if str(g['fid']) == str(fid):
                        achado = (t, g)
        if not achado:
            avisos.append(f'{fid}: jogo nao encontrado em {e.get("equipa")}; ignorado')
            continue
        t, g = achado
        erros = validar_interno(fid, e, g)
        avisos += [f'ERRO {x}' for x in erros]
        if erros:
            continue  # transcricao inconsistente: nao aplica nada
        lado = 'casa' if g['emCasa'] else 'fora'
        lista = (g.get('jogadores') or {}).get(lado) or []
        if not lista:
            avisos.append(f'{fid}: sem boxscore da Swish; manual nao aplicado')
            continue
        por_nome = {_norm(p['nome']): p for p in lista}
        for p in lista:
            p.pop('man', None)  # idempotente: refaz sempre a partir do manual
        n = 0
        for m in e['jogadores']:
            s = por_nome.get(_norm(m['nome']))
            if not s:
                avisos.append(f"{fid} {m['nome']}: nao esta no boxscore da Swish; ignorado")
                continue
            man = {k: m[k] for k in ('ast', 'rb', 'blq', 'to')}
            # Alguns jogos so trazem ressaltos totais (RES), sem RO/RD.
            man['ro'] = m.get('ro')
            man['rd'] = m.get('rd')
            man['res'] = m['res'] if 'res' in m else m['ro'] + m['rd']
            man['f2'] = m['a2'] - m['c2']
            man['f3'] = m['a3'] - m['c3']
            s['man'] = man
            n += 1
        g['manual'] = {'fonte': e.get('fonte'), 'jogadores': n}
    if escrever_avisos:
        for a in avisos:
            print('  manual:', a)
    return avisos


def main(argv):
    d = json.load(open(OUT, encoding='utf-8'))
    avisos = aplicar(d['epocas'])
    if '--validar' in argv:
        print(f'{len(avisos)} aviso(s); nada escrito.')
        return 1 if any(a.startswith('ERRO') for a in avisos) else 0
    tmp = OUT + '.tmp'
    json.dump(d, open(tmp, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, OUT)
    print(f'Manual aplicado a {OUT}.')
    return 1 if any(a.startswith('ERRO') for a in avisos) else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
