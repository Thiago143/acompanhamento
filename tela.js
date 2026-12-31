"use strict";
// Página de acompanhamento, somente leitura. Os dados chegam cifrados do ramo «dados» deste
// repositório (AES-256-GCM, chave por PBKDF2-SHA256) e só se abrem com a senha, neste navegador.
// A página nunca envia nada: só lê.
const REPO = "Thiago143/acompanhamento", RAMO = "dados", VERSAO = "2026-12-31.1";
const LER_MS = 90000, FUSO = "America/Sao_Paulo", GUARDA = "acomp.chave.v1", VISTA = "acomp.vista.v1";
const SITUACOES = ["A fazer", "Em andamento", "Aguardando retorno", "A conferir", "Concluída"];
const CAMPOS = {status: "Situação", due: "Prazo", time: "Hora do prazo", follow: "Próxima cobrança", owner: "Seção", person: "Responsável", title: "Tarefa", term: "Natureza do prazo", detail: "Entrega", source: "Fonte"};
const AUTORES = {Atalaia: "🔭 Atalaia", WhatsApp: "WhatsApp", Painel: "Painel"};
const $ = id => document.getElementById(id);
const relogio = new Intl.DateTimeFormat("sv-SE", {timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
const longa = new Intl.DateTimeFormat("pt-BR", {timeZone: FUSO, weekday: "long", day: "numeric", month: "long"});
const curto = new Intl.DateTimeFormat("pt-BR", {day: "2-digit", month: "short", timeZone: "UTC"});
const diaSemana = new Intl.DateTimeFormat("pt-BR", {weekday: "short", timeZone: "UTC"});
const alfa = new Intl.Collator("pt-BR", {sensitivity: "base", numeric: true});

function no(tag, cls, texto) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (texto !== undefined && texto !== null) n.textContent = texto;
  return n;
}
function botao(cls, texto) { const b = no("button", cls, texto); b.type = "button"; return b; }
const emSP = ms => relogio.format(new Date(ms)).replace(",", "");
const agoraSP = () => emSP(Date.now());
const somaDias = (dia, n) => { const d = new Date(dia + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const difDias = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);
const fmtDia = dia => curto.format(new Date(dia + "T12:00:00Z")).replace(" de ", " ").replace(".", "");
const ddmm = dia => dia.slice(8, 10) + "/" + dia.slice(5, 7);
const semana = dia => { const s = diaSemana.format(new Date(dia + "T12:00:00Z")).replace(".", ""); return s.charAt(0).toUpperCase() + s.slice(1); };
const aberta = t => t.situacao !== "Concluída";
const atrasada = (t, agora) => aberta(t) && !!t.prazo && (t.prazo < agora.slice(0, 10) || (t.prazo === agora.slice(0, 10) && !!t.hora && t.hora < agora.slice(11, 16)));
const chaveData = t => t.prazo || t.cobranca || "9999";
const ordenar = (a, b, agora) => Number(atrasada(b, agora)) - Number(atrasada(a, agora)) || chaveData(a).localeCompare(chaveData(b)) || (a.hora || "99").localeCompare(b.hora || "99") || alfa.compare(a.titulo, b.titulo);
const ultimoAndamento = t => (t.hist && t.hist[0] && t.hist[0].em) || "";
const normalizar = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
const semAcento = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const deB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const paraB64 = u => btoa(String.fromCharCode(...u));
const plural = (n, um, varios) => n + " " + (n === 1 ? um : varios);
const resp = s => (dados && dados.responsaveis && dados.responsaveis[s]) || "";
const comigo = s => !!dados && s === dados.meu;

// Os cinco números do alto são filtros: o clique mostra exatamente as tarefas que o número conta.
const CARTOES = {
  abertas: {id: "kAbertas", titulo: "Tarefas abertas", vazio: "Nenhuma tarefa aberta.", f: t => aberta(t)},
  atrasadas: {id: "kAtrasadas", titulo: "Prazo ultrapassado", vazio: "Nenhuma tarefa com prazo ultrapassado.", f: (t, ag) => atrasada(t, ag)},
  logo: {id: "kLogo", titulo: "Vencem em até 3 dias", vazio: "Nenhuma tarefa vence nos próximos 3 dias.", f: (t, ag) => aberta(t) && !!t.prazo && !atrasada(t, ag) && t.prazo <= somaDias(ag.slice(0, 10), 3)},
  retorno: {id: "kRetorno", titulo: "Aguardam retorno", vazio: "Nenhuma tarefa aguardando retorno.", f: t => aberta(t) && t.situacao === "Aguardando retorno"},
  feitas: {id: "kFeitas", titulo: "Concluídas", vazio: "Nenhuma tarefa concluída ainda.", f: t => !aberta(t)},
};

// Formas de organizar: cada uma dá a chave do grupo de uma tarefa, a ordem dos grupos e o nome de cada grupo.
const POR = {
  prazo: {
    chave: (t, ag) => atrasada(t, ag) ? "!" : t.prazo || "~",
    valida: k => k === "!" || k === "~" || /^\d{4}-\d{2}-\d{2}$/.test(k),
    ordem: (a, b) => (a < b ? -1 : a > b ? 1 : 0),
    grupo(k, ag) {
      if (k === "!") return {nome: "Prazo ultrapassado", sub: "", ponto: "critico"};
      if (k === "~") return {nome: "Sem prazo definido", sub: "", ponto: ""};
      const d = difDias(ag.slice(0, 10), k), dia = semana(k) + " " + ddmm(k), ev = dados && dados.evento === k ? "dia do evento" : "";
      const junta = (...p) => p.filter(Boolean).join(" · ");
      if (d === 0) return {nome: "Hoje", sub: junta(dia, ev), ponto: "alerta"};
      if (d === 1) return {nome: "Amanhã", sub: junta(dia, ev), ponto: ""};
      return {nome: dia, sub: junta(d > 0 ? `em ${d} dias` : d === -1 ? "ontem" : `há ${-d} dias`, ev), ponto: ""};
    },
  },
  secao: {
    chave: t => t.secao || "—",
    valida: k => k.length > 0,
    ordem: (a, b) => Number(comigo(b)) - Number(comigo(a)) || Number(!a.startsWith("P/")) - Number(!b.startsWith("P/")) || alfa.compare(a, b),
    grupo: k => ({nome: k, sub: comigo(k) ? "com o senhor" : resp(k), ponto: ""}),
  },
  situacao: {
    chave: t => t.situacao,
    valida: k => SITUACOES.includes(k),
    ordem: (a, b) => SITUACOES.indexOf(a) - SITUACOES.indexOf(b),
    grupo: k => ({nome: k, sub: "", ponto: ""}),
  },
};

let envelope = null, chave = null, dados = null, pulso = null;
let falhas = 0, reservaAte = 0, acesa = false, lendo = false, iniciado = false;
let vista = lerVista(), busca = "";

// A escolha (número, forma de organizar e grupo) fica guardada neste navegador; a busca não.
function lerVista() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(VISTA) || "null"); } catch { v = null; }
  const por = v && Object.hasOwn(POR, v.por) ? v.por : "prazo";
  return {
    card: v && Object.hasOwn(CARTOES, v.card) ? v.card : "abertas",
    por,
    grupo: v && typeof v.grupo === "string" && POR[por].valida(v.grupo) ? v.grupo : null,
    pauta: !!(v && v.pauta),
  };
}
function guardarVista() { try { localStorage.setItem(VISTA, JSON.stringify(vista)); } catch { /* sem armazenamento: só não lembra */ } }

