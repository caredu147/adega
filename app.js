import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, addDoc, updateDoc, deleteDoc, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
const col = collection(db, "wines");

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const fmt = t => esc(t).replace(/^#+\s*(.+)$/gm, "**$1**").replace(/^[*-] /gm, "• ").replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
const lerCfg = k => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const ANO = new Date().getFullYear();
const TIPOS = ["Tinto", "Branco", "Rosé", "Espumante", "Sobremesa", "Fortificado"];
const CORES = { Tinto: "#6B1E3A", Branco: "#C9B458", "Rosé": "#D98A9A", Espumante: "#8FB0C2", Sobremesa: "#B5762A", Fortificado: "#5A3A22" };
const S = { user: null, wines: [], tab: "adega", q: "", erro: "", f: { tipo: "", pais: "", jan: "" }, zoom: "mundo",
  chat: [], rasc: "", ocupado: false, imgs: [], compra: null, compraTxt: "", web: true };
let unsub = null, PAISES = {};

function janela(w) {
  if (!w.guardaDe && !w.guardaAte) return null;
  if (w.guardaDe && ANO < w.guardaDe) return ["cedo", "Ainda cedo"];
  if (w.guardaAte && ANO > w.guardaAte) return ["passou", "Passou do ponto"];
  return ["pronto", "Pronto para beber"];
}

onAuthStateChanged(auth, u => {
  S.user = u; S.erro = "";
  if (unsub) { unsub(); unsub = null; }
  if (u) {
    unsub = onSnapshot(col,
      s => { S.wines = s.docs.map(d => ({ id: d.id, ...d.data() })); S.erro = ""; render(); },
      e => { S.erro = "Sem acesso aos dados (" + e.code + "). Confira as regras do Firestore e os e-mails permitidos."; render(); });
  } else S.wines = [];
  render();
});
document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => { S.tab = b.dataset.t; render(); window.scrollTo(0, 0); });

function render() {
  const el = $("#app");
  if (!S.user) {
    $("#tabs").hidden = true;
    el.innerHTML = `<section class="entrada"><h1>Adega</h1><p>Entre com sua conta Google para abrir a adega do casal.</p><button class="btn" id="login">Entrar com Google</button></section>`;
    $("#login").onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(e => alert("Não foi possível entrar: " + e.code));
    return;
  }
  $("#tabs").hidden = false;
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === S.tab));
  const erro = S.erro ? `<p class="erro">${esc(S.erro)}</p>` : "";
  const t = S.tab;
  if (t === "adega") { el.innerHTML = erro + viewAdega(); bindAdega(); }
  else if (t === "abrir") { el.innerHTML = erro + viewAbrir(); bindAbrir(); }
  else if (t === "comprar") { el.innerHTML = erro + viewComprar(); bindComprar(); }
  else if (t === "painel") { el.innerHTML = erro + `<div class="painel">${painel()}</div>`; bindPainel(); }
  else { el.innerHTML = erro + ajustes(); bindAjustes(); }
}

/* ================= IA (Gemini) ================= */
const MODELO = "gemini-3.5-flash-lite";
const API = "https://generativelanguage.googleapis.com/v1beta/";
const lerJson = t => JSON.parse(t.replace(/```json|```/g, "").trim());

async function gemini({ sistema, contents, json = false, busca = false }) {
  const chave = lerCfg("geminiKey"), modelo = lerCfg("geminiModelo") || MODELO;
  if (!chave) throw new Error("Cole sua chave do Gemini na aba Ajustes primeiro.");
  const corpo = { contents, generationConfig: { temperature: json ? 0.1 : 0.6 } };
  if (json) corpo.generationConfig.responseMimeType = "application/json";
  if (sistema) corpo.systemInstruction = { parts: [{ text: sistema }] };
  if (busca) corpo.tools = [{ google_search: {} }];
  const r = await fetch(`${API}models/${modelo}:generateContent`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": chave }, body: JSON.stringify(corpo)
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || ("erro " + r.status));
  const t = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
  if (!t) throw new Error("A IA não devolveu resposta. Tente de novo.");
  return t;
}

