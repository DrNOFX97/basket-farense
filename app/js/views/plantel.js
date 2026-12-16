import * as F from '../format.js';
import * as D from '../data.js';
import { esc, card, vazio, jogadorBtn } from '../ui.js';
import * as M from '../manual.js';

let ordem = { k: 'pts', dir: -1 };
let equipaAtual = null;

const pctTxt = (v) => (v === null || v === undefined ? '—' : `${F.num(v * 100, 0)}%`);

const COLS = [
  { k: 'num', t: '#', cls: 'pos' },
  { k: 'nome', t: 'Jogador', cls: 'name' },
  { k: 'j', t: 'J' },
  { k: 'mpg', t: 'MIN', f: (v) => F.mmss(v) },
  { k: 'pts', t: 'PTS', b: true },
  { k: 'ppg', t: 'PPJ', f: (v) => F.num(v, 1) },
  { k: 'c2', t: '2P' },
  { k: 'c3', t: '3P' },
  { k: 'cll', t: 'LL', f: (v, a) => `${a.cll}/${a.tll}` },
  { k: 'pll', t: 'LL%', f: pctTxt },
  { k: 'ft', t: 'FT' },
  { k: 'fr', t: 'FR' },
  { k: 'val', t: 'VAL' },
  { k: 'pm', t: '+/−' },
];

// Colunas do registo manual, à direita das oficiais; as células depois de JM e
// RPJ vêm de M.celulas, pela mesma ordem. Só nas equipas que o têm.
const COLS_MAN = [
  { k: 'm_jm', t: 'JM' }, { k: 'm_rpj', t: 'RPJ' }, { k: 'm_res', t: 'RT' },
  { k: 'm_ast', t: 'AST' }, { k: 'm_rb', t: 'RB' }, { k: 'm_blq', t: 'BLQ' },
  { k: 'm_to', t: 'TO' }, { k: 'm_c2', t: '2P c/t' }, { k: 'm_c3', t: '3P c/t' },
  { k: 'm_pc', t: 'Campo%' },
];

function valor(a, k) {
  if (k === 'nome') return (a.nome || '').toLowerCase();
  if (k === 'num') return parseInt(a.num, 10) || 999;
  const v = a[k];
  return v === null || v === undefined ? -Infinity : v;
}