function quando(iso) {
  const ms = Date.parse(iso);
  if (!ms) return "";
  const [dia, hm] = emSP(ms).split(" "), hoje = agoraSP().slice(0, 10), min = Math.floor((Date.now() - ms) / 60000);
  if (min >= 0 && min < 1) return "agora há pouco";
  if (min >= 1 && min < 60) return `há ${min} min · ${hm}`;
  if (dia === hoje) return `hoje às ${hm}`;
  if (dia === somaDias(hoje, -1)) return `ontem às ${hm}`;
  if (dia === somaDias(hoje, 1)) return `amanhã às ${hm}`;
  return `${fmtDia(dia)} às ${hm}`;
}
function diaRelativo(dia, hoje) {
  const d = difDias(hoje, dia);
  return d === 0 ? "hoje" : d === 1 ? "amanhã" : d === -1 ? "ontem" : fmtDia(dia);
}

// Leitura: API do GitHub (sem atraso) e, se ela recusar, o arquivo bruto (pode atrasar até 5 minutos).
async function ler(nome) {
  if (Date.now() > reservaAte) {
    let r = null;
    try {
      r = await fetch(`https://api.github.com/repos/${REPO}/contents/${nome}?ref=${RAMO}`, {cache: "no-cache", headers: {Accept: "application/vnd.github.raw+json"}});
    } catch { reservaAte = Date.now() + 5 * 60000; }
    if (r) {
      if (r.ok) return r.text();
      if (r.status === 403 || r.status === 429) reservaAte = Date.now() + 10 * 60000;
      else throw new Error("o GitHub respondeu " + r.status);
    }
  }
  const r = await fetch(`https://raw.githubusercontent.com/${REPO}/${RAMO}/${nome}?t=${Math.floor(Date.now() / 60000)}`, {cache: "no-store"});
  if (!r.ok) throw new Error("o GitHub respondeu " + r.status);
  return r.text();
}