async function reduzir(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

const REGRAS_JANELA = `Janela de guarda: responda SEMPRE com anos inteiros em guardaDe e guardaAte (nunca null), mesmo sendo estimativa. Com safra, baseie-se na safra, no tipo, na uva e na região (ex.: Barolo bom costuma ir de 8 a 25 anos após a safra; tintos de entrada, 1 a 4 anos; brancos leves, 1 a 3 anos). Sem safra (como espumantes não safrados), considere a garrafa fresca no mercado em ${ANO}: guardaDe = ${ANO} e guardaAte = ${ANO} mais a vida útil típica (espumante sem safra, 2 a 4 anos; Champagne sem safra, até 5).`;
const PROMPT_ROTULO = `Você lê rótulos de vinho em fotos. Extraia só o que dá para ver ou deduzir com segurança e responda SOMENTE um JSON com estas chaves:
nome (nome do vinho como no rótulo), produtor (vinícola), pais, regiao (denominação ou região, ex.: Barolo), uva (uvas separadas por vírgula; só se estiverem no rótulo ou forem obrigatórias na denominação), tipo (Tinto, Branco, Rosé, Espumante, Sobremesa ou Fortificado), safra (número do ano, ou null se o rótulo não tiver safra), guardaDe, guardaAte, confianca (alta, media ou baixa).
Use null no que não aparecer, exceto guardaDe e guardaAte. Não invente. País e região podem ser deduzidos da denominação (ex.: Barolo é Itália, Piemonte); escreva pais e regiao em português. ${REGRAS_JANELA}`;

function preencher(f, v) {
  let n = 0;
  for (const k of ["nome", "produtor", "pais", "regiao", "uva", "tipo", "safra", "guardaDe", "guardaAte"]) {
    const val = v[k];
    if (val !== null && val !== undefined && val !== "" && f.elements[k]) {
      if (k === "tipo" && !TIPOS.includes(val)) continue;
      f.elements[k].value = val; n++;
    }
  }
  return n;
}
async function lerRotulo(file, f, msg) {
  msg.textContent = "Lendo o rótulo...";
  try {
    const dados = await reduzir(file);
    const t = await gemini({ json: true, contents: [{ role: "user", parts: [{ inline_data: { mime_type: "image/jpeg", data: dados } }, { text: PROMPT_ROTULO }] }] });
    const v = lerJson(t);
    msg.textContent = preencher(f, v)
      ? `Preenchido (confiança ${v.confianca || "?"}). Confira os campos antes de salvar; a janela de guarda é só estimativa.`
      : "Não consegui ler o rótulo. Tente uma foto mais próxima e com boa luz.";
  } catch (e) { msg.textContent = "Falhou: " + e.message; }
}
async function estimarJanela(f, msg) {
  const v = Object.fromEntries(new FormData(f));
  if (!v.nome.trim()) { msg.textContent = "Preencha o nome do vinho primeiro."; return; }
  msg.textContent = "Estimando a janela...";
  try {
    const txt = `Vinho: ${v.nome}; produtor: ${v.produtor}; país: ${v.pais}; região: ${v.regiao}; uvas: ${v.uva}; tipo: ${v.tipo}; safra: ${v.safra || "sem safra"}.\nResponda SOMENTE um JSON com guardaDe e guardaAte. ${REGRAS_JANELA}`;
    const j = lerJson(await gemini({ json: true, contents: [{ role: "user", parts: [{ text: txt }] }] }));
    preencher(f, { guardaDe: j.guardaDe, guardaAte: j.guardaAte });
    msg.textContent = "Janela estimada. É um palpite: ajuste se souber melhor.";
  } catch (e) { msg.textContent = "Falhou: " + e.message; }
}

function adegaTxt() {
  return S.wines.filter(w => w.qtd > 0).map(w => {
    const j = janela(w), notas = Object.values(w.notas || {}).filter(n => n.nota != null).map(n => n.nota);
    return "- " + [w.nome, w.produtor, w.safra ? "safra " + w.safra : "sem safra", w.tipo, [w.pais, w.regiao].filter(Boolean).join("/"), w.uva,
      w.qtd + " garrafa(s)", (w.guardaDe || w.guardaAte) ? `beber entre ${w.guardaDe || "?"} e ${w.guardaAte || "?"}` : "", j ? j[1] : "", notas.length ? "nota " + notas.join("/") : ""].filter(Boolean).join(" | ");
  }).join("\n");
}

/* ================= Adega ================= */
function viewAdega() {
  return `<h2>Adega</h2><input class="busca" id="q" type="search" placeholder="Buscar por nome, uva, país, produtor" value="${esc(S.q)}"><div id="lista">${lista()}</div><button class="novo" id="novo">Cadastrar vinho</button>`;
}
function lista() {
  const f = norm(S.q);
  const ws = S.wines.filter(w => norm([w.nome, w.produtor, w.pais, w.regiao, w.uva, w.tipo, w.safra].join(" ")).includes(f))
    .sort((a, b) => (a.nome || "").localeCompare(b.nome || ""));
  if (!ws.length) return `<p class="vazio">${S.wines.length ? "Nenhum vinho encontrado." : "A adega está vazia. Toque em Cadastrar vinho para começar."}</p>`;
  return ws.map(w => {
    const j = janela(w), origem = [w.pais, w.regiao, w.uva].filter(Boolean).join(", ");
    return `<article class="linha" data-id="${w.id}" style="--cor:${CORES[w.tipo] || "#888"}">
      <div class="info" data-open><h3>${esc(w.nome)}</h3>
      <p>${esc([w.produtor, w.safra].filter(Boolean).join(", "))}</p>
      ${origem ? `<p class="peq">${esc(origem)}</p>` : ""}
      ${j ? `<span class="sel ${j[0]}">${j[1]}</span>` : ""}</div>
      <div class="qtd"><button data-d="-1" aria-label="Tirar uma garrafa">−</button><b>${w.qtd || 0}</b><button data-d="1" aria-label="Adicionar uma garrafa">+</button></div></article>`;
  }).join("");
}
function bindLista() {
  const achar = el => S.wines.find(w => w.id === el.closest("[data-id]").dataset.id);
  document.querySelectorAll("[data-open]").forEach(el => el.onclick = () => abrirFicha(achar(el)));
  document.querySelectorAll("[data-d]").forEach(b => b.onclick = () => {
    const w = achar(b);
    updateDoc(doc(db, "wines", w.id), { qtd: Math.max(0, (w.qtd || 0) + Number(b.dataset.d)) });
  });
}
function bindAdega() {
  $("#q").oninput = e => { S.q = e.target.value; $("#lista").innerHTML = lista(); bindLista(); };
  $("#novo").onclick = () => abrirForm({});
  bindLista();
}

/* ---------- Ficha do vinho ---------- */
const SYS_HIST = () => `Você é um sommelier contador de histórias. Escreva em português do Brasil, 2 a 4 frases por seção, tom caloroso e preciso. Responda SOMENTE um JSON com as chaves: regiao (história da região ou denominação), vinicola (história do produtor), uva (história da uva), rotulo (algo interessante sobre este vinho ou rótulo específico), curiosidades (lista de 2 a 4 frases curtas).
Só afirme fatos de que tenha segurança. Se não souber algo sobre este produtor ou rótulo específico, deixe a seção como string vazia em vez de inventar. Nunca invente datas, fundadores, prêmios ou pontuações.`;

function abrirFicha(w0) {
  const d = $("#dlg");
  let w = w0;
  const SEC = [["regiao", "A região"], ["vinicola", "A vinícola"], ["uva", "A uva"], ["rotulo", "O vinho e o rótulo"]];
  const pintar = (msg = "") => {
    const j = janela(w), h = w.historia, origem = [w.pais, w.regiao].filter(Boolean).join(", ");
    const notas = Object.values(w.notas || {}).map(n => `<p class="outra"><b>${esc(n.nome)}:</b> ${n.nota ?? "sem nota"}${n.comentario ? ", " + esc(n.comentario) : ""}</p>`).join("");
    const hist = h
      ? SEC.filter(([k]) => h[k]).map(([k, t]) => `<h3>${t}</h3><p class="par">${esc(h[k])}</p>`).join("")
        + (h.curiosidades?.length ? `<h3>Curiosidades</h3><ul>${h.curiosidades.map(c => `<li>${esc(c)}</li>`).join("")}</ul>` : "")
        + `<p class="peq">Texto gerado por IA, pode conter imprecisões. Confira fatos importantes.</p>`
      : `<p class="peq">Ainda sem história para este vinho.</p>`;
    d.innerHTML = `<div class="ficha" style="--cor:${CORES[w.tipo] || "#888"}"><h2>${esc(w.nome)}</h2>
      <p>${esc([w.produtor, w.safra].filter(Boolean).join(", "))}</p>
      <p class="peq">${esc([w.tipo, origem, w.uva].filter(Boolean).join(", "))}</p>
      <p>${w.qtd || 0} garrafa(s)${w.local ? ", " + esc(w.local) : ""}</p>
      ${j ? `<span class="sel ${j[0]}">${j[1]}</span>` : ""}
      ${(w.guardaDe || w.guardaAte) ? `<p class="peq">Beber entre ${w.guardaDe || "?"} e ${w.guardaAte || "?"}</p>` : ""}
      ${notas}<hr><h2>História e curiosidades</h2>${hist}
      <p class="peq" id="hMsg">${esc(msg)}</p>
      <button class="btn sec" type="button" id="hGerar">${h ? "Gerar de novo" : "Contar a história"}</button>
      <button class="btn" type="button" id="ed">Editar vinho</button>
      <button class="btn sec" type="button" id="x">Fechar</button></div>`;
    $("#x").onclick = () => d.close();
    $("#ed").onclick = () => { d.close(); abrirForm(w); };
    $("#hGerar").onclick = async () => {
      $("#hMsg").textContent = "Escrevendo a história...";
      try {
        const desc = `${w.nome}; produtor: ${w.produtor || "?"}; ${w.safra || "sem safra"}; ${w.tipo || ""}; ${w.pais || ""} ${w.regiao || ""}; uvas: ${w.uva || "?"}`;
        const r = lerJson(await gemini({ sistema: SYS_HIST(), json: true, contents: [{ role: "user", parts: [{ text: desc }] }] }));
        const hh = { regiao: String(r.regiao || ""), vinicola: String(r.vinicola || ""), uva: String(r.uva || ""), rotulo: String(r.rotulo || ""),
          curiosidades: (Array.isArray(r.curiosidades) ? r.curiosidades : []).map(String).slice(0, 5), ano: ANO };
        await updateDoc(doc(db, "wines", w.id), { historia: hh });
        w = { ...w, historia: hh }; pintar();
      } catch (e) { $("#hMsg").textContent = "Falhou: " + e.message; }
    };
  };
  pintar();
  d.showModal();
}

/* ---------- Formulário ---------- */
function abrirForm(w) {
  const d = $("#dlg"), uid = S.user.uid, minha = w.notas?.[uid] || {};
  const c = (n, l, t = "text", extra = "") => `<label>${l}<input name="${n}" type="${t}" ${extra} value="${esc(n === "nota" ? minha.nota : w[n])}"></label>`;
  const outros = Object.entries(w.notas || {}).filter(([u]) => u !== uid)
    .map(([, n]) => `<p class="outra"><b>${esc(n.nome)}:</b> ${n.nota ?? "sem nota"} ${esc(n.comentario)}</p>`).join("");
  d.innerHTML = `<form id="f"><h2>${w.id ? "Editar vinho" : "Novo vinho"}</h2>
    <div class="foto"><button class="btn sec" type="button" id="foto">Preencher com foto do rótulo</button><input type="file" id="arq" accept="image/*" hidden><p class="peq" id="fotoMsg"></p></div>
    ${c("nome", "Nome do vinho", "text", "required")}${c("produtor", "Vinícola / produtor")}
    <div class="duo">${c("pais", "País")}${c("regiao", "Região")}</div>
    ${c("uva", "Uvas")}
    <div class="duo"><label>Tipo<select name="tipo">${TIPOS.map(t => `<option ${w.tipo === t ? "selected" : ""}>${t}</option>`).join("")}</select></label>${c("safra", "Safra (ano, vazio se não tem)", "number", 'inputmode="numeric"')}</div>
    ${c("qtd", "Garrafas", "number", 'min="0" inputmode="numeric"')}
    <div class="duo">${c("guardaDe", "Beber a partir de (ano)", "number")}${c("guardaAte", "Beber até (ano)", "number")}</div>
    <button class="btn sec" type="button" id="est">Estimar janela com IA</button>
    ${c("local", "Onde está na adega")}
    <hr><h3>Minha avaliação</h3>
    ${c("nota", "Minha nota (0 a 100)", "number", 'min="0" max="100"')}
    <label>Meu comentário<textarea name="comentario" rows="3">${esc(minha.comentario)}</textarea></label>
    ${outros}
    <button class="btn" type="submit">Salvar</button>
    <button class="btn sec" type="button" id="fechar">Cancelar</button>
    ${w.id ? `<button class="btn perigo" type="button" id="apagar">Apagar vinho</button>` : ""}</form>`;
  $("#fechar").onclick = () => d.close();
  $("#foto").onclick = () => $("#arq").click();
  $("#arq").onchange = e => { const a = e.target.files[0]; if (a) lerRotulo(a, $("#f"), $("#fotoMsg")); e.target.value = ""; };
  $("#est").onclick = () => estimarJanela($("#f"), $("#fotoMsg"));
  if (w.id) $("#apagar").onclick = async () => { if (confirm("Apagar este vinho da adega?")) { await deleteDoc(doc(db, "wines", w.id)); d.close(); } };
  $("#f").onsubmit = async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    const num = k => v[k] === "" ? null : Number(v[k]);
    const data = { nome: v.nome.trim(), produtor: v.produtor.trim(), pais: v.pais.trim(), regiao: v.regiao.trim(), uva: v.uva.trim(), tipo: v.tipo,
      safra: num("safra"), qtd: num("qtd") ?? 0, guardaDe: num("guardaDe"), guardaAte: num("guardaAte"), local: v.local.trim() };
    const nota = v.nota === "" && !v.comentario.trim() ? null
      : { nome: (S.user.displayName || "").split(" ")[0] || "Eu", nota: num("nota"), comentario: v.comentario.trim() };
    try {
      if (w.id) { const up = { ...data }; if (nota) up["notas." + uid] = nota; await updateDoc(doc(db, "wines", w.id), up); }
      else await addDoc(col, { ...data, notas: nota ? { [uid]: nota } : {}, criado: serverTimestamp() });
      d.close();
    } catch (err) { alert("Não foi possível salvar: " + err.code); }
  };
  d.showModal();
}

