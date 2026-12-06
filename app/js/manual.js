// Colunas das estatísticas registadas à mão (JT Ball Stats) partilhadas pelas
// tabelas de equipa e de jogador. Sem registo: "–", nunca 0.
import * as F from './format.js';

export const NADA = '–';
export const COLUNAS = ['RT', 'AST', 'RB', 'BLQ', 'TO', '2P', '3P', 'Campo%'];
export const pctTxt = (v) => (v === null || v === undefined ? NADA : `${F.num(v * 100, 0)}%`);
const cx = (c, t) => (t ? `${c}/${t}` : NADA);

// <td> das 8 colunas. m = totais (de um jogo ou acumulado) ou null.
export function celulas(m) {
  if (!m) return COLUNAS.map(() => `<td>${NADA}</td>`).join('');
  const t2 = m.c2 + m.f2; const t3 = m.c3 + m.f3;
  const campo = t2 + t3 ? (m.c2 + m.c3) / (t2 + t3) : null;
  return [m.res, m.ast, m.rb, m.blq, m.to, cx(m.c2, t2), cx(m.c3, t3), pctTxt(campo)]
    .map((v) => `<td>${v}</td>`).join('');
}

export const cabecalho = () => COLUNAS.map((c) => `<th scope="col">${c}</th>`).join('');

export const LEGENDA = 'RT = ressaltos totais, AST = assistências, RB = roubos de bola, BLQ = bloqueios, TO = perdas. 2P, 3P e Campo% usam os convertidos da Swish e os falhados do registo manual. Registo transcrito à mão do JT Ball Stats, não são dados oficiais; "–" = sem registo.';