function tabela(t) {
  const todos = D.statsPlantel(t);
  const lista = todos.filter((a) => a.j > 0);

  if (!lista.length) {
    return vazio('Sem estatísticas individuais',
      'Ainda não há boxscores desta equipa nesta época.');
  }

  // Junta o registo manual (JT Ball Stats) ao quadro principal: serve os
  // cartões de telemóvel e o "Ordenar por". Sem registo fica null ("–").
  const man = D.statsManual(t);
  for (const a of lista) {
    const d = man ? man.jogador(a.fid) : null;
    Object.assign(a, {
      m: d,
      m_jm: d ? d.jm : null, m_c2: d ? d.c2 : null, m_c3: d ? d.c3 : null,
      m_res: d ? d.res : null, m_rpj: d ? d.rpj : null, m_ast: d ? d.ast : null,
      m_rb: d ? d.rb : null, m_blq: d ? d.blq : null, m_to: d ? d.to : null, m_pc: d ? d.pc : null,
    });
  }

  // Quem não tem valor fica sempre no fim, qualquer que seja a direção.
  const arr = [...lista].sort((x, y) => {
    const a = valor(x, ordem.k);
    const b = valor(y, ordem.k);
    if (a === -Infinity && b !== -Infinity) return 1;
    if (b === -Infinity && a !== -Infinity) return -1;
    if (typeof a === 'string' || typeof b === 'string') return ordem.dir * String(a).localeCompare(String(b));
    if (a === b) return y.pts - x.pts;
    return ordem.dir * (a - b);
  });

  const cols = man ? [...COLS, ...COLS_MAN] : COLS;
  const cab = cols.map((c) => {
    const act = ordem.k === c.k;
    return `<th scope="col" class="sortable ${act ? 'act' : ''} ${c.cls || ''}"
      data-sort="${c.k}" aria-sort="${act ? (ordem.dir === 1 ? 'ascending' : 'descending') : 'none'}">
      ${c.t}${act ? `<span class="arrow">${ordem.dir === 1 ? '↑' : '↓'}</span>` : ''}
    </th>`;
  }).join('');

  const linhas = arr.map((a) => `<tr>
    ${COLS.map((c) => {
      if (c.k === 'nome') {
        return `<td class="name">${jogadorBtn(a.fid, a.nome, a.foto)}</td>`;
      }
      const v = c.f ? c.f(a[c.k], a) : (a[c.k] ?? '—');
      return `<td class="${c.cls || ''}">${c.b ? `<b>${v}</b>` : v}</td>`;
    }).join('')}
    ${man ? `<td>${a.m ? a.m.jm : M.NADA}</td><td>${a.m ? F.num(a.m.rpj, 1) : M.NADA}</td>${M.celulas(a.m)}` : ''}
  </tr>`).join('');

  const soma = (k) => arr.reduce((s, a) => s + (a[k] || 0), 0);
  const tt = (feitos, tentados) => (tentados ? pctTxt(feitos / tentados) : '—');
  const total = `<tr class="total">
    <td class="pos"></td><td class="name">Total</td>
    <td>${arr.length}</td><td>${F.mmss(soma('min'))}</td>
    <td><b>${soma('pts')}</b></td><td>${F.num(soma('pts') / arr.length, 1)}</td>
    <td>${soma('c2')}</td>
    <td>${soma('c3')}</td>
    <td>${soma('cll')}/${soma('cll') + soma('fll')}</td>
    <td>${tt(soma('cll'), soma('cll') + soma('fll'))}</td>
    <td>${soma('ft')}</td><td>${soma('fr')}</td>
    <td>${soma('val')}</td><td>${soma('pm') > 0 ? '+' : ''}${soma('pm')}</td>
    ${man ? `<td>${man.jogos}</td><td>${F.num(man.equipa.rpj, 1)}</td>${M.celulas(man.equipa)}` : ''}
  </tr>`;
  const grupos = man ? `<tr><th colspan="${COLS.length}"></th>
    <th colspan="${COLS_MAN.length}" scope="colgroup" style="text-align:left">Registo manual · JT Ball Stats · ${man.jogos} de ${man.jogados} jogos</th></tr>` : '';

  return `${seletorOrdem(!!man)}${cartoes(arr, !!man)}<div class="tw tw-alt"><table class="box">
    <thead>${grupos}<tr>${cab}</tr></thead>
    <tbody>${linhas}${total}</tbody>
  </table></div>`;
}

// Em telemóvel os cabeçalhos da tabela desaparecem; este seletor faz o mesmo
// papel que clicar numa coluna.
const ORDENAVEIS = ['pts', 'ppg', 'mpg', 'val', 'c3', 'ft', 'nome', 'num'];

// Opções extra do registo manual, só nas equipas que o têm.
const ORDENAVEIS_MAN = [
  ['m_res', 'RT (ressaltos totais)'], ['m_rpj', 'RT por jogo'], ['m_ast', 'AST (assistências)'],
  ['m_rb', 'RB (roubos de bola)'], ['m_blq', 'BLQ (bloqueios)'], ['m_to', 'TO (perdas de bola)'],
  ['m_pc', 'Campo %'],
];

function seletorOrdem(comManual = false) {
  const base = COLS.filter((c) => ORDENAVEIS.includes(c.k)).map((c) => [c.k, { nome: 'Nome', num: 'Número' }[c.k] || c.t]);
  const opts = [...base, ...(comManual ? ORDENAVEIS_MAN : [])].map(([k, nome]) => {
    return `<option value="${k}" ${ordem.k === k ? 'selected' : ''}>${nome}</option>`;
  }).join('');
  return `<label class="ord-m"><span>Ordenar por</span>
    <select class="select" data-ordenar>${opts}</select></label>`;
}