async function derivar(senha, sal, it) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: it}, base, 256));
}
async function abrir(env, bits) {
  const k = await crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["decrypt"]);
  const claro = await crypto.subtle.decrypt({name: "AES-GCM", iv: deB64(env.iv)}, k, deB64(env.ct));
  return JSON.parse(new TextDecoder().decode(claro));
}
function guardada() { try { return JSON.parse(localStorage.getItem(GUARDA) || "null"); } catch { return null; } }
function erro(msg) { $("erroSenha").textContent = msg || ""; $("erroSenha").hidden = !msg; }
function travar(msg) { $("app").hidden = true; $("trava").hidden = false; erro(msg); $("senha").focus(); }

async function iniciar() {
  if (!(window.crypto && crypto.subtle)) return travar("Este navegador não consegue abrir os dados cifrados. Use o Chrome, o Edge ou o Firefox atualizados.");
  try { envelope = JSON.parse(await ler("dados.json")); } catch (e) { return travar("Não consegui buscar os dados agora (" + e.message + "). Confira a internet; ao digitar a senha, tento de novo."); }
  const g = guardada();
  if (g && g.sal === envelope.sal) {
    try { const bits = deB64(g.chave); dados = await abrir(envelope, bits); chave = bits; return mostrar(); } catch { /* senha trocada: pede de novo */ }
  }
  travar();
}

$("formSenha").addEventListener("submit", async ev => {
  ev.preventDefault();
  const senha = normalizar($("senha").value);
  if (!senha) return;
  $("entrar").disabled = true; $("entrar").textContent = "Abrindo…"; erro("");
  try {
    if (!envelope) envelope = JSON.parse(await ler("dados.json"));
    const bits = await derivar(senha, deB64(envelope.sal), envelope.it);
    dados = await abrir(envelope, bits);
    chave = bits;
    if ($("lembrar").checked) localStorage.setItem(GUARDA, JSON.stringify({sal: envelope.sal, chave: paraB64(bits)}));
    else localStorage.removeItem(GUARDA);
    $("senha").value = "";
    mostrar();
  } catch (e) {
    erro(e && e.name === "OperationError" ? "Senha não confere." : "Não consegui abrir agora: " + (e && e.message || e));
  } finally { $("entrar").disabled = false; $("entrar").textContent = "Abrir"; }
});

function mostrar() {
  $("trava").hidden = true; $("app").hidden = false;
  tique(); desenhar(); manterAcesa();
  if (iniciado) return;
  iniciado = true;
  ciclo();
  setInterval(ciclo, LER_MS);
  setInterval(tique, 5000);
  setInterval(desenhar, 60000);
  setInterval(conferirVersao, 30 * 60000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { manterAcesa(); ciclo(); } });
}

async function ciclo() {
  if (lendo || !chave) return;
  lendo = true;
  try {
    pulso = JSON.parse(await ler("pulso.json"));
    if (pulso.dados_em && pulso.dados_em !== dados.gerado_em) {
      const env = JSON.parse(await ler("dados.json"));
      const novo = await abrir(env, chave);
      envelope = env; dados = novo; desenhar();
    }
    falhas = 0;
  } catch (e) {
    if (e && e.name === "OperationError") { localStorage.removeItem(GUARDA); chave = null; lendo = false; return travar("A senha foi trocada. Digite a nova senha."); }
    falhas++;
  } finally { lendo = false; sinc(); }
}