/* ================= O que abrir ================= */
const sysAbrir = () => `Você é o sommelier pessoal de um casal, em ${ANO}. Ajude a escolher qual vinho abrir, usando APENAS os vinhos da adega listada abaixo (cite o nome exato). Considere: o prato ou ocasião, o gosto de quem vai beber, a safra e a janela de guarda de cada vinho. Priorize vinhos que já estão no auge ou passando do ponto, e vinhos mais velhos que estão na janela certa, antes dos que ainda estão cedo. Não sugira vinho marcado como "Ainda cedo" a menos que não haja alternativa, e avise.
Se o pedido for vago (por exemplo, sem prato ou ocasião), faça no máximo 2 perguntas curtas antes de sugerir. Quando sugerir, dê até 3 opções, cada uma com uma razão curta (harmonização, momento de beber). Seja sincero: se nada da adega combina bem, diga isso e diga o que seria ideal. Responda em português do Brasil, de forma curta.
ADEGA:\n${adegaTxt() || "(vazia)"}`;

function viewAbrir() {
  const msgs = S.chat.map(x => `<div class="msg ${x.r}">${fmt(x.t)}</div>`).join("");
  const chips = S.chat.length ? "" : `<div>${["Vou comer pizza margherita", "Vou receber uma visita", "Quero abrir um vinho sem comida"].map(t => `<button class="chip" data-s="${esc(t)}">${t}</button>`).join("")}</div>`;
  return `<h2>O que abrir</h2><p class="peq">Conte a ocasião, o prato ou quem vem. Eu escolho entre os vinhos que vocês têm.</p>${chips}
    <div id="chat">${msgs}${S.ocupado ? '<div class="msg model">Pensando...</div>' : ""}</div>
    <label>Sua mensagem<textarea id="msg" rows="2">${esc(S.rasc)}</textarea></label>
    <button class="btn" id="enviar" ${S.ocupado ? "disabled" : ""}>Enviar</button>
    ${S.chat.length ? '<button class="btn sec" id="nova">Nova conversa</button>' : ""}`;
}
async function enviarAbrir(texto) {
  S.chat.push({ r: "user", t: texto }); S.rasc = ""; S.ocupado = true; render();
  try {
    const contents = S.chat.filter(m => m.r !== "erro").map(m => ({ role: m.r === "user" ? "user" : "model", parts: [{ text: m.t }] }));
    S.chat.push({ r: "model", t: await gemini({ sistema: sysAbrir(), contents }) });
  } catch (e) { S.chat.push({ r: "erro", t: "Falhou: " + e.message }); }
  S.ocupado = false; render();
}
function bindAbrir() {
  document.querySelectorAll("[data-s]").forEach(b => b.onclick = () => enviarAbrir(b.dataset.s));
  $("#msg").oninput = e => S.rasc = e.target.value;
  $("#enviar").onclick = () => { const t = $("#msg").value.trim(); if (t) enviarAbrir(t); };
  if ($("#nova")) $("#nova").onclick = () => { S.chat = []; render(); };
  $("#chat").lastElementChild?.scrollIntoView({ block: "nearest" });
}

