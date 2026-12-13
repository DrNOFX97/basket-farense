# Quando a API da NBN23 responde 502

Runbook para distinguir uma falha da NBN23 de um problema nosso, e para manter o
site a funcionar enquanto durar. Escrito depois da indisponibilidade de
12–13/12/2026, quando o 502 afinal era nosso.

## O essencial

O 502 do gateway da NBN23 **não prova que o serviço está em baixo**. Em
13/12/2026 o serviço estava de pé e recusava-nos por duas regras no pedido:

1. **User-Agent exacto.** Tem de ser `com.nbn23.fansapp/2.17.0`, sem sufixo.
   A variante `com.nbn23.fansapp/2.17.0 (uid=…)` devolve 502, mesmo com token
   válido.
2. **TLS 1.2.** Handshakes TLS 1.3 feitos com OpenSSL (Python e Node) devolvem
   502; o mesmo pedido com `maximum_version = TLSv1_2` devolve 200. O `curl` do
   Windows (Schannel) passa com TLS 1.3, por isso o que o gateway olha é o
   fingerprint do handshake, não o número da versão. A app usa BoringSSL e passa.

As duas coisas estão corrigidas em `swish_client.py` (`TLS_CTX`, `_headers`) e
em `netlify/functions/live.mjs` (`AGENTE`, `pedirGraphql`). **Não voltar a pôr o
`(uid=…)` no User-Agent nem a usar `fetch` para o GraphQL** — o `fetch` do Node
não deixa fixar a versão máxima de TLS e volta a dar 502.

## Teste rápido (o que decide)

O teste definitivo é o próprio cliente:

```bash
python -c "import sys; sys.path.insert(0, '.'); import swish_client as sc; s=sc.Swish(); s.refresh(); print(s.gql('query { seasons { id name } }')[0])"
```

- **200** → a API está acessível. Se o site não tem dados, o problema é outro
  (cache, workflow, deploy).
- **502** → continuar para a secção seguinte.

Um `curl` sem token **não serve**: devolve 401 mesmo quando os nossos pedidos
autenticados estão a ser recusados. O 401 só diz que o gateway aceitou a
ligação; não diz que o backend aceita o pedido.

## Quando dá 502: isolar a causa

Testar as duas variáveis em separado, com o token real. O script usado em
13/12 está em `%TEMP%\opencode\tls_intercalado.py`; o essencial é repetir
pedidos intercalados, porque uma única resposta não distingue bloqueio de
instabilidade. Resultado dessa noite:

| Pedido | Resultado |
| --- | --- |
| TLS 1.2, UA curto | 200 em 12/12 |
| TLS 1.3, UA curto | 502 em 12/12 |
| TLS 1.2, UA com `(uid=…)` | 502 |

Se TLS 1.2 e UA curto derem 200, é o nosso cliente. Se nem assim passar:

```bash
curl.exe -sS -o NUL -w "%{http_code}\n" https://internal.nbn23.app/graphql
```

(No PowerShell, `NUL` em vez de `/dev/null`.)

- **401** → o gateway está de pé; o 502 vem do pedido, não do serviço.
- **502** também aqui, sem token e sem query → aí sim, suspeitar da NBN23.
  Confirmar em duas redes (aqui e nos logs do GitHub Actions).

## O que já se testou e não era a causa

Na noite de 12–13/12 ficou provado que **não** era:

- Headers da app em falta (`x-package-name`, `x-package-version`,
  `x-device-id`, `x-user-premium`, `apollographql-client-*`): com eles e sem
  eles o resultado era o mesmo.
- GET vs POST: ambos davam 502 com o fingerprint errado.
- 1500 ligações TLS novas, uma a uma: 502 em todas.
- DNS: `internal.nbn23.app` resolve sempre para `8.232.131.125`, igual em PT,
  ES, US, DE e FR. Não há IPv6 nem frontend alternativo.
- APK desactualizado: o 2.16.0 e o 2.17.0 apontam para o mesmo host
  (`internal.nbn23.app/graphql`, em `classes6.dex` e `resources.arsc`).