function sinc() {
  const el = $("sinc");
  let cls = "bom", txt;
  if (!pulso) { cls = falhas ? "critico" : "alerta"; txt = falhas ? "Sem conexão com o GitHub" : "Conferindo…"; }
  else if (pulso.encerrada) { cls = ""; txt = "Missão encerrada · sem novas atualizações"; }
  else {
    const ms = Date.parse(pulso.em), idade = (Date.now() - ms) / 60000, hm = emSP(ms).slice(11);
    if (falhas >= 3) { cls = "critico"; txt = "Sem conexão com o GitHub · último sinal " + quando(pulso.em); }
    else if (idade > 30) { cls = "critico"; txt = "Sem sinal do Mac desde " + quando(pulso.em); }
    else if (idade > 12) { cls = "alerta"; txt = "Último sinal do Mac às " + hm; }
    else if (pulso.painel !== "ok") { cls = "alerta"; txt = "O Mac não consegue ler o painel · " + hm; }
    else txt = "Em dia · conferido às " + hm;
  }
  el.className = "sinc " + cls;
  el.textContent = txt;
}

function tique() {
  $("relogio").textContent = agoraSP().slice(11, 16);
  $("data").textContent = longa.format(new Date());
}

async function manterAcesa() {
  if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
  try {
    const t = await navigator.wakeLock.request("screen");
    acesa = true;
    t.addEventListener("release", () => { acesa = false; });
  } catch { acesa = false; }
}

async function conferirVersao() {
  try {
    const r = await fetch("versao.txt?t=" + Date.now(), {cache: "no-store"});
    const v = r.ok ? (await r.text()).trim() : "";
    const ultima = Number(sessionStorage.getItem("acomp.recarga") || 0);
    if (v && v !== VERSAO && Date.now() - ultima > 20 * 60000) { sessionStorage.setItem("acomp.recarga", String(Date.now())); location.reload(); }
  } catch { /* tenta de novo na próxima */ }
}

// cls pinta a etiqueta; borda (faixa à esquerda) só para o que pede ação já: vermelha se o prazo passou,
// amarela se vence ou deve ser cobrado hoje. O resto leva só a etiqueta, para a faixa não perder a força.
// Tarefa concluída mostra a data sem etiqueta nem faixa.
function rotulo(t, agora) {
  const hoje = agora.slice(0, 10), viva = aberta(t);
  if (t.prazo) {
    const d = difDias(hoje, t.prazo), r = {dia: fmtDia(t.prazo), hora: t.hora || "", cls: "", tag: "", borda: ""};
    if (!viva) return r;
    if (atrasada(t, agora)) { r.cls = r.borda = "critico"; r.tag = "Prazo ultrapassado"; }
    else if (d === 0) { r.cls = r.borda = "alerta"; r.tag = "Vence hoje"; }
    else if (d === 1) { r.cls = "alerta"; r.tag = "Vence amanhã"; }
    else if (d <= 3) { r.cls = "alerta"; r.tag = `Vence em ${d} dias`; }
    return r;
  }
  if (t.cobranca) {
    const d = viva ? difDias(hoje, t.cobranca) : 1;
    return {dia: fmtDia(t.cobranca), hora: "cobrança", cls: d <= 0 ? "alerta" : "", tag: d === 0 ? "Cobrar hoje" : d < 0 ? "Cobrança pendente" : "", borda: d === 0 ? "alerta" : ""};
  }
  return {dia: "Sem data", hora: "", cls: "", tag: "", borda: ""};
}

function recente(t) {
  const ms = Date.parse(ultimoAndamento(t));
  if (!ms) return "";
  const min = Math.floor((Date.now() - ms) / 60000);
  return min >= 0 && min < 30 ? (min < 1 ? "Atualizada agora" : `Atualizada há ${min} min`) : "";
}