// Linhas do registo manual no cartão: "–" quando o jogador não tem registo.
function linhasManual(a) {
  const d = a.m;
  const n = (v) => (d ? v : M.NADA);
  const cx = (c, tt) => (d && tt ? `${c}/${tt}` : M.NADA);
  return `<span class="pdet">RT ${n(d && d.res)} · AST ${n(d && d.ast)} · RB ${n(d && d.rb)} · BLQ ${n(d && d.blq)} · TO ${n(d && d.to)}</span>
      <span class="pdet">2P ${cx(d && d.c2, d && d.t2)} · 3P ${cx(d && d.c3, d && d.t3)} · Campo ${d ? M.pctTxt(d.pc) : M.NADA}</span>`;
}

function cartoes(arr, comManual = false) {
  return `<ul class="cards-m">${arr.map((a) => `<li class="pcard">
    <span class="pnum">${esc(a.num ?? '—')}</span>
    <div class="pmain">
      <strong>${jogadorBtn(a.fid, a.nome, a.foto, '')}</strong>
      <span>${a.j} J · ${F.mmss(a.mpg)} min · ${F.num(a.ppg, 1)} ppj</span>
      <span class="pdet">2P ${a.c2} · 3P ${a.c3} · LL ${a.cll}/${a.tll}</span>
      ${comManual ? linhasManual(a) : ''}
    </div>
    <div class="ppts"><b>${a.pts}</b><span>PTS</span></div>
  </li>`).join('')}</ul>`;
}

function notaManual(t) {
  const m = D.statsManual(t);
  if (!m) return '';
  return `<p class="nota">Registo manual (JT Ball Stats) só de ${m.jogos} dos ${m.jogados} jogos: JM = jogos com registo,
    RPJ = ressaltos totais por jogo, c/t = convertidos/tentados nesses jogos. ${M.LEGENDA}
    Em telemóvel há estas colunas em "Ordenar por".</p>`;
}

export default {
  render(t) {
    if (equipaAtual !== t.id) {
      equipaAtual = t.id;
      ordem = { k: 'pts', dir: -1 };
    }
    const n = D.statsPlantel(t).filter((a) => a.j > 0).length;

    return `
      <div class="head-mini">
        <h2>Plantel</h2>
        <span>${n} jogadores utilizados · ${t.plantel.length} inscritos</span>
      </div>
      <section class="card" id="tabela-plantel">${tabela(t)}</section>
      ${notaManual(t)}
      <p class="nota">MIN em minutos:segundos por jogo. PPJ = pontos por jogo.
      2P e 3P são apenas convertidos — a fonte não regista falhados de campo.
      LL mostra convertidos/tentados. VAL = valorização FIBA.
      +/− = diferença de pontos com o jogador em campo.</p>`;
  },

  mount(root, t) {
    const alvo = root.querySelector('#tabela-plantel');
    if (!alvo) return;

    // Delegacao: o cabecalho e substituido a cada ordenacao, por isso o
    // listener tem de viver no contentor, que persiste.
    alvo.addEventListener('click', (e) => {
      const th = e.target.closest('[data-sort]');
      if (!th || !alvo.contains(th)) return;
      const k = th.dataset.sort;
      if (ordem.k === k) ordem.dir *= -1;
      else ordem = { k, dir: k === 'nome' || k === 'num' ? 1 : -1 };
      alvo.innerHTML = tabela(t);
    });

    alvo.addEventListener('change', (e) => {
      const sel = e.target.closest('[data-ordenar]');
      if (!sel) return;
      const k = sel.value;
      ordem = { k, dir: k === 'nome' || k === 'num' ? 1 : -1 };
      alvo.innerHTML = tabela(t);
    });
  },
};