Também não era instabilidade: 12 pedidos TLS 1.3 seguidos deram 502 e 12
pedidos TLS 1.2 intercalados com esses deram 200. Um balanceador com instâncias
doentes não se comporta assim.

## Pistas falsas que custaram tempo

- **O corpo do 502.** É a página do balanceador da Google (`via: 1.1 google`,
  136 bytes, `<title>502</title>`), o que parece sempre "sem backend". É
  gerado também quando o gateway rejeita o fingerprint.
- **401 e 411 isolados.** Apareceram duas respostas em ~600 pedidos e foram
  lidas como "instância viva". Eram só pedidos que passaram a regra.
- **O `500 Invalid version. Must be a string`.** Vinha da aplicação, a validar
  `x-package-version`; provava que o pedido chegava lá dentro, mas não que
  estava correcto.
- **O erro de CSRF do Apollo.** Com POST e `Content-Type: application/json`
  desaparece. É ruído, não a causa.
- **A app oficial.** Guarda calendário, fichas e estatísticas em cache e
  mostra-os sem rede. Em 12/12 mostrava jogos com parciais e detalhes por
  jogador com a API a devolver 502. Não serve de prova. Teste: abrir
  `https://internal.nbn23.app/graphql` no browser do telemóvel, ou pôr o
  telemóvel em modo de avião e reabrir a app.

## Enquanto durar (falha real da NBN23)

O workflow (`atualizar-dados.yml`, de 10 em 10 minutos) já trata disto:

1. `build_data.py` falha em `seasons` com 502 e não aborta o job.
2. `fpb_fallback.py` fecha os jogos a partir da FPB (ficha de jogo; se a ficha
   ainda não tiver resultado, a página `/resultados/<compFid>`).
3. Os jogos fechados pela página da competição voltam à ficha nos 30 dias
   seguintes só para preencher os parciais, sem mexer no placar.
4. O job só faz commit/deploy quando os dados mudam.

Manual, se for preciso:

```bash
python fpb_fallback.py            # jogos passados ainda não fechados
python fpb_fallback.py --todos    # tenta todos os não fechados
```

Publicar depois de mudar dados:

```bash
netlify deploy --prod --build --skip-functions-cache
```

Enquanto a API estiver em baixo, o site fica com os resultados da FPB (sem
estatísticas por jogador nem play-by-play). As marcas `fonteResultado=fpb` no
JSON desaparecem sozinhas no primeiro `build_data.py` que corra bem.

## Quando voltar

```bash
python build_data.py --sem-cache      # a cache de jogos CLOSED é permanente
node scripts/check-views.mjs           # 7963/7963 esperado em 12/2026
node scripts/check-api.mjs
node scripts/check-live.mjs            # credenciais por argumento ou no .env
```

Confirmar que os jogos fechados pela FPB voltaram a `fonte: API NBN23 (Swish)`,
com jogadores e acções, e que os `man` de `data/manual.json` continuam a
aplicar-se. Depois: commit `chore(dados): …` e deploy.

`--sem-cache` é obrigatório nesta situação: a cache de `match_v2_*` de um jogo
`CLOSED` nunca expira, e um jogo fechado pela FPB pode ter ficado em cache com
o estado antigo.

## Registo (12–13/12/2026)

- ~18:30: `build_data.py` começa a falhar com 502 em `seasons`.
- 19:10: `fpb_fallback.py` publica os jogos das 17:00 a partir de
  `/resultados/<compFid>` (Sub 18 M 106–47; Sub 16 F B 89–2).
- 22:19–00:52: 502 contínuo, aqui e nos runners do GitHub. Duas respostas
  401/411 isoladas lidas como recuperação.
- 00:52: `GET` autenticado devolve `500 Invalid version`, a primeira prova de
  que o pedido chegava à aplicação.
- 01:00: testes intercalados isolam TLS 1.3 e o sufixo `(uid=…)` como causas.
- 01:05: `build_data.py --sem-cache` reconstrói tudo; os seis jogos de 12/12
  voltam da API com parciais, jogadores e acções.
- 01:08: deploy em produção; `/api/live` responde 200 sem erro.