function linha(t, agora) {
  const li = no("li", "item"), r = rotulo(t, agora), hoje = agora.slice(0, 10);
  if (r.borda) li.classList.add(r.borda);
  li.tabIndex = 0;
  li.setAttribute("role", "button");
  li.addEventListener("click", () => detalhe(t.id));
  li.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); detalhe(t.id); } });
  const dt = no("div", "item-data");
  dt.append(no("b", "", r.dia), no("small", "", r.hora));
  const corpo = no("div", "item-corpo"), meta = no("p", "item-meta");
  corpo.append(no("p", "item-titulo", t.titulo));
  if (r.tag) meta.append(no("span", "tag " + r.cls, r.tag));
  if (t.natureza && t.natureza !== "A definir") meta.append(no("span", "", t.natureza));
  if (t.prazo && t.cobranca && aberta(t)) meta.append(no("span", "", "Cobrança " + diaRelativo(t.cobranca, hoje)));
  const rec = recente(t);
  if (rec) meta.append(no("span", "tag novo", rec));
  if (meta.childNodes.length) corpo.append(meta);
  const quem = no("p", "item-quem");
  quem.append(no("b", "", t.secao), no("span", "", comigo(t.secao) ? "com o senhor" : t.pessoa || resp(t.secao)));
  const sit = no("p", "item-sit");
  sit.append(no("span", "pill s" + SITUACOES.indexOf(t.situacao), t.situacao));
  li.append(dt, corpo, quem, sit);
  return li;
}
function listaDe(ts, agora) {
  const ol = no("ol", "lista");
  ol.append(...ts.map(t => linha(t, agora)));
  return ol;
}
function valor(k, v) {
  if (!v) return "—";
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDia(v) : v;
}
function mudancas(m) {
  return Object.entries(m || {}).map(([k, [de, para]]) => k === "detail" || k === "source" ? `${CAMPOS[k]} alterada` : `${CAMPOS[k] || k}: ${valor(k, de)} → ${valor(k, para)}`).join(" · ");
}

// Tarefas: o número escolhido (ou a busca, que procura em todas) dá a base; a forma de organizar
// divide a base em grupos; o grupo escolhido, se houver, recorta a lista.
function baseAtual(ts, agora) {
  if (busca) {
    const partes = semAcento(busca).split(/\s+/).filter(Boolean);
    return ts.filter(t => { const txt = semAcento([t.titulo, t.secao, t.pessoa, resp(t.secao), t.situacao, t.natureza, t.entrega, t.fonte].join(" ")); return partes.every(p => txt.includes(p)); });
  }
  const c = CARTOES[vista.card];
  return ts.filter(t => c.f(t, agora));
}
function agrupar(ts, agora) {
  const d = POR[vista.por], m = new Map();
  for (const t of ts) { const k = d.chave(t, agora); if (!m.has(k)) m.set(k, []); m.get(k).push(t); }
  return m;
}

function escolher(mud) {
  Object.assign(vista, mud);
  guardarVista();
  desenharTarefas(true);
}
function limparBusca() { busca = ""; $("busca").value = ""; }
// No celular as colunas ficam uma embaixo da outra: depois de escolher, leva a vista até a lista.
function irParaLista() { if (matchMedia("(max-width: 700px)").matches) $("hLista").scrollIntoView({block: "start"}); }
function limparTudo() { limparBusca(); escolher({card: "abertas", grupo: null}); }

