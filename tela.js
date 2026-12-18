"use strict";
// Página de acompanhamento, somente leitura. Os dados chegam cifrados do ramo «dados» deste
// repositório (AES-256-GCM, chave por PBKDF2-SHA256) e só se abrem com a senha, neste navegador.
// A página nunca envia nada: só lê.
const REPO = "Thiago143/acompanhamento", RAMO = "dados", VERSAO = "2026-12-18.2";
const LER_MS = 90000, FUSO = "America/Sao_Paulo", GUARDA = "acomp.chave.v1";
const SITUACOES = ["A fazer", "Em andamento", "Aguardando retorno", "A conferir", "Concluída"];
const CAMPOS = {status: "Situação", due: "Prazo", time: "Hora do prazo", follow: "Próxima cobrança", owner: "Seção", person: "Responsável", title: "Tarefa", term: "Natureza do prazo", detail: "Entrega", source: "Fonte"};
const AUTORES = {Atalaia: "🔭 Atalaia", WhatsApp: "WhatsApp", Painel: "Painel"};
const $ = id => document.getElementById(id);
const relogio = new Intl.DateTimeFormat("sv-SE", {timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
const longa = new Intl.DateTimeFormat("pt-BR", {timeZone: FUSO, weekday: "long", day: "numeric", month: "long"});
const curto = new Intl.DateTimeFormat("pt-BR", {day: "2-digit", month: "short", timeZone: "UTC"});
const ordem = new Intl.Collator("pt-BR", {sensitivity: "base", numeric: true});

let envelope = null, chave = null, dados = null, pulso = null;
let falhas = 0, reservaAte = 0, acesa = false, lendo = false, iniciado = false;
const gruposAbertos = new Set();

function no(tag, cls, texto) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (texto !== undefined && texto !== null) n.textContent = texto;
  return n;
}
const emSP = ms => relogio.format(new Date(ms)).replace(",", "");
const agoraSP = () => emSP(Date.now());
const somaDias = (dia, n) => { const d = new Date(dia + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const difDias = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);
const fmtDia = dia => curto.format(new Date(dia + "T12:00:00Z")).replace(" de ", " ").replace(".", "");
const aberta = t => t.situacao !== "Concluída";
const atrasada = (t, agora) => aberta(t) && !!t.prazo && (t.prazo < agora.slice(0, 10) || (t.prazo === agora.slice(0, 10) && !!t.hora && t.hora < agora.slice(11, 16)));
const chaveData = t => t.prazo || t.cobranca || "9999";
const ordenar = (a, b, agora) => Number(atrasada(b, agora)) - Number(atrasada(a, agora)) || chaveData(a).localeCompare(chaveData(b)) || (a.hora || "99").localeCompare(b.hora || "99") || ordem.compare(a.titulo, b.titulo);
const normalizar = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
const deB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const paraB64 = u => btoa(String.fromCharCode(...u));
const plural = (n, um, varios) => n + " " + (n === 1 ? um : varios);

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
function rotulo(t, agora) {
  const hoje = agora.slice(0, 10);
  if (t.prazo) {
    const d = difDias(hoje, t.prazo), r = {dia: fmtDia(t.prazo), hora: t.hora || "", cls: "", tag: "", borda: ""};
    if (atrasada(t, agora)) { r.cls = r.borda = "critico"; r.tag = "Prazo ultrapassado"; }
    else if (d === 0) { r.cls = r.borda = "alerta"; r.tag = "Vence hoje"; }
    else if (d === 1) { r.cls = "alerta"; r.tag = "Vence amanhã"; }
    else if (d <= 3) { r.cls = "alerta"; r.tag = `Vence em ${d} dias`; }
    return r;
  }
  if (t.cobranca) {
    const d = difDias(hoje, t.cobranca);
    return {dia: fmtDia(t.cobranca), hora: "cobrança", cls: d <= 0 ? "alerta" : "", tag: d === 0 ? "Cobrar hoje" : d < 0 ? "Cobrança pendente" : "", borda: d === 0 ? "alerta" : ""};
  }
  return {dia: "Sem data", hora: "", cls: "", tag: "", borda: ""};
}

function linha(t, agora, compacta) {
  const li = no("li", "item"), r = rotulo(t, agora), hoje = agora.slice(0, 10);
  if (r.borda) li.classList.add(r.borda);
  li.tabIndex = 0;
  li.addEventListener("click", () => detalhe(t.id));
  li.addEventListener("keydown", e => { if (e.key === "Enter") detalhe(t.id); });
  const d = no("div", "item-data");
  d.append(no("b", "", r.dia), no("small", "", r.hora));
  const c = no("div", "item-corpo"), m = no("p", "item-meta");
  c.append(no("p", "item-titulo", t.titulo));
  m.append(no("span", "pill s" + SITUACOES.indexOf(t.situacao), t.situacao));
  if (r.tag) m.append(no("span", "tag " + r.cls, r.tag));
  if (!compacta && t.natureza && t.natureza !== "A definir") m.append(no("span", "", t.natureza));
  if (t.prazo && t.cobranca) m.append(no("span", "", "Cobrança " + diaRelativo(t.cobranca, hoje)));
  c.append(m);
  li.append(d, c);
  return li;
}
function lista(ol, tarefas, agora, compacta, vazio) {
  ol.replaceChildren(...tarefas.map(t => linha(t, agora, compacta)));
  if (!tarefas.length && vazio) ol.append(no("li", "vazio", vazio));
}
function resumo(ts, agora) {
  const atr = ts.filter(t => atrasada(t, agora)).length;
  return plural(ts.length, "aberta", "abertas") + (atr ? ` · ${atr} com prazo ultrapassado` : "");
}
function valor(k, v) {
  if (!v) return "—";
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDia(v) : v;
}
function mudancas(m) {
  return Object.entries(m || {}).map(([k, [de, para]]) => k === "detail" || k === "source" ? `${CAMPOS[k]} alterada` : `${CAMPOS[k] || k}: ${valor(k, de)} → ${valor(k, para)}`).join(" · ");
}

function desenhar() {
  if (!dados) return;
  const agora = agoraSP(), hoje = agora.slice(0, 10), ts = dados.tarefas || [], abertas = ts.filter(aberta);
  const resp = s => dados.responsaveis && dados.responsaveis[s];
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

  $("kAbertas").textContent = abertas.length;
  $("kAtrasadas").textContent = abertas.filter(t => atrasada(t, agora)).length;
  $("kLogo").textContent = abertas.filter(t => t.prazo && !atrasada(t, agora) && t.prazo <= somaDias(hoje, 3)).length;
  $("kRetorno").textContent = abertas.filter(t => t.situacao === "Aguardando retorno").length;
  $("kFeitas").textContent = ts.length - abertas.length;

  // Com o senhor
  const meu = abertas.filter(t => t.secao === dados.meu).sort((a, b) => ordenar(a, b, agora));
  $("nMeu").textContent = resumo(meu, agora);
  const props = dados.propostas || [];
  $("propostasBloco").hidden = !props.length;
  $("propostas").replaceChildren(...props.map(p => {
    const li = no("li", "proposta");
    li.append(no("p", "item-titulo", `Mensagem nº ${p.n} para a ${p.secao}${resp(p.secao) ? " · " + resp(p.secao) : ""}`));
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
  $("hTarefasMeu").hidden = !(props.length || lems.length);
  lista($("meu"), meu, agora, false, "Nada pendente com o senhor.");

  // Últimas atualizações
  const a = dados.atalaia || {}, b = dados.bot || {};
  $("atalaiaSit").textContent = [a.ativo ? "Atalaia ligado" : "Atalaia desligado", b.conectado ? "WhatsApp conectado" : "WhatsApp sem conexão"].join(" · ");
  const feed = $("feed");
  feed.replaceChildren();
  for (const u of dados.atualizacoes || []) {
    const li = no("li", "ev"), idade = Date.now() - Date.parse(u.em), novo = idade >= 0 && idade < 30 * 60000;
    if (novo) li.classList.add("novo");
    li.tabIndex = 0;
    li.addEventListener("click", () => detalhe(u.tid));
    li.addEventListener("keydown", e => { if (e.key === "Enter") detalhe(u.tid); });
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

  // Com as seções
  const grupos = new Map();
  for (const t of abertas) if (t.secao !== dados.meu) { if (!grupos.has(t.secao)) grupos.set(t.secao, []); grupos.get(t.secao).push(t); }
  const nomes = [...grupos.keys()].sort((x, y) => Number(!x.startsWith("P/")) - Number(!y.startsWith("P/")) || ordem.compare(x, y));
  const caixa = $("secoes");
  caixa.replaceChildren();
  let total = 0;
  for (const s of nomes) {
    const lst = grupos.get(s).sort((x, y) => ordenar(x, y, agora)), todos = gruposAbertos.has(s);
    total += lst.length;
    const g = no("section", "grupo"), cab = no("div", "grupo-cab"), h = no("h3", "", s), ol = no("ol", "lista compacta");
    if (resp(s)) h.append(no("span", "", " · " + resp(s)));
    cab.append(h, no("span", "meta", resumo(lst, agora)));
    g.append(cab, ol);
    lista(ol, todos ? lst : lst.slice(0, 4), agora, true);
    if (lst.length > 4) {
      const bt = no("button", "mais", todos ? "Mostrar menos" : "+ " + plural(lst.length - 4, "outra", "outras"));
      bt.addEventListener("click", () => { if (todos) gruposAbertos.delete(s); else gruposAbertos.add(s); desenhar(); });
      g.append(bt);
    }
    caixa.append(g);
  }
  if (!nomes.length) caixa.append(no("p", "vazio", "Nada pendente com as seções."));
  $("nSecoes").textContent = plural(total, "aberta", "abertas");

  $("rodape").textContent = ["Somente leitura", "confere sozinha a cada 1 min 30 s", "retrato de " + quando(dados.gerado_em), a.ultimo ? "último registro do Atalaia " + quando(a.ultimo) : "", acesa ? "tela mantida acesa" : ""].filter(Boolean).join(" · ");
  sinc();
}

function detalhe(id) {
  const t = ((dados && dados.tarefas) || []).find(x => x.id === id);
  if (!t) return;
  const r = dados.responsaveis && dados.responsaveis[t.secao];
  $("dSecao").textContent = t.secao + (r ? " · " + r : "");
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

$("fechar").addEventListener("click", () => $("detalhe").close());
$("detalhe").addEventListener("click", e => { if (e.target === $("detalhe")) $("detalhe").close(); });
$("sair").addEventListener("click", () => { localStorage.removeItem(GUARDA); location.reload(); });
iniciar();
