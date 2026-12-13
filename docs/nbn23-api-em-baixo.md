# Quando a API da NBN23 responde 502

Runbook para distinguir uma falha da NBN23 de um problema nosso, e para manter o
site a funcionar enquanto durar. Escrito depois da indisponibilidade de
12–13/12/2026.

## Em 30 segundos

```bash
curl -sS -o /dev/null -w "%{http_code}\n" https://internal.nbn23.app/graphql
```

(No PowerShell, trocar `/dev/null` por `NUL`.)

- **401** → o serviço está de pé. O 401 sem token é a resposta normal.
- **502** → indisponibilidade da NBN23. Não mexer em headers, versão nem token.

Também serve com os headers da app (útil para confirmar que não é o gateway a
recusar):

```bash
curl -sS -o /dev/null -w "%{http_code}\n" \
  -A "com.nbn23.fansapp/2.17.0" https://internal.nbn23.app/graphql
```

Confirmar sempre em **duas redes** (aqui e nos logs do GitHub Actions, passo
"Gerar dados (NBN23)"). O 502 da NBN23 aparece igual nas duas.

## O que já foi testado e não é a causa

Na indisponibilidade de 12–13/12/2026 ficou provado que o 502 não era dos
headers:

- UA da app e todos os headers (`x-package-name`, `x-package-version`,
  `x-device-id`, `x-user-premium`, `apollographql-client-*`) → 502.
- GET e POST → 502. O GET sem token chega a responder 401, o que mostra que o
  gateway aceita o pedido; é o backend que não responde.
- TLS 1.2 e 1.3, HTTP/1.1, curl (Schannel) e Python (OpenSSL) → 502.
- 1500 ligações TLS novas, uma a uma → 502 em todas.
- `/` e `/healthz` **sem token e sem query** → 502. Um bloqueio de headers
  devolveria 4xx, não a página 502 do balanceador.

O 502 é gerado pelo balanceador da Google: corpo de 136 bytes,
`<title>502</title>`, cabeçalho `via: 1.1 google`, sem `server`. Significa
"sem backend saudável", não "pedido recusado".

Único sinal de vida observado: três respostas isoladas (401, 411 e um 500 com
`Invalid version. Must be a string`, que mostra o servidor a executar a query)
em cerca de 600 pedidos, em minutos diferentes. Não é recuperação; é uma
instância viva por instantes. No dia 13, por volta das 00:52, o `GET` sem token
respondeu 401 durante alguns segundos — e voltou a 502 logo depois.

## A armadilha da app oficial

**A app Swish não serve de prova de que a API está de pé.** Guarda calendário,
fichas e estatísticas em cache e continua a mostrá-los sem rede. Em 12/12
mostrava os jogos das 17:00 com parciais e detalhes por jogador com a API em
baixo.

Teste rápido para distinguir:

1. Abrir `https://internal.nbn23.app/graphql` **no browser do telemóvel**. 502 =
   mesma falha. (Foi o que aconteceu.)
2. Ou pôr o telemóvel em modo de avião e reabrir a app: se os dados continuam
   todos iguais, é cache.

A versão mais recente no APKPure (2.17.0) usa exactamente o mesmo host
(`internal.nbn23.app/graphql`, visível em `classes6.dex` e `resources.arsc`).
Não há host alternativo a descobrir nos APK 2.16.0 nem 2.17.0.

## Enquanto durar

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

O aviso de recuperação é a automação `swish-api-voltou` (pede
`https://basket-farense.netlify.app/api/live` de 10 em 10 minutos e só avisa
após duas verificações seguidas saudáveis). Expira a 19/12/2026; se já não
existir, recriar com `automation.create`.

## Quando voltar

```bash
python build_data.py                 # refaz data/farense.json a partir da API
node scripts/check-views.mjs          # 7521/7521 esperado
```

Se houver jogos que ficaram fechados pela FPB e a API os trouxer abertos ou
desactualizados, forçar `--sem-cache`. Confirmar que os jogos de 12/12 voltaram
a `fonte` da API (com estatísticas por jogador) e que os `man` de
`data/manual.json` continuam a aplicar-se.

Depois: commit `chore(dados): ...` e deploy.

## Falsos positivos conhecidos

- **`agenda vazia` no `/api/live`**: é o erro engolido em `live.py` /
  `live.mjs`, não significa que não há jogos.
- **401/411 isolados**: não anunciar recuperação. Só depois de `build_data.py`
  completo ou de duas verificações seguidas do monitor.
- **App com dados "ao vivo"**: ver a secção da cache acima.
- **APK desactualizado**: confirmar a versão antes de mexer na `VERSION`. Em
  12/2026 a mais recente era 2.17.0 e o host não mudou.

## Registo (12–13/12/2026)

- ~18:30–19:00: `build_data.py` começa a falhar com 502 em `seasons`.
- 19:10: `fpb_fallback.py` publica os jogos das 17:00 a partir de
  `/resultados/<compFid>` (Sub 18 M 106–47; Sub 16 F B 89–2).
- 22:19–00:08: todas as execuções do GitHub falham com 502; o site fica com os
  dados da FPB.
- 00:00–00:52: 502 contínuo daqui; 2 respostas 401/411 isoladas; app oficial
  mostrava cache.
- 00:24: as fichas da FPB completam-se e os parciais dos dois jogos entram pela
  segunda passagem do fallback.