function desenharTarefas(rolar) {
  if (!dados) return;
  const agora = agoraSP(), ts = dados.tarefas || [];
  for (const [k, c] of Object.entries(CARTOES)) {
    const bt = document.querySelector(`[data-cartao="${k}"]`), ativo = !busca && vista.card === k;
    $(c.id).textContent = ts.filter(t => c.f(t, agora)).length;
    bt.setAttribute("aria-pressed", String(ativo));
    bt.querySelector(".kpi-ver").textContent = ativo ? "Em exibição" : "Ver tarefas";
  }
  for (const bt of document.querySelectorAll("[data-por]")) bt.setAttribute("aria-pressed", String(bt.dataset.por === vista.por));

  const d = POR[vista.por], base = baseAtual(ts, agora), mapa = agrupar(base, agora), chaves = [...mapa.keys()];
  if (vista.grupo !== null && !mapa.has(vista.grupo)) chaves.push(vista.grupo);
  chaves.sort(d.ordem);
  const titulo = busca ? `Busca «${busca}»` : CARTOES[vista.card].titulo;

  // coluna da esquerda: os grupos, com a contagem de cada um
  const itemGrupo = (k, g, lst) => {
    const li = no("li"), bt = botao("grupo-bt" + (k === null ? " todas" : "")), txt = no("span", "g-txt"), nome = no("span", "g-nome");
    if (vista.grupo === k) { bt.classList.add("ativo"); bt.setAttribute("aria-current", "true"); }
    if (g.ponto) nome.append(no("i", "ponto " + g.ponto));
    nome.append(g.nome);
    txt.append(nome);
    if (g.sub) txt.append(no("span", "g-sub", g.sub));
    if (vista.por !== "prazo" && (busca || vista.card !== "atrasadas")) {
      const atr = lst.filter(t => atrasada(t, agora)).length;
      if (atr) txt.append(no("span", "tag critico g-atr", `${atr} com prazo ultrapassado`));
    }
    bt.append(txt, no("span", "g-num", String(lst.length)));
    bt.addEventListener("click", () => { escolher({grupo: k}); irParaLista(); });
    li.append(bt);
    return li;
  };
  $("grupos").replaceChildren(itemGrupo(null, {nome: "Todas", sub: "", ponto: ""}, base), ...chaves.map(k => itemGrupo(k, d.grupo(k, agora), mapa.get(k) || [])));

  // coluna do meio: a lista
  const sel = vista.grupo === null ? base : mapa.get(vista.grupo) || [];
  const h = $("hLista");
  h.replaceChildren();
  if (vista.grupo === null) h.append(titulo);
  else {
    const g = d.grupo(vista.grupo, agora), volta = botao("migalha", titulo);
    volta.title = "Voltar para todas";
    volta.addEventListener("click", () => escolher({grupo: null}));
    h.append(volta, no("span", "migalha-sep", "›"), no("span", "", g.nome + (g.sub ? " · " + g.sub : "")));
  }
  const feitas = !busca && vista.card === "feitas";
  const atr = !busca && vista.card === "atrasadas" ? 0 : sel.filter(t => atrasada(t, agora)).length;
  $("nLista").textContent = [plural(sel.length, "tarefa", "tarefas"), atr ? `${atr} com prazo ultrapassado` : "", sel.length > 1 ? (feitas ? "as concluídas por último primeiro" : "as mais urgentes primeiro") : ""].filter(Boolean).join(" · ");
  $("limpar").hidden = vista.card === "abertas" && vista.grupo === null && !busca;

  const caixa = $("lista"), arrumar = ts => ts.slice().sort(feitas ? (a, b) => ultimoAndamento(b).localeCompare(ultimoAndamento(a)) : (a, b) => ordenar(a, b, agora));
  caixa.replaceChildren();
  if (!sel.length) {
    const v = no("div", "vazio");
    v.append(no("p", "", busca ? `Nenhuma tarefa encontrada com «${busca}».` : vista.grupo !== null ? "Nenhuma tarefa neste grupo agora." : CARTOES[vista.card].vazio));
    if (busca || vista.grupo !== null || vista.card !== "abertas") { const b = botao("textbtn", "Ver todas as tarefas abertas"); b.addEventListener("click", limparTudo); v.append(b); }
    caixa.append(v);
  } else if (vista.grupo !== null) caixa.append(listaDe(arrumar(sel), agora));
  else {
    for (const k of chaves) {
      const lst = mapa.get(k);
      if (!lst || !lst.length) continue;
      const g = d.grupo(k, agora), sec = no("section", "bloco"), cab = botao("bloco-cab"), nome = no("span", "b-nome");
      cab.title = "Mostrar só este grupo";
      if (g.ponto) nome.append(no("i", "ponto " + g.ponto));
      nome.append(g.nome);
      cab.append(nome);
      if (g.sub) cab.append(no("span", "b-sub", g.sub));
      cab.append(no("span", "b-num", plural(lst.length, "tarefa", "tarefas")));
      cab.addEventListener("click", () => escolher({grupo: k}));
      sec.append(cab, listaDe(arrumar(lst), agora));
      caixa.append(sec);
    }
  }
  if (rolar) caixa.scrollTop = 0;
}