/* ================= Comprar ================= */
const sysCompra = () => `Você é um consultor de vinhos extremamente sincero, sem medo de desagradar. Estamos em ${ANO}, no Brasil (preços em reais). O usuário envia foto(s) ou print(s) de uma oferta de compra. Analise:
1) Identificação: produtor, nome, safra, região, uva. Diga o que leu na imagem e o que está deduzindo. Se não der para identificar, diga e peça uma foto melhor.
2) Preço: o preço por garrafa da oferta (se há desconto, o preço original e o desconto real). Compare com a faixa de preço típica deste vinho no mercado brasileiro. Diga se a faixa vem de pesquisa ou é estimativa sua, e seu nível de confiança.
3) Qualidade: reputação do produtor e da região, qualidade da safra, estilo. Cite pontuações de críticos só se tiver segurança; nunca invente.
4) Custo-benefício frente a alternativas na mesma faixa de preço.
5) Potencial de guarda e quando beber.
6) Na adega do usuário: já tem algo parecido? Falta esse estilo? (adega abaixo)
7) Alertas: promoção enganosa, safra velha ou jovem demais, risco de armazenamento, preço inflado, etc.
8) Uma história ou curiosidade curta, se houver algo interessante.
Formato: a PRIMEIRA linha deve ser exatamente "VEREDITO: Comprar", "VEREDITO: Talvez" ou "VEREDITO: Não comprar", seguido de " - " e uma frase. Depois, seções curtas com títulos em **negrito** (Identificação, Preço, Qualidade, Custo-benefício, Guarda, Na sua adega, Alertas, História) e o preço máximo que valeria pagar. Seja direto, não bajule e não suavize se for má compra. Onde não tiver certeza, diga "não tenho certeza".
ADEGA ATUAL:\n${adegaTxt() || "(vazia)"}`;

