#!/usr/bin/env python3
"""
swish_client.py — cliente para a API do SWISH by NBN23.

Fluxo recuperado por engenharia reversa do APK 2.17.0 (com.nbn23.fansapp):
  BuildConfig.FIREBASE_ANDROID_WEBCLIENTID / API key  -> Firebase Auth (email+password)
  idToken do Firebase                                 -> Authorization: Bearer <idToken>
  BuildConfig.GRAPHQL_URL                             -> https://internal.nbn23.app/graphql

Credenciais, por ordem de preferência:
  env  SWISH_EMAIL / SWISH_PASSWORD
  ficheiro .env ao lado deste script   (SWISH_EMAIL=... e SWISH_PASSWORD=...)

O token fica em cache no directório de cache do utilizador, nunca no projecto.

Uso:
  python3 swish_client.py login
  python3 swish_client.py q 'query { home { competition { fid name projectKey } } }'
  python3 swish_client.py q-file gql/query_GetHomeData.graphql
"""

import json
import os
import random
import ssl
import sys
import time
import urllib.error
import urllib.request
import uuid

# O gateway da API devolve 502 HTML quando o User-Agent não é exactamente o da
# app: "com.nbn23.fansapp/<versão>". O sufixo "(uid=<uid>)" que aqui esteve
# (12/2026) passou a ser rejeitado com 502; sem ele o mesmo pedido devolve 200.
# O x-package-version tem de ser o mesmo da versão no UA.
# Mantemos retry para 502/503/504 transitórios, com a política da app
# (Apollo RetryLink: até 5 tentativas, 300-3000 ms, jitter).
GATEWAY_RETRY_STATUS = {502, 503, 504}
GATEWAY_RETRY_MAX = 5
GATEWAY_RETRY_DELAY_MIN = 0.3
GATEWAY_RETRY_DELAY_MAX = 3.0

FIREBASE_KEY = 'AIzaSyDfES1qET23MQ0Y5_cgbDYbeQ168xVcpiA'
GRAPHQL_URL = 'https://internal.nbn23.app/graphql'
PKG = 'com.nbn23.fansapp'
VERSION = '2.17.0'
BASE = os.path.dirname(os.path.abspath(__file__))

# O gateway devolve 502 a pedidos TLS 1.3 feitos com OpenSSL (Python e Node);
# a app (BoringSSL) e o curl do Windows (Schannel) passam. Com TLS 1.2 o mesmo
# pedido devolve 200, por isso fixamos a versao aqui. Ver docs/nbn23-api-em-baixo.md.
TLS_CTX = ssl.create_default_context()
TLS_CTX.maximum_version = ssl.TLSVersion.TLSv1_2


def _cache_dir():
    if os.name == 'nt':
        raiz = os.environ.get('LOCALAPPDATA') or os.path.expanduser('~')
    else:
        raiz = os.environ.get('XDG_CACHE_HOME') or os.path.join(os.path.expanduser('~'), '.cache')
    pasta = os.path.join(raiz, 'farense-basket')
    try:
        os.makedirs(pasta, exist_ok=True)
    except OSError:
        pass
    return pasta


def _device_id():
    path = os.path.join(_cache_dir(), 'device_id')
    try:
        with open(path, encoding='utf-8') as f:
            value = f.read().strip()
        if value:
            return value
    except OSError:
        pass
    value = str(uuid.uuid4())
    try:
        with open(path, 'w', encoding='utf-8') as f:
            f.write(value)
        os.chmod(path, 0o600)
    except OSError:
        pass
    return value


TOKEN_CACHE = os.path.join(_cache_dir(), 'token.json')

ENV_FILE = os.path.join(BASE, '.env')


def _post(url, body, headers=None, timeout=60, tentativas=4):
    req = urllib.request.Request(
        url, data=json.dumps(body).encode(),
        headers={'Content-Type': 'application/json', **(headers or {})},
        method='POST')
    # Timeouts e falhas de ligação são pontuais (já deitaram uma corrida abaixo):
    # repete com espera crescente antes de desistir.
    for n in range(tentativas):
        try:
            return _enviar(req, timeout)
        except (TimeoutError, urllib.error.URLError, ConnectionError):
            if n == tentativas - 1:
                raise
            time.sleep(3 * (n + 1))


def _post_com_retry_gateway(url, body, headers=None, timeout=60):
    """Como _post, mas também repete em 502/503/504 transitórios, com
    atraso crescente e jitter, a mesma política que a app oficial usa
    (Apollo RetryLink)."""
    st, d = _post(url, body, headers, timeout=timeout)
    tentativa = 1
    while st in GATEWAY_RETRY_STATUS and tentativa < GATEWAY_RETRY_MAX:
        atraso = min(GATEWAY_RETRY_DELAY_MAX,
                     GATEWAY_RETRY_DELAY_MIN * (2 ** (tentativa - 1)))
        atraso *= 0.5 + random.random()  # jitter
        time.sleep(atraso)
        st, d = _post(url, body, headers, timeout=timeout)
        tentativa += 1
    return st, d


