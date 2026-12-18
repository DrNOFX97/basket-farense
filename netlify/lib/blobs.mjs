// Netlify Blobs: o store `ao-vivo` e escrito pelo relay dos GitHub Actions
// (scripts/relay.mjs). O Netlify nao consegue chegar a API da NBN23 (ver
// docs/nbn23-api-em-baixo.md), por isso as funcoes limitam-se a ler o que o
// relay publica.
import { getStore } from '@netlify/blobs';

export const STORE_AO_VIVO = 'ao-vivo';

let avisouFraco = false;

export function lojaAoVivo() {
  try {
    return getStore(STORE_AO_VIVO);
  } catch (e) {
    if (e && e.name !== 'MissingBlobsEnvironmentError') {
      console.log(`blobs: ${e.message || e}`);
    }
    return null;
  }
}

// Nos Functions v2 o contexto traz `uncachedEdgeURL`, que permite leitura
// forte (sem a cache de edge, que pode atrasar ate 60 s). Sem isso (funcoes
// v1/Lambda-compat ou ambiente local), cai para leitura normal.
export async function lerBlob(chave, opcoes = {}) {
  const s = opcoes.loja || lojaAoVivo();
  if (!s) return null;
  if (opcoes.consistencia === 'eventual') {
    return s.get(chave, { type: 'json' });
  }
  try {
    return await s.get(chave, { type: 'json', consistency: 'strong' });
  } catch (e) {
    if (e && e.name === 'BlobsConsistencyError') {
      if (!avisouFraco) {
        avisouFraco = true;
        console.log('blobs: leitura forte indisponivel, a usar leitura eventual');
      }
      return s.get(chave, { type: 'json' });
    }
    throw e;
  }
}
