# Quando a API da NBN23 responde 502

Runbook para distinguir uma falha da NBN23 de um problema nosso, e para manter o
site a funcionar enquanto durar. Escrito depois da indisponibilidade de
12–13/12/2026, quando o 502 afinal era nosso, e actualizado em 18/12/2026 com o
bloqueio da saída do Netlify.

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

**Isto não chega a partir do Netlify (18/12/2026).** O gateway aceita estes
pedidos do PC e dos runners do GitHub Actions, mas recusa todos os pedidos
feitos a partir das funções e Edge Functions do Netlify (502 mesmo com TLS 1.2
e UA curto). Ver a secção [18/12/2026: saída do Netlify bloqueada](#18122026-saída-do-netlify-bloqueada-relay).

## Teste rápido (o que decide)

O teste definitivo é o próprio cliente:

```bash
python -c "import sys; sys.path.insert(0, '.'); import swish_client as sc; s=sc.Swish(); s.refresh(); print(s.gql('query { seasons { id name } }')[0])"
```

- **200** → a API está acessível. Se o site não tem dados, o problema é outro
  (cache, workflow, deploy).
- **502** → continuar para a secção seguinte.

Para separar TLS/User-Agent/token de uma vez (matriz intercalada, não imprime o
token):

```bash
python scripts/diagnostico_swish.py
```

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

## 18/12/2026: saída do Netlify bloqueada (relay)

Na tarde de 18/12 o site voltou a mostrar 502 no `/api/live`, mas a API estava
de pé: o workflow `Atualizar dados` corria com sucesso nos runners do GitHub
Actions (dados frescos `fonte: API NBN23 (Swish)`) e o PC chegava-lhe com TLS
1.2 + UA curto. Os logs da função `live` mostravam
`agenda: <equipa> falhou: GraphQL 502: <!doctype html>…<title>502</title>`.

O que se provou com funções temporárias (já apagadas):

- Funções do Netlify (`us-east-2`) saem pelos IPs `3.145.72.137` e
  `18.188.119.118`; **todos** os pedidos a `internal.nbn23.app` davam 502, em
  TLS 1.2 e 1.3, com UA curto ou completo, mesmo `GET /` e `GET /graphql` sem
  token (no PC, no mesmo instante, os mesmos pedidos davam 401/200).
- Edge Functions do Netlify também davam 502 (pedido intercalado a partir de
  Lisboa, com e sem token).
- Não há host alternativo da API no APK; a região do site está fixa em
  `us-east-2`.

Conclusão: **a NBN23 bloqueia a saída do Netlify**, não é o pedido nem a API em
baixo. Não se resolve do lado do cliente (mudar headers, versão do APK, `fetch`,
TLS ou região). Por isso o polling ao vivo saiu do Netlify:

1. **`scripts/relay.mjs`** (workflow `.github/workflows/ao-vivo.yml`, runner do
   GitHub Actions) usa a lógica directa do `netlify/functions/live.mjs`
   (`handlerDireto`, `estadoAgenda`, `haJogoParaAcompanhar`) e faz polling à
   API a cada 4 s com jogo ao vivo / 25 s em espera. Publica em **Netlify
   Blobs** (store `ao-vivo`, chave `snapshot`) o mesmo retrato que o
   `/api/live` devolve (`atualizado`, `jogos`, `terminados`, `erro`), mais a
   `agenda` para o vigia e `em` (ms do relay) como batimento. O job fica vivo
   enquanto houver jogo na janela (30 min antes até 4 h depois; LIVE sempre) e
   mais 15 min após o último fechado, para `terminados` chegar ao site; pára
   antes das 6 h do GitHub. Se a API falhar a meio, continua a tentar enquanto
   a agenda estática de `data/farense.json` disser que há jogo na janela.
2. **`netlify/functions/live.mjs`** já não chama a NBN23 em produção: é
   `export default` (**Functions v2**). As funções v1/Lambda-compat (export
   `handler`, como a `api.mjs`) não recebem `NETLIFY_BLOBS_CONTEXT`, por isso o
   `getStore` falhava e a função caía para `handlerDireto` (outra vez
   `agenda vazia`). Lê o `snapshot` do Blobs com consistência forte (o contexto
   v2 traz `uncachedEdgeURL`; sem isso cai para leitura eventual, e sem Blobs,
   como no `serve.py`/teste local, cai para `handlerDireto`). Se o relay parar a
   meio de um jogo, mostra o último retrato com aviso até 15 min; fora disso
   devolve vazio sem erro.
3. **`netlify/functions/vigia.mjs`** deixou de consultar a API: lê o mesmo
   `snapshot`/agenda (ou a agenda estática de `data/farense.json` se ainda não
   houver retrato). Dispara `ao-vivo.yml` (via `workflow_dispatch`) quando há
   jogo a 25 min ou a decorrer e o batimento `em` está velho (> 90 s), com
   debounce; e `atualizar-dados.yml` como antes quando um jogo passa a
   `CLOSED`, 45 min depois, ou de 15 em 15 min quando não há agenda fresca
   (reserva FPB).
4. **Deploy:** usar sempre `--skip-functions-cache`; o workflow
   `atualizar-dados.yml` passou a incluí-lo. Sem isso o deploy pode reutilizar
   um bundle antigo das funções (o que já tinha acontecido em 13/12).

Segredos/ambiente: o workflow `ao-vivo.yml` usa os segredos do repositório
`SWISH_EMAIL`, `SWISH_PASSWORD`, `NETLIFY_AUTH_TOKEN` e `NETLIFY_SITE_ID`; o
Netlify continua a precisar de `GITHUB_DISPATCH_TOKEN` (fine-grained, este
repositório, Actions: write) para o vigia. O relay escreve/lê Blobs pela API do
Netlify, que funciona a partir dos runners.

Para testar sem esperar por um jogo:

```bash
node scripts/relay.mjs --uma-vez     # publica um retrato e sai (precisa das 4 variáveis)
gh workflow run ao-vivo.yml          # exercita o workflow; sai logo se não houver jogo na janela
curl -s https://basket-farense.netlify.app/api/live   # deve ter erro: null
```

Se `/api/live` voltar a dizer `agenda vazia` em produção, confirmar primeiro o
último run de `Ao vivo (relay)` e se o Blob `ao-vivo/snapshot` tem `em`
recente — o 502 já não vem da função do Netlify.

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

Publicar depois de mudar dados (o `--skip-functions-cache` é obrigatório para
não reutilizar bundles antigos das funções; o workflow já o usa):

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

## Registo (18/12/2026)

- ~17:05: workflow `Atualizar dados` publica dados frescos da API NBN23
  (runners chegam à API); o `/api/live` em produção continua com
  `erro: "agenda vazia"` e logs `GraphQL 502` em todas as equipas.
- Diagnóstico local: TLS 1.2 + UA curto continua a dar 200; combinações com TLS
  1.3 ou `(uid=…)` dão 502. Funções/Edge temporárias no Netlify dão 502 mesmo
  sem token; o mesmo pedido no PC dá 401/200. Isolado o bloqueio da saída do
  Netlify.
- Implementado o relay em GitHub Actions + Netlify Blobs (`ao-vivo/snapshot`),
  o `live.mjs` a ler o retrato e o `vigia.mjs` a acordar o relay; deploy com
  `--skip-functions-cache`.
- O primeiro deploy ainda deu `agenda vazia`: a `live.mjs` era v1 (export
  `handler`) e não recebia o contexto de Blobs, logo caía no pedido directo à
  API (502). Passou a export default (Functions v2, com `uncachedEdgeURL` para
  leitura forte) e o `/api/live` em produção passou a devolver `erro: null` com
  o retrato do relay.