function desenharLateral() {
  const resps = s => resp(s) ? " · " + resp(s) : "";
  const props = dados.propostas || [];
  $("propostasBloco").hidden = !props.length;
  $("propostas").replaceChildren(...props.map(p => {
    const li = no("li", "proposta");
    li.append(no("p", "item-titulo", `Mensagem nº ${p.n} para a ${p.secao}${resps(p.secao)}`));
    li.append(no("p", "proposta-texto", p.texto));
    li.append(no("p", "meta", `Para enviar, responda no WhatsApp: «Atalaia, envia ${p.n}»${p.validade ? " · vale até " + quando(p.validade) : ""}`));
    return li;
  }));
  const lems = (dados.lembretes || []).slice(0, 3);
  $("lembretesBloco").hidden = !lems.length;
  $("lembretes").replaceChildren(...lems.map(l => {
    const li = no("li", "lembrete");
    li.append(no("p", "lembrete-quando", quando(l.quando)), no("p", "lembrete-texto", l.texto));
    return li;
  }));
  $("hAndamentos").hidden = !(props.length || lems.length);

  const a = dados.atalaia || {}, b = dados.bot || {};
  $("atalaiaSit").textContent = [a.ativo ? "Atalaia ligado" : "Atalaia desligado", b.conectado ? "WhatsApp conectado" : "WhatsApp sem conexão"].join(" · ");
  const feed = $("feed");
  feed.replaceChildren();
  for (const u of dados.atualizacoes || []) {
    const li = no("li", "ev"), idade = Date.now() - Date.parse(u.em), novo = idade >= 0 && idade < 30 * 60000;
    if (novo) li.classList.add("novo");
    li.tabIndex = 0;
    li.setAttribute("role", "button");
    li.addEventListener("click", () => detalhe(u.tid));
    li.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); detalhe(u.tid); } });
    const cab = no("div", "ev-cab"), autor = no("span", "autor", AUTORES[u.autor] || u.autor);
    if (novo) autor.append(no("span", "novo-tag", "Novo"));
    cab.append(autor, no("time", "", quando(u.em)));
    li.append(cab, no("p", "ev-tarefa", `${u.secao} · ${u.tarefa}`));
    const mud = mudancas(u.mud);
    if (mud) li.append(no("p", "ev-mud", mud));
    if (u.nota) li.append(no("p", "ev-nota", u.nota));
    feed.append(li);
  }
  if (!feed.children.length) feed.append(no("li", "vazio", "Nenhuma atualização registrada."));
  return a;
}

// Pauta de reunião (opcional, chega cifrada nos dados): o botão abre e fecha; a escolha fica guardada.
// Aberta, ela ocupa o lugar dos números e das colunas, e só é redesenhada quando muda.
let pautaFeita = "";
function desenharPauta() {
  const p = dados && dados.pauta, b = $("bPauta"), s = $("pauta");
  const tem = !!(p && Array.isArray(p.secoes) && p.secoes.length), aberta = tem && vista.pauta;
  b.hidden = !tem;
  b.textContent = aberta ? "Voltar às tarefas" : ((p && p.botao) || "Pauta");
  b.setAttribute("aria-expanded", String(aberta));
  s.hidden = !aberta;
  $("app").classList.toggle("com-pauta", aberta);
  if (!aberta) { pautaFeita = ""; return; }
  const assinatura = JSON.stringify(p);
  if (assinatura === pautaFeita) return;
  pautaFeita = assinatura;
  const cab = no("div", "pauta-cab"), tit = no("div");
  if (p.kicker) tit.append(no("p", "kicker", p.kicker));
  tit.append(no("h2", "", p.titulo || "Pauta"));
  if (p.nota) tit.append(no("p", "pauta-nota", p.nota));
  cab.append(tit);
  const grade = no("div", "pauta-grade");
  for (const sec of p.secoes) {
    const c = no("article", "pauta-cartao");
    c.append(no("h3", "", sec.titulo || ""));
    if (sec.lead) c.append(no("p", "pauta-lead", sec.lead));
    const l = no(sec.numerada ? "ol" : "ul", "pauta-itens");
    for (const it of sec.itens || []) {
      const li = no("li");
      if (/^https:\/\/thiago143\.github\.io\//.test(it.link || "")) {       // atalho para outra página da casa: abre numa aba nova
        const a = no("a", "bpauta", it.forte || "Abrir");
        a.href = it.link; a.target = "_blank"; a.rel = "noopener noreferrer"; li.append(a, " ");
      } else if (it.forte) li.append(no("b", "", it.forte), " ");
      if (it.texto) li.append(it.texto);
      if (it.ref) li.append(no("small", "", it.ref));
      l.append(li);
    }
    c.append(l);
    if (sec.aviso) c.append(no("p", "pauta-aviso", sec.aviso));
    grade.append(c);
  }
  s.replaceChildren(cab, grade);
}