function viewComprar() {
  const mini = S.imgs.map(b => `<img src="data:image/jpeg;base64,${b}" alt="Foto da oferta">`).join("");
  return `<h2>Comprar</h2><p class="peq">Envie foto ou print da oferta, com rótulo e preço aparecendo (até 3 imagens).</p>
    <button class="btn sec" id="cFoto" ${S.imgs.length >= 3 ? "disabled" : ""}>Escolher foto ou print</button><input type="file" id="cArq" accept="image/*" multiple hidden>
    ${mini ? `<div class="mini">${mini}</div><button class="chip" id="cLimpar">Remover imagens</button>` : ""}
    <label>Detalhes (opcional)<textarea id="cTxt" rows="2" placeholder="Ex.: preço por garrafa, loja, quantas garrafas">${esc(S.compraTxt)}</textarea></label>
    <label class="chk"><input type="checkbox" id="cWeb" ${S.web ? "checked" : ""}> Pesquisar o preço na web (usa a cota de busca do Gemini)</label>
    <button class="btn" id="cAnalisar" ${S.ocupado || !S.imgs.length ? "disabled" : ""}>Analisar compra</button>
    <div id="res">${resultadoCompra()}</div>`;
}
function resultadoCompra() {
  const c = S.compra;
  if (S.ocupado) return `<p class="peq">Analisando, pode levar alguns segundos...</p>`;
  if (!c) return "";
  if (c.erro) return `<p class="erro">Falhou: ${esc(c.erro)}</p>`;
  const linhas = c.t.trim().split("\n"), m = /^[*#\s]*VEREDITO:\s*(.+)$/i.exec(linhas[0]);
  let cab = "", corpo = c.t;
  if (m) {
    const txt = m[1].replace(/\*+/g, "").trim(), cls = /^n[aã]o/i.test(txt) ? "nao" : /^talvez/i.test(txt) ? "talvez" : "sim";
    cab = `<div class="veredito ${cls}">${esc(txt)}</div>`; corpo = linhas.slice(1).join("\n");
  }
  return cab + `<div class="texto">${fmt(corpo)}</div>`
    + (c.semWeb ? `<p class="peq">Sem pesquisa na web: os preços de mercado são estimativas da IA.</p>` : "")
    + `<p class="peq">Análise gerada por IA. Confira o preço em mais de uma loja antes de comprar.</p>`;
}
async function analisarCompra() {
  S.ocupado = true; S.compra = null; render();
  const contents = [{ role: "user", parts: [...S.imgs.map(b => ({ inline_data: { mime_type: "image/jpeg", data: b } })),
    { text: "Analise esta oferta de compra." + (S.compraTxt ? "\nDetalhes do usuário: " + S.compraTxt : "") }] }];
  try {
    let t, semWeb = false;
    try { t = await gemini({ sistema: sysCompra(), contents, busca: S.web }); }
    catch (e) { if (!S.web) throw e; semWeb = true; t = await gemini({ sistema: sysCompra(), contents }); }
    S.compra = { t, semWeb };
  } catch (e) { S.compra = { erro: e.message }; }
  S.ocupado = false; render();
}
function bindComprar() {
  $("#cFoto").onclick = () => $("#cArq").click();
  $("#cArq").onchange = async e => {
    for (const f of [...e.target.files].slice(0, 3 - S.imgs.length)) { try { S.imgs.push(await reduzir(f)); } catch {} }
    e.target.value = ""; S.compra = null; render();
  };
  if ($("#cLimpar")) $("#cLimpar").onclick = () => { S.imgs = []; S.compra = null; render(); };
  $("#cTxt").oninput = e => S.compraTxt = e.target.value;
  $("#cWeb").onchange = e => S.web = e.target.checked;
  $("#cAnalisar").onclick = analisarCompra;
}

/* ================= Painel ================= */
const PT_EN = { italia: "Italy", franca: "France", espanha: "Spain", portugal: "Portugal", argentina: "Argentina", chile: "Chile", brasil: "Brazil", uruguai: "Uruguay",
  "estados unidos": "United States of America", eua: "United States of America", usa: "United States of America", alemanha: "Germany", austria: "Austria",
  "africa do sul": "South Africa", australia: "Australia", "nova zelandia": "New Zealand", grecia: "Greece", hungria: "Hungary", libano: "Lebanon", georgia: "Georgia",
  suica: "Switzerland", romenia: "Romania", croacia: "Croatia", eslovenia: "Slovenia", bulgaria: "Bulgaria", moldavia: "Moldova", canada: "Canada", mexico: "Mexico",
  peru: "Peru", bolivia: "Bolivia", china: "China", japao: "Japan", israel: "Israel", turquia: "Turkey", inglaterra: "United Kingdom", "reino unido": "United Kingdom",
  marrocos: "Morocco", india: "India", luxemburgo: "Luxembourg", "republica tcheca": "Czechia", tchequia: "Czechia", eslovaquia: "Slovakia", servia: "Serbia",
  "macedonia do norte": "North Macedonia", armenia: "Armenia", chipre: "Cyprus", tunisia: "Tunisia", russia: "Russia", ucrania: "Ukraine", belgica: "Belgium",
  holanda: "Netherlands", "paises baixos": "Netherlands", polonia: "Poland", dinamarca: "Denmark", suecia: "Sweden", albania: "Albania", argelia: "Algeria" };
const ZOOMS = { mundo: ["Mundo", "0 6 360 142"], europa: ["Europa", "165 15 65 45"], americas: ["Américas", "40 30 120 118"] };
let MAPA = null;

function caminho(g) {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  return polys.map(p => p.map(r => "M" + r.map(([x, y]) => (x + 180).toFixed(1) + " " + (90 - y).toFixed(1)).join("L") + "Z").join("")).join("");
}
async function carregarMapa() {
  if (MAPA) return MAPA;
  const [topo, tj] = await Promise.all([
    fetch("https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json").then(r => r.json()),
    import("https://cdn.jsdelivr.net/npm/topojson-client@3.1.0/+esm")
  ]);
  MAPA = tj.feature(topo, topo.objects.countries).features.filter(f => f.id !== "010").map(f => ({ nome: f.properties.name, d: caminho(f.geometry) }));
  return MAPA;
}
async function desenharMapa() {
  if (!$("#mapa")) return;
  try {
    const m = await carregarMapa(), box = $("#mapa");
    if (!box) return;
    const idx = new Map(m.map(c => [norm(c.nome), c.nome])), qt = {}, pt = {}, sem = [];
    for (const [p, n] of Object.entries(PAISES)) {
      const en = PT_EN[norm(p)] || idx.get(norm(p));
      if (!en) { sem.push(p); continue; }
      qt[en] = (qt[en] || 0) + n; pt[en] = pt[en] || p;
    }
    const max = Math.max(1, ...Object.values(qt));
    box.innerHTML = `<svg viewBox="${ZOOMS[S.zoom][1]}" role="img" aria-label="Mapa dos países da adega">${m.map(c => {
      const n = qt[c.nome];
      return `<path d="${c.d}" fill-rule="evenodd"${n ? ` class="tem" data-n="${n}" data-p="${esc(pt[c.nome])}" style="--o:${(0.3 + 0.7 * n / max).toFixed(2)}"` : ""}/>`;
    }).join("")}</svg>`;
    box.querySelectorAll("path.tem").forEach(p => p.onclick = () => { $("#mapaInfo").textContent = `${p.dataset.p}: ${p.dataset.n} garrafa(s)`; });
    if (sem.length) $("#mapaInfo").textContent = "Países que não consegui localizar no mapa: " + sem.join(", ");
  } catch { const b = $("#mapa"); if (b) b.textContent = "Não foi possível carregar o mapa agora (precisa de internet na primeira vez)."; }
}

function painel() {
  const todos = S.wines.filter(w => w.qtd > 0), f = S.f;
  const vals = k => [...new Set(todos.map(w => w[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const sel = (k, l, ops) => `<label>${l}<select data-f="${k}"><option value="">Todos</option>${ops.map(([v, t]) => `<option value="${esc(v)}" ${f[k] === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
  const filtros = `<div class="filtros">${sel("tipo", "Tipo", vals("tipo").map(v => [v, v]))}${sel("pais", "País", vals("pais").map(v => [v, v]))}${sel("jan", "Momento", [["pronto", "Prontas"], ["cedo", "Ainda cedo"], ["passou", "Passaram do ponto"]])}</div>`
    + ((f.tipo || f.pais || f.jan) ? `<button class="chip" id="limpaF">Limpar filtros</button>` : "");
  const W = todos.filter(w => (!f.tipo || w.tipo === f.tipo) && (!f.pais || w.pais === f.pais) && (!f.jan || janela(w)?.[0] === f.jan));
  const tot = W.reduce((a, w) => a + w.qtd, 0);
  if (!todos.length) return `<h2>Painel</h2><p class="vazio">Cadastre vinhos na aba Adega para ver o painel.</p>`;
  if (!tot) return `<h2>Painel</h2>${filtros}<p class="vazio">Nenhum vinho com esses filtros.</p>`;
  const por = fn => { const m = {}; W.forEach(w => { const k = fn(w) || "Sem dado"; m[k] = (m[k] || 0) + w.qtd; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  PAISES = Object.fromEntries(por(w => w.pais).filter(([k]) => k !== "Sem dado"));
  const barras = (t, e) => { const max = e[0][1]; return `<section><h3>${t}</h3>${e.slice(0, 8).map(([k, n]) => `<div class="barra"><span>${esc(k)}</span><div><i style="width:${n / max * 100}%"></i></div><b>${n}</b></div>`).join("")}</section>`; };
  const pontos = W.flatMap(w => Array(w.qtd).fill(CORES[w.tipo] || "#888")).slice(0, 400).map(c => `<i class="pt" style="--cor:${c}"></i>`).join("");
  const leg = por(w => w.tipo).map(([t, n]) => `<span><i style="--cor:${CORES[t] || "#888"}"></i>${esc(t)} ${n}</span>`).join("");
  const jan = { pronto: 0, cedo: 0, passou: 0 };
  W.forEach(w => { const j = janela(w); if (j) jan[j[0]] += w.qtd; });
  const logo = W.filter(w => janela(w)?.[0] === "pronto" && w.guardaAte).sort((a, b) => a.guardaAte - b.guardaAte).slice(0, 5);
  const zoom = Object.entries(ZOOMS).map(([k, [t]]) => `<button class="chip ${S.zoom === k ? "on" : ""}" data-z="${k}">${t}</button>`).join("");
  return `<h2>Painel</h2>${filtros}
    <div class="total">${tot}</div><p>garrafas em ${W.length} rótulos</p>
    <div class="pontos">${pontos}</div><div class="leg">${leg}</div>
    <section><h3>Países</h3><div class="mapa" id="mapa">Carregando mapa...</div><div>${zoom}</div><p class="peq" id="mapaInfo">Toque em um país colorido. Quanto mais escuro, mais garrafas.</p></section>
    <section><h3>Momento de beber</h3><div class="janela"><div><b>${jan.pronto}</b>prontas</div><div><b>${jan.cedo}</b>ainda cedo</div><div><b>${jan.passou}</b>passaram do ponto</div></div></section>
    ${logo.length ? `<section><h3>Beber primeiro</h3>${logo.map(w => `<p>${esc(w.nome)} ${w.safra || ""}, até ${w.guardaAte}</p>`).join("")}</section>` : ""}
    ${barras("Por país", por(w => w.pais))}${barras("Por uva", por(w => w.uva))}${barras("Por vinícola", por(w => w.produtor))}
    ${barras("Por década de safra", por(w => w.safra ? Math.floor(w.safra / 10) * 10 + "s" : "Sem safra"))}`;
}
function bindPainel() {
  document.querySelectorAll("[data-f]").forEach(s => s.onchange = () => { S.f[s.dataset.f] = s.value; render(); });
  if ($("#limpaF")) $("#limpaF").onclick = () => { S.f = { tipo: "", pais: "", jan: "" }; render(); };
  document.querySelectorAll("[data-z]").forEach(b => b.onclick = () => { S.zoom = b.dataset.z; render(); });
  desenharMapa();
}

/* ================= Ajustes ================= */
function ajustes() {
  return `<h2>Ajustes</h2>
    <label>Chave do Gemini (fica salva só neste aparelho)<input id="chave" type="password" autocomplete="off" value="${esc(lerCfg("geminiKey"))}"></label>
    <label>Modelo do Gemini<input id="modelo" type="text" value="${esc(lerCfg("geminiModelo") || MODELO)}"></label>
    <button class="btn" id="salvaChave">Salvar</button>
    <button class="btn sec" id="listaMod">Ver modelos disponíveis</button>
    <div id="mods" class="peq"></div><hr>
    <button class="btn sec" id="exp">Exportar backup (JSON)</button>
    <button class="btn sec" id="sair">Sair da conta</button>
    <p class="peq" style="margin-top:14px">Conectado como ${esc(S.user.email)}</p>`;
}
function bindAjustes() {
  $("#salvaChave").onclick = () => {
    try { localStorage.setItem("geminiKey", $("#chave").value.trim()); localStorage.setItem("geminiModelo", $("#modelo").value.trim()); alert("Salvo neste aparelho."); }
    catch { alert("Não foi possível salvar neste navegador."); }
  };
  $("#listaMod").onclick = async () => {
    const chave = $("#chave").value.trim(), box = $("#mods");
    if (!chave) { box.textContent = "Cole a chave primeiro."; return; }
    box.textContent = "Consultando...";
    try {
      const r = await fetch(API + "models?pageSize=200", { headers: { "x-goog-api-key": chave } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error?.message || r.status);
      const nomes = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent") && /flash/.test(m.name)).map(m => m.name.replace("models/", ""));
      box.innerHTML = nomes.length ? "Toque para usar:<br>" + nomes.map(n => `<button class="chip" data-m="${esc(n)}">${esc(n)}</button>`).join("") : "Nenhum modelo Flash encontrado.";
      box.querySelectorAll(".chip").forEach(b => b.onclick = () => { $("#modelo").value = b.dataset.m; });
    } catch (e) { box.textContent = "Falhou: " + e.message; }
  };
  $("#sair").onclick = () => signOut(auth);
  $("#exp").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(S.wines, null, 2)], { type: "application/json" }));
    a.download = "adega-backup-" + new Date().toISOString().slice(0, 10) + ".json"; a.click();
  };
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
