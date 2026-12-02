// Página inicial do clube: todos os escalões da época, sem escolher um antes.
// Ao vivo agora, próximos jogos e últimos resultados, cada um com ligação ao
// jogo ou ao escalão. Datas comparadas como texto (hora local, sem fusos).
import * as F from '../format.js';
import * as D from '../data.js';
import { esc, pill, card, vazio, logo } from '../ui.js';

const MAX = 6;

const hrefJogo = (ep, t, j) => `#/${ep.id}/${t.id}/jogo/${j.fid}`;
const hrefEquipa = (ep, t, vista = 'resumo') => `#/${ep.id}/${t.id}/${vista}`;

function nomeEquipa(ep, t) {
  const igual = ep.equipas.filter((x) => x.nomeCurto === t.nomeCurto).length > 1;
  return t.nomeCurto + (igual && t.variante ? ` ${t.variante}` : '');
}

function linha(ep, t, j, realizado) {
  const adv = j.emCasa ? j.fora : j.casa;
  const advFid = j.emCasa ? j.foraFid : j.casaFid;
  const marcador = realizado
    ? `${j.meus}<span class="dash">–</span>${j.adv}`
    : `<span class="mut">${F.hora(j.data) || '—'}</span>`;
  return `<a class="mrow" href="${esc(hrefJogo(ep, t, j))}">
    <div class="mdate"><b>${F.dia(j.data)}</b>${F.mes(j.data)}</div>
    <div class="mopp">
      <b class="mteam">${logo(D.logosEquipa(t).get(String(advFid)), 'tlogo-sm')}<span>${esc(adv)}</span></b>
      <span>${esc(nomeEquipa(ep, t))} · ${j.emCasa ? 'Casa' : 'Fora'}</span>
    </div>
    <div class="mscore ${realizado ? '' : 'dim'}">${marcador}</div>
    ${realizado ? pill(j.resultado) : '<span class="pill pill-n">·</span>'}
  </a>`;
}

function proximos(ep, vivos) {
  const lista = ep.equipas
    .map((t) => ({ t, j: D.proximoJogo(t, vivos) }))
    .filter((x) => x.j)
    .sort((a, b) => String(a.j.data).localeCompare(String(b.j.data)))
    .slice(0, MAX);
  return card('Próximos jogos', lista.length
    ? lista.map((x) => linha(ep, x.t, x.j, false)).join('')
    : vazio('Sem jogos marcados', 'Ainda não há datas para nenhum escalão.'));
}

function ultimos(ep) {
  const lista = ep.equipas
    .map((t) => ({ t, j: D.ultimoJogo(t) }))
    .filter((x) => x.j)
    .sort((a, b) => String(b.j.data).localeCompare(String(a.j.data)))
    .slice(0, MAX);
  return card('Últimos resultados', lista.length
    ? lista.map((x) => linha(ep, x.t, x.j, true)).join('')
    : vazio('Ainda sem jogos', 'Nenhum escalão disputou jogos nesta época.'));
}

// Jogo acabado que o JSON ainda não tem: completa-o em memória com o que o
// /api/live devolveu (resultado, boxscore, ações), como a vista do jogo faz.
// Devolve true se mudou alguma coisa.
function fecharComDireto(ep, l) {
  const t = D.equipa(ep.id, l.equipa && l.equipa.id) || D.equipaPorFid(ep.id, l.equipa && l.equipa.teamFid);
  const j = t && D.jogo(t, l.fid);
  if (!j || j.jogado) return false;
  const [pc, pf] = l.pontos || [0, 0];
  Object.assign(j, {
    estado: 'CLOSED', jogado: true,
    meus: j.emCasa ? pc : pf, adv: j.emCasa ? pf : pc,
    parciais: l.parciais || j.parciais, lideranca: l.lideranca || j.lideranca,
    jogadores: l.jogadores || j.jogadores, accoes: l.accoes || j.accoes,
    eventos: l.eventos || j.eventos, detalhe: true,
  });
  j.resultado = j.meus > j.adv ? 'V' : 'D';
  return true;
}

export default {
  render(ep) {
    return `
      <header class="head">
        <div class="eyebrow">${esc(ep.nome)}</div>
        <h1>SC Farense Basquetebol</h1>
        <p class="comp">Escolha o escalão no menu.</p>
      </header>
      <div id="ini-vivo" aria-live="polite"></div>
      <div class="grid grid-2"><div id="ini-prox">${proximos(ep)}</div><div id="ini-ult">${ultimos(ep)}</div></div>`;
  },

  // Jogos a decorrer, de qualquer escalão. Falha em silêncio: sem ligação à
  // API simplesmente não aparece o bloco.
  mount(root, ep) {
    const alvo = root.querySelector('#ini-vivo');
    const prox = root.querySelector('#ini-prox');
    const ult = root.querySelector('#ini-ult');
    let parar = false;
    let chaveVivos = '';
    const ver = async () => {
      try {
        const r = await fetch('/api/live', { cache: 'no-store' });
        const d = await r.json();
        if (parar) return;
        // Um jogo ao vivo já tem o seu bloco: sai dos próximos jogos.
        const vivos = new Set((d.jogos || []).map((j) => String(j.fid)));
        // Acabou há pouco e o JSON ainda não o tem: passa já para os últimos resultados.
        const mudou = (d.terminados || []).map((l) => fecharComDireto(ep, l)).some(Boolean);
        const chave = [...vivos].sort().join();
        if (prox && (mudou || chave !== chaveVivos)) {
          chaveVivos = chave;
          prox.innerHTML = proximos(ep, vivos);
          if (ult) ult.innerHTML = ultimos(ep);
        }
        const itens = (d.jogos || []).map((j) => {
          const t = D.equipa(ep.id, j.equipa && j.equipa.id) || D.equipaPorFid(ep.id, j.equipa && j.equipa.teamFid) || ep.equipas[0];
          const [pc, pf] = j.pontos || [0, 0];
          return `<a class="ini-vivo" href="${esc(hrefEquipa(ep, t, 'ao-vivo'))}">
            <span class="live-dot"></span>
            <b>${esc(j.casa)} ${pc ?? 0}–${pf ?? 0} ${esc(j.fora)}</b>
            <span>Ao vivo · ${esc(nomeEquipa(ep, t))}</span>
          </a>`;
        });
        alvo.innerHTML = itens.length ? `<div class="ini-vivos">${itens.join('')}</div>` : '';
      } catch { if (!parar) alvo.innerHTML = ''; }
    };
    ver();
    const id = setInterval(ver, 30000);
    return () => { parar = true; clearInterval(id); };
  },
};