function desenhar() {
  if (!dados) return;
  const hoje = agoraSP().slice(0, 10);
  $("unidade").textContent = dados.unidade || "";
  $("subunidade").textContent = dados.subunidade || "";
  $("kicker").textContent = dados.kicker || "";
  $("titulo").textContent = dados.titulo || "Acompanhamento";

  const cont = $("contagem");
  cont.replaceChildren();
  if (dados.evento) {
    const d = difDias(hoje, dados.evento);
    if (d === 0) cont.append(no("strong", "", "Hoje"), no("span", "", "é " + fmtDia(dados.evento)));
    else if (d > 0) cont.append(no("strong", "", String(d)), no("span", "", (d === 1 ? "dia para " : "dias para ") + fmtDia(dados.evento)));
  }

  desenharPauta();
  desenharTarefas(false);
  const a = desenharLateral();
  $("rodape").textContent = ["Somente leitura", "confere sozinha a cada 1 min 30 s", "retrato de " + quando(dados.gerado_em), a.ultimo ? "último registro do Atalaia " + quando(a.ultimo) : "", acesa ? "tela mantida acesa" : ""].filter(Boolean).join(" · ");
  sinc();
}

function detalhe(id) {
  const t = ((dados && dados.tarefas) || []).find(x => x.id === id);
  if (!t) return;
  $("dSecao").textContent = t.secao + (resp(t.secao) ? " · " + resp(t.secao) : "");
  $("dTitulo").textContent = t.titulo;
  const dl = $("dCampos");
  dl.replaceChildren();
  const par = (k, v) => { if (v) dl.append(no("dt", "", k), no("dd", "", v)); };
  par("Situação", t.situacao);
  par("Prazo", t.prazo ? fmtDia(t.prazo) + (t.hora ? " às " + t.hora : "") + (t.natureza && t.natureza !== "A definir" ? " · " + t.natureza : "") : (t.natureza || "A definir"));
  par("Próxima cobrança", t.cobranca ? fmtDia(t.cobranca) : "");
  par("Responsável nominal", t.pessoa);
  par("Entrega esperada", t.entrega);
  par("Fonte", t.fonte);
  const ver = $("dVerSecao");
  ver.textContent = comigo(t.secao) ? "Ver todas as tarefas abertas com o senhor" : `Ver todas as tarefas abertas da ${t.secao}`;
  ver.onclick = () => { $("detalhe").close(); limparBusca(); escolher({card: "abertas", por: "secao", grupo: t.secao}); irParaLista(); };
  const ol = $("dHist");
  ol.replaceChildren();
  for (const h of t.hist || []) {
    const li = no("li");
    li.append(no("p", "h-cab", `${quando(h.em)} · ${AUTORES[h.autor] || h.autor}`));
    const m = mudancas(h.mud);
    if (m) li.append(no("p", "ev-mud", m));
    if (h.nota) li.append(no("p", "h-nota", h.nota));
    ol.append(li);
  }
  if (!ol.children.length) ol.append(no("li", "meta", "Sem andamentos registrados."));
  const n = (t.hist || []).length;
  $("dMais").textContent = t.nhist > n ? `Mostrando os ${n} andamentos mais recentes de ${t.nhist}. O histórico completo fica no painel do Mac.` : "";
  $("detalhe").showModal();
}

for (const bt of document.querySelectorAll("[data-cartao]")) bt.addEventListener("click", () => {
  const k = bt.dataset.cartao, repetiu = !busca && vista.card === k;
  limparBusca();
  escolher({card: repetiu ? "abertas" : k, grupo: null});
  irParaLista();
});
for (const bt of document.querySelectorAll("[data-por]")) bt.addEventListener("click", () => { if (bt.dataset.por !== vista.por) escolher({por: bt.dataset.por, grupo: null}); });
$("busca").addEventListener("input", () => {
  const antes = busca;
  busca = $("busca").value.trim().slice(0, 80);
  if (busca && !antes) vista.grupo = null;
  desenharTarefas(true);
});
$("busca").addEventListener("keydown", e => { if (e.key === "Escape" && busca) { e.preventDefault(); limparBusca(); desenharTarefas(true); } });
$("limpar").addEventListener("click", limparTudo);
$("bPauta").addEventListener("click", () => { vista.pauta = !vista.pauta; guardarVista(); desenharPauta(); window.scrollTo({top: 0}); });
$("fechar").addEventListener("click", () => $("detalhe").close());
$("detalhe").addEventListener("click", e => { if (e.target === $("detalhe")) $("detalhe").close(); });
$("sair").addEventListener("click", () => { localStorage.removeItem(GUARDA); localStorage.removeItem(VISTA); location.reload(); });
iniciar();
