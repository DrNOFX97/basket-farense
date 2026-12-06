// Peças de interface reutilizadas pelas vistas.

export function esc(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function pill(res) {
  if (res === 'V') return '<span class="pill pill-v" title="Vitória">V</span>';
  if (res === 'D') return '<span class="pill pill-d" title="Derrota">D</span>';
  return '<span class="pill pill-n" title="Por jogar">—</span>';
}

// Logo de clube. Decorativo: o nome da equipa aparece sempre ao lado.
// Nome de equipa adversária que abre o cartão de resumo (ver equipa.js). É um
// <span role="button"> para poder viver dentro de cartões que já são botões ou
// ligações. "tid" indica a equipa nossa a que o jogo pertence (página inicial).
export function eqLink(fid, nome, conteudo, tid = '') {
  if (!fid) return conteudo;
  return `<span class="eq-link" role="button" tabindex="0" data-equipa="${esc(fid)}"${tid ? ` data-t="${esc(tid)}"` : ''} aria-haspopup="dialog" title="Ver o resumo de ${esc(nome)}">${conteudo}</span>`;
}

export function logo(src, classe = '') {
  if (!src) return '';
  return `<img class="tlogo${classe ? ` ${classe}` : ''}" src="${esc(src)}" alt="" width="20" height="20" loading="lazy" decoding="async">`;
}

// Avatar de jogador. A foto cobre as iniciais; se falhar, o handler global
// remove o <img> e ficam as iniciais como fallback.
export function avatar(src, nome, classe = '') {
  const partes = String(nome || '').trim().split(/\s+/).filter(Boolean);
  let ini = '?';
  if (partes.length === 1) ini = partes[0].slice(0, 2);
  else if (partes.length > 1) ini = partes[0][0] + partes[partes.length - 1][0];
  const raw = String(src || '').trim();
  const url = raw && !['N/A', 'NA', 'NULL'].includes(raw.toUpperCase()) ? raw : '';
  return `<span class="pavatar${classe ? ` ${classe}` : ''}" aria-hidden="true">
    <span class="pavatar-fb">${esc(ini.toUpperCase())}</span>
    ${url ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async">` : ''}
  </span>`;
}

// Nome de jogador que abre o cartão (ver jogador.js). Botão, para ser
// acessível por teclado; o nome visível é o nome acessível.
export function jogadorBtn(fid, nome, foto, classe = 'pavatar-sm') {
  return `<button type="button" class="pname pname-btn" data-jogador="${esc(fid)}" aria-haspopup="dialog" title="Ver o cartão de ${esc(nome)}">${avatar(foto, nome, classe)}<span>${esc(nome)}</span></button>`;
}

export function vazio(titulo, texto) {
  return `<div class="empty"><b>${esc(titulo)}</b>${texto ? esc(texto) : ''}</div>`;
}

export function card(titulo, corpo, lado = '') {
  return `<section class="card">
    ${titulo ? `<div class="card-h"><h2>${esc(titulo)}</h2>${lado}</div>` : ''}
    ${corpo}
  </section>`;
}

export function registo(v, d) {
  if (!v && !d) return '0-0';
  const cls = v > d ? 'v' : v < d ? 'd' : '';
  return `<span class="rec ${cls}">${v}-${d}</span>`;
}

// Barra comparativa de dois valores. Devolve HTML.
export function barra(a, b) {
  const total = (a || 0) + (b || 0);
  const pa = total ? (a / total) * 100 : 50;
  return `<div class="cmp-track" role="img" aria-label="${a} contra ${b}">
    <i class="a" style="width:${pa.toFixed(1)}%"></i>
    <i class="b" style="width:${(100 - pa).toFixed(1)}%"></i>
  </div>`;
}

// opc.menosMelhor: ganha quem tem menos (faltas); opc.semBarra: só os números;
// opc.txtA/txtB: texto a mostrar no lugar do valor (ex.: 18/27).
export function linhaCmp(rotulo, a, b, fmt = (x) => x, opc = {}) {
  const melhor = a === b ? '' : ((a < b) === !!opc.menosMelhor ? 'l' : 'r');
  return `<div class="cmp-row">
    <div class="l${melhor === 'l' ? ' bom' : ''}">${opc.txtA ?? fmt(a)}</div>
    ${opc.semBarra ? '<div class="cmp-track"></div>' : barra(a, b)}
    <div class="r${melhor === 'r' ? ' bom' : ''}">${opc.txtB ?? fmt(b)}</div>
    <div class="k" style="grid-column:1/-1;margin-top:-6px">${esc(rotulo)}</div>
  </div>`;
}

export function mmssOuTraco(v) {
  return v === null || v === undefined ? '—' : v;
}

export function tabela(cabecalho, linhas, cls = '') {
  return `<div class="tw"><table class="${cls}">
    <thead><tr>${cabecalho.map((c) => `<th scope="col"${c.num ? ' class="num"' : ''}>${c.titulo}</th>`).join('')}</tr></thead>
    <tbody>${linhas.join('')}</tbody>
  </table></div>`;
}
