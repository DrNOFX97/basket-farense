"""Diagnostico do gateway da NBN23 quando o GraphQL responde 502.

    python scripts/diagnostico_swish.py

Faz uma matriz de pedidos ao GraphQL para separar as causas do 502:

  - TLS 1.2 vs TLS 1.3 (OpenSSL, como o Python e o Node);
  - User-Agent exacto ("com.nbn23.fansapp/<versao>") vs com o sufixo
    "(uid=<uid>)";
  - com token valido e sem token.

Os pedidos levam os mesmos headers que o `swish_client.py` envia. As
combinacoes vao intercaladas, em varias voltas, para nao confundir um bloqueio
deterministico com instabilidade do balanceador. Nao imprime o token.

Contexto, resultados de 12/2026 e o que ja se excluiu:
docs/nbn23-api-em-baixo.md.
"""

import base64
import collections
import http.client
import json
import os
import ssl
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE)

import swish_client as sc  # noqa: E402

VOLTAS = 5
CORPO = json.dumps({'query': 'query { seasons { id name } }'})


def uid_do_token(token):
    try:
        payload = token.split('.')[1]
        payload += '=' * (-len(payload) % 4)
        return json.loads(base64.urlsafe_b64decode(payload)).get('user_id')
    except Exception:
        return None


def pedir(tls, headers):
    """Devolve (estado, inicio do corpo)."""
    ctx = ssl.create_default_context()
    ctx.maximum_version = tls
    c = http.client.HTTPSConnection('internal.nbn23.app', 443,
                                    timeout=20, context=ctx)
    try:
        c.putrequest('POST', '/graphql', skip_host=True,
                     skip_accept_encoding=True)
        for k, v in headers + [
            ('Host', 'internal.nbn23.app'),
            ('Content-Type', 'application/json'),
            ('Content-Length', str(len(CORPO))),
        ]:
            c.putheader(k, v)
        c.endheaders(CORPO.encode())
        r = c.getresponse()
        return r.status, r.read(120).decode('utf-8', 'replace')
    finally:
        c.close()


def main():
    s = sc.Swish()
    s.refresh()
    token = s.id_token
    base = s._headers()
    base.pop('User-Agent', None)

    curto = f'{sc.PKG}/{sc.VERSION}'
    uid = uid_do_token(token) or 'desconhecido'
    com_uid = f'{curto} (uid={uid})'

    def cabecalhos(ua, com_token=True):
        h = dict(base)
        h['User-Agent'] = ua
        h['Accept'] = '*/*'
        if not com_token:
            h.pop('Authorization', None)
        return list(h.items())

    casos = [
        ('TLS1.2 UA curto', ssl.TLSVersion.TLSv1_2, cabecalhos(curto)),
        ('TLS1.3 UA curto', ssl.TLSVersion.TLSv1_3, cabecalhos(curto)),
        ('TLS1.2 UA uid', ssl.TLSVersion.TLSv1_2, cabecalhos(com_uid)),
        ('TLS1.3 UA uid', ssl.TLSVersion.TLSv1_3, cabecalhos(com_uid)),
        ('sem token', ssl.TLSVersion.TLSv1_2, cabecalhos(curto, False)),
    ]

    contagem = collections.Counter()
    exemplos = {}
    for _ in range(VOLTAS):
        for nome, tls, headers in casos:
            try:
                st, corpo = pedir(tls, headers)
            except Exception as e:  # noqa: BLE001
                st, corpo = f'{type(e).__name__}', ''
            contagem[(nome, st)] += 1
            if st != 200:
                exemplos.setdefault((nome, st), corpo.replace('\n', ' '))

    print(f'{VOLTAS} voltas, resultados por caso:')
    for nome, *_ in casos:
        partes = [f'{st} x{n}' for (c, st), n in sorted(contagem.items())
                  if c == nome]
        print(f'  {nome:18s} {", ".join(partes)}')

    print()
    for (nome, st), corpo in exemplos.items():
        if st in (400, 401, 411, 500):
            print(f'  {nome} -> {st}: {corpo[:110]}')

    def sempre(nome, estado):
        return contagem[(nome, estado)] == VOLTAS

    print()
    if sempre('TLS1.2 UA curto', 200):
        print('OK: o caminho do cliente (TLS 1.2 + UA curto) devolve 200.')
    elif sempre('TLS1.2 UA curto', 502):
        print('FALHA: nem TLS 1.2 + UA curto passa. Se "sem token" tambem der')
        print('502, e provavel que a NBN23 esteja mesmo em baixo; confirmar')
        print('em duas redes e nos logs do GitHub Actions.')
    elif sempre('TLS1.2 UA curto', 500):
        print('O gateway aceita o pedido mas a aplicacao rejeita-o: falta ou')
        print('esta errado algum header da app (ver o corpo acima, costuma ser')
        print('"Invalid version"). Comparar com swish_client._headers().')
    else:
        print('INSTAVEL: os pedidos nao dao sempre o mesmo codigo. Repetir')
        print('antes de concluir seja o que for.')

    if sempre('TLS1.3 UA curto', 502) and sempre('TLS1.2 UA curto', 200):
        print('Esperado: TLS 1.3 com OpenSSL e recusado. O cliente forca 1.2.')
    if sempre('TLS1.2 UA uid', 502) and sempre('TLS1.2 UA curto', 200):
        print('Esperado: o sufixo "(uid=...)" e recusado. Nao voltar a usa-lo.')

    sem_token = sorted({st for (c, st), _ in contagem.items()
                        if c == 'sem token'})
    print(f'\nControlo sem token: {sem_token} (401 = gateway de pe, mas nao '
          'prova que aceite os nossos pedidos).')


if __name__ == '__main__':
    main()