def _enviar(req, timeout):
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=TLS_CTX) as r:
            return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw or b'{}')
        except json.JSONDecodeError:
            return e.code, {'raw': raw.decode('utf-8', 'replace')[:400]}


def _ler_env(caminho):
    valores = {}
    try:
        linhas = open(caminho, encoding='utf-8').read().splitlines()
    except OSError:
        return valores
    for linha in linhas:
        linha = linha.strip()
        if not linha or linha.startswith('#') or '=' not in linha:
            continue
        chave, _, valor = linha.partition('=')
        valores[chave.strip()] = valor.strip().strip("\"'")
    return valores


def credentials():
    email = os.environ.get('SWISH_EMAIL')
    pw = os.environ.get('SWISH_PASSWORD')
    if not (email and pw):
        env = _ler_env(ENV_FILE)
        email = email or env.get('SWISH_EMAIL')
        pw = pw or env.get('SWISH_PASSWORD')
    if email and pw:
        return email, pw
    raise SystemExit(
        'faltam credenciais: define SWISH_EMAIL e SWISH_PASSWORD '
        f'no ambiente ou em {ENV_FILE}')


class Swish:
    def __init__(self):
        self.id_token = None
        self.refresh_token = None
        self.device_id = _device_id()
        self._load_token()

    # -- token cache ---------------------------------------------------
    def _load_token(self):
        if not os.path.exists(TOKEN_CACHE):
            return
        try:
            d = json.load(open(TOKEN_CACHE))
            self.id_token = d.get('idToken')
            self.refresh_token = d.get('refreshToken')
        except Exception:
            pass

    def _save_token(self):
        with open(TOKEN_CACHE, 'w') as f:
            json.dump({'idToken': self.id_token,
                       'refreshToken': self.refresh_token}, f)
        os.chmod(TOKEN_CACHE, 0o600)

    # -- auth ----------------------------------------------------------
    def login(self):
        email, pw = credentials()
        st, d = _post(f'https://identitytoolkit.googleapis.com/v1/accounts:'
                      f'signInWithPassword?key={FIREBASE_KEY}',
                      {'email': email, 'password': pw, 'returnSecureToken': True})
        if st != 200:
            msg = d.get('error', {}).get('message', d)
            raise SystemExit(f'login falhou ({st}): {msg}')
        self.id_token = d['idToken']
        self.refresh_token = d.get('refreshToken')
        self._save_token()
        return d

    def refresh(self):
        if not self.refresh_token:
            self.login()
            return
        st, d = _post(f'https://securetoken.googleapis.com/v1/token?key={FIREBASE_KEY}',
                      {'grant_type': 'refresh_token', 'refresh_token': self.refresh_token})
        if st != 200 or 'id_token' not in d:
            self.login()
            return
        self.id_token = d['id_token']
        self.refresh_token = d.get('refresh_token', self.refresh_token)
        self._save_token()

    # -- graphql -------------------------------------------------------
    def _headers(self):
        return {
            'Authorization': 'Bearer ' + self.id_token,
            'User-Agent': f'{PKG}/{VERSION}',
            'Accept': '*/*',
            'x-package-name': PKG,
            'x-package-version': VERSION,
            'x-device-id': self.device_id,
            'x-user-premium': 'false',
            'apollographql-client-name': PKG,
            'apollographql-client-version': VERSION,
        }

    def gql(self, query, variables=None):
        if not self.id_token:
            self.login()
        body = {'query': query}
        if variables:
            body['variables'] = variables
        headers = self._headers()
        st, d = _post_com_retry_gateway(GRAPHQL_URL, body, headers)
        if st == 401:
            self.refresh()
            headers = self._headers()
            st, d = _post_com_retry_gateway(GRAPHQL_URL, body, headers)
        return st, d


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 1
    c = Swish()
    cmd = argv[1]

    if cmd == 'login':
        d = c.login()
        print(json.dumps({k: d.get(k) for k in
                          ('localId', 'email', 'displayName', 'registered')},
                         ensure_ascii=False, indent=2))
        print('token guardado em', TOKEN_CACHE)
        return 0

    if cmd == 'q':
        st, d = c.gql(argv[2])
    elif cmd == 'q-file':
        st, d = c.gql(open(argv[2], encoding='utf-8').read())
    else:
        print(__doc__)
        return 1

    print('HTTP', st)
    print(json.dumps(d, ensure_ascii=False, indent=2)[:4000])
    return 0 if st == 200 else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv))
