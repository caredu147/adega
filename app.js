import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, addDoc, updateDoc, deleteDoc, writeBatch, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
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
const nk = s => norm(s).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const chaveProd = s => nk(s).replace(/\b(bodegas?|vinicolas?|vinhos|vinos|winery|wines|cantina|cantine|domaine|tenuta|casa)\b/g, " ").replace(/\s+/g, " ").trim();
const kp = p => PT_EN[norm(p)] || norm(p);
function maisComum(lista) {
  const n = {}; lista.forEach(x => n[x] = (n[x] || 0) + 1);
  return Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0];
}
const canonProd = p => { const k = chaveProd(p); if (!k) return p; return maisComum(S.wines.filter(w => w.produtor && chaveProd(w.produtor) === k).map(w => w.produtor)) || p; };
const canonPais = p => { const k = kp(p); if (!k) return p; return maisComum(S.wines.filter(w => w.pais && kp(w.pais) === k).map(w => w.pais)) || p; };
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
function extrairJson(t) { t = t.replace(/```json|```/g, ""); const a = t.search(/[\[{]/); const f = t[a] === "[" ? "]" : "}"; return JSON.parse(t.slice(a, t.lastIndexOf(f) + 1)); }

async function gemini({ sistema, contents, json = false, busca = false, temp }) {
  const chave = lerCfg("geminiKey"), modelo = lerCfg("geminiModelo") || MODELO;
  if (!chave) throw new Error("Cole sua chave do Gemini na aba Ajustes primeiro.");
  const corpo = { contents, generationConfig: { temperature: temp ?? (json ? 0.1 : 0.6) } };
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

const REGRAS_JANELA = `Janela de guarda: responda SEMPRE com anos inteiros em guardaDe e guardaAte (nunca null), mesmo sendo estimativa. Com safra, baseie-se na safra, no tipo, na uva e na região (ex.: Barolo bom costuma ir de 8 a 25 anos após a safra; tintos de entrada, 1 a 4 anos; brancos leves, 1 a 3 anos). Sem safra (como espumantes não safrados), considere a garrafa fresca no mercado em ${ANO}: guardaDe = ${ANO} e guardaAte = ${ANO} mais a vida útil típica (espumante sem safra, 2 a 4 anos; Champagne sem safra, até 5). Se, pela safra e pelo tipo, o vinho já passou do ponto, devolva anos que já passaram; não estenda a janela só para ela parecer atual.`;
const PROMPT_ROTULO = `Você lê rótulos de vinho em fotos. Extraia só o que dá para ver ou deduzir com segurança e responda SOMENTE um JSON com estas chaves:
nome (nome do vinho como no rótulo), produtor (vinícola), pais, regiao (denominação ou região, ex.: Barolo), uva (uvas separadas por vírgula; só se estiverem no rótulo ou forem obrigatórias na denominação), tipo (Tinto, Branco, Rosé, Espumante, Sobremesa ou Fortificado), safra (número do ano, ou null se o rótulo não tiver safra), guardaDe, guardaAte, confianca (alta, media ou baixa).
Use null no que não aparecer, exceto guardaDe e guardaAte. Não invente. País e região podem ser deduzidos da denominação (ex.: Barolo é Itália, Piemonte); escreva pais e regiao em português. ${REGRAS_JANELA}`;

function preencher(f, v) {
  let n = 0;
  if (v.produtor) v.produtor = canonProd(v.produtor);
  if (v.pais) v.pais = canonPais(v.pais);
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

const tier = w => { const j = janela(w); return !j ? 3 : j[0] === "passou" ? 0 : j[0] === "pronto" ? 1 : 2; };
const ordemVenc = (a, b) => tier(a) - tier(b) || (a.guardaAte ?? 9999) - (b.guardaAte ?? 9999) || (a.guardaDe ?? 9999) - (b.guardaDe ?? 9999) || (a.nome || "").localeCompare(b.nome || "");
function adegaTxt(ordenar = false) {
  const ws = S.wines.filter(w => w.qtd > 0);
  if (ordenar) ws.sort(ordemVenc);
  return ws.map((w, i) => {
    const j = janela(w), notas = Object.values(w.notas || {}).filter(n => n.nota != null).map(n => n.nota);
    const dif = w.guardaAte ? w.guardaAte - ANO : null;
    const venc = !j ? "sem janela definida"
      : j[0] === "passou" ? `PASSOU DO PONTO há ${-dif} ano(s)`
      : j[0] === "pronto" ? (dif === null ? "PRONTO" : dif === 0 ? "PRONTO, último ano da janela" : `PRONTO, restam ${dif} ano(s) de janela`)
      : `AINDA CEDO, janela começa em ${w.guardaDe}`;
    return "- " + [ordenar ? `[#${i + 1}]` : "", w.nome, w.produtor, w.safra ? "safra " + w.safra : "sem safra", w.tipo, [w.pais, w.regiao].filter(Boolean).join("/"), w.uva,
      w.qtd + " garrafa(s)", (w.guardaDe || w.guardaAte) ? `beber entre ${w.guardaDe || "?"} e ${w.guardaAte || "?"}` : "", venc, notas.length ? "nota " + notas.join("/") : ""].filter(Boolean).join(" | ");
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
  if (!d.open) d.showModal();
}

/* ---------- Formulário ---------- */
function achaDuplicado(d) {
  const pk = chaveProd(d.produtor), nm = nk(d.nome);
  return S.wines.find(x => {
    if ((x.safra ?? null) !== (d.safra ?? null)) return false;
    const xn = nk(x.nome); if (!xn || !nm) return false;
    const curto = Math.min(xn.length, nm.length) >= 6;
    const mesmoNome = xn === nm || (curto && (xn.includes(nm) || nm.includes(xn)));
    const mesmoProd = !pk || !x.produtor || chaveProd(x.produtor) === pk;
    return mesmoNome && mesmoProd;
  });
}
function abrirForm(w) {
  const d = $("#dlg"), uid = S.user.uid, minha = w.notas?.[uid] || {};
  const c = (n, l, t = "text", extra = "") => `<label>${l}<input name="${n}" type="${t}" ${extra} value="${esc(n === "nota" ? minha.nota : (n === "qtd" && !w.id && w.qtd == null) ? 1 : w[n])}"></label>`;
  const dl = (id, k) => `<datalist id="${id}">${[...new Set(S.wines.map(x => x[k]).filter(Boolean))].sort().map(v => `<option value="${esc(v)}">`).join("")}</datalist>`;
  const outros = Object.entries(w.notas || {}).filter(([u]) => u !== uid)
    .map(([, n]) => `<p class="outra"><b>${esc(n.nome)}:</b> ${n.nota ?? "sem nota"} ${esc(n.comentario)}</p>`).join("");
  d.innerHTML = `<form id="f"><h2>${w.id ? "Editar vinho" : "Novo vinho"}</h2>
    <div class="foto"><button class="btn sec" type="button" id="foto">Preencher com foto do rótulo</button><input type="file" id="arq" accept="image/*" hidden><p class="peq" id="fotoMsg"></p></div>
    ${c("nome", "Nome do vinho", "text", "required")}${c("produtor", "Vinícola / produtor", "text", 'list="dl-produtor"')}
    <div class="duo">${c("pais", "País", "text", 'list="dl-pais"')}${c("regiao", "Região", "text", 'list="dl-regiao"')}</div>
    ${c("uva", "Uvas", "text", 'list="dl-uva"')}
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
    ${w.id ? `<button class="btn perigo" type="button" id="apagar">Apagar vinho</button>` : ""}${dl("dl-produtor", "produtor")}${dl("dl-pais", "pais")}${dl("dl-regiao", "regiao")}${dl("dl-uva", "uva")}</form>`;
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
    data.produtor = canonProd(data.produtor); data.pais = canonPais(data.pais);
    const mudouJanela = data.guardaDe !== (w.guardaDe ?? null) || data.guardaAte !== (w.guardaAte ?? null);
    if (!w.id || mudouJanela) data.janelaSafra = data.safra ?? null;
    const gravar = async () => {
      try {
        if (w.id) { const up = { ...data }; if (nota) up["notas." + uid] = nota; await updateDoc(doc(db, "wines", w.id), up); }
        else await addDoc(col, { ...data, notas: nota ? { [uid]: nota } : {}, criado: serverTimestamp() });
        d.close();
      } catch (err) { alert("Não foi possível salvar: " + (err.code || err.message)); }
    };
    const dup = !w.id && achaDuplicado(data);
    if (!dup) return gravar();
    const q = data.qtd || 1;
    d.innerHTML = `<div><h2>Esse vinho já está na adega</h2><p><b>${esc(dup.nome)}</b>${dup.safra ? ", " + dup.safra : ""}</p><p class="peq">${esc(dup.produtor)}</p><p style="margin-top:8px">Hoje: ${dup.qtd || 0} garrafa(s).</p>
      <button class="btn" id="somar">Somar ${q} garrafa(s) ao existente</button>
      <button class="btn sec" id="novo2">Cadastrar como vinho novo</button>
      <button class="btn sec" id="volta">Voltar ao formulário</button></div>`;
    $("#somar").onclick = async () => {
      const up = { qtd: (dup.qtd || 0) + q }; if (nota) up["notas." + uid] = nota;
      try { await updateDoc(doc(db, "wines", dup.id), up); d.close(); } catch (err) { alert("Não foi possível somar: " + (err.code || err.message)); }
    };
    $("#novo2").onclick = gravar;
    $("#volta").onclick = () => abrirForm({ ...data, notas: nota ? { [uid]: nota } : {} });
  };
  if (!d.open) d.showModal();
}

/* ================= O que abrir ================= */
const sysAbrir = () => `Você é o sommelier pessoal de um casal, em ${ANO}. Ajude a escolher qual vinho abrir, usando APENAS os vinhos da adega listada abaixo (cite o nome exato).

COMO DECIDIR (nesta ordem, sem pular etapas):
1. O pedido manda. O vinho precisa atender ao que a pessoa pediu: prato, ocasião, convidado, estilo ou nível. Se ela pedir um "super vinho", só entram vinhos de nível alto; se pedir um prato, só os que harmonizam de fato. Elimine os que não atendem.
2. O vencimento desempata. Entre os que atendem, escolha pela ordem de prioridade da lista, em que [#1] é o mais prioritário: primeiro os que PASSARAM DO PONTO (o mais atrasado primeiro), depois os PRONTOS, do mais perto do fim da janela para o mais longe, e por último os AINDA CEDO (os de janela mais curta antes; os que aguentam mais tempo ficam por último).
3. Dê até 3 opções, nessa ordem de prioridade: a primeira é o vinho de menor número [#] que atende ao pedido. Se existir um vinho de prioridade pior que combine claramente melhor, você pode acrescentá-lo no final como "Opção extra", dizendo por quê, sem tirar o lugar das opções que seguem a prioridade.
4. Se o pedido for genérico (por exemplo "quais os mais urgentes" ou "o que abrir logo", sem prato), apresente simplesmente os de menor número da lista, começando pelos que passaram do ponto.
5. Vinho que passou do ponto não deve ser descartado: recomende abrir logo e avise que pode estar em declínio (conferir cor e aroma ao abrir). Se um vinho que passou do ponto não atende ao pedido, diga em uma frase por que foi pulado.
6. Vinho AINDA CEDO só entra se nenhum outro atender, e avise.
Se o pedido for vago demais para decidir (sem prato, ocasião ou estilo), faça no máximo 2 perguntas curtas antes, a menos que a pessoa peça apenas os mais urgentes. Em cada opção, diga em uma linha por que combina e a situação da janela (ex.: "passou do ponto há 1 ano", "restam 2 anos"). Seja sincero: se nada combina, diga isso e o que seria ideal. Responda em português do Brasil, de forma curta.
ADEGA (do mais prioritário ao menos prioritário):\n${adegaTxt(true) || "(vazia)"}`;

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
const ZOOMS = { mundo: ["Mundo", "0 6 360 142"], europa: ["Europa", "165 15 65 45"], namerica: ["América do Norte", "10 15 120 70"], samerica: ["América do Sul", "92 74 62 74"],
  africa: ["África", "158 50 80 78"], asia: ["Ásia", "200 25 135 80"], oceania: ["Oceania", "285 90 75 55"] };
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
      return `<path d="${c.d}" fill-rule="evenodd"${n ? ` class="tem${S.f.pais === kp(pt[c.nome]) ? " sel" : ""}" data-p="${esc(pt[c.nome])}" style="--o:${(0.3 + 0.7 * n / max).toFixed(2)}"><title>${esc(pt[c.nome])}: ${n}</title></path>` : "/>"}`;
    }).join("")}</svg>`;
    box.querySelectorAll("path.tem").forEach(p => p.onclick = () => { const k = kp(p.dataset.p); S.f.pais = S.f.pais === k ? "" : k; render(); });
    if (sem.length) $("#mapaInfo").textContent += " Não consegui localizar no mapa: " + sem.join(", ") + ".";
  } catch { const b = $("#mapa"); if (b) b.textContent = "Não foi possível carregar o mapa agora (precisa de internet na primeira vez)."; }
}

function painel() {
  const todos = S.wines.filter(w => w.qtd > 0), f = S.f;
  if (!todos.length) return `<h2>Painel</h2><p class="vazio">Cadastre vinhos na aba Adega para ver o painel.</p>`;
  const paises = new Map(); todos.forEach(w => { if (w.pais && !paises.has(kp(w.pais))) paises.set(kp(w.pais), w.pais); });
  const tipos = [...new Set(todos.map(w => w.tipo).filter(Boolean))].sort();
  const sel = (k, l, ops) => `<label>${l}<select data-f="${k}"><option value="">Todos</option>${ops.map(([v, t]) => `<option value="${esc(v)}" ${f[k] === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
  const ativo = f.tipo || f.pais || f.jan;
  const filtros = `<div class="filtros">${sel("tipo", "Tipo", tipos.map(v => [v, v]))}${sel("pais", "País", [...paises].sort((a, b) => a[1].localeCompare(b[1])))}${sel("jan", "Momento", [["pronto", "Prontas"], ["cedo", "Ainda cedo"], ["passou", "Passaram do ponto"]])}</div>
    <button class="chip" id="limpaF" ${ativo ? "" : "disabled"}>Limpar filtros</button>`;
  const base = todos.filter(w => (!f.tipo || w.tipo === f.tipo) && (!f.jan || janela(w)?.[0] === f.jan));
  const W = base.filter(w => !f.pais || kp(w.pais) === f.pais);
  const por = (fn, L = W) => { const m = {}; L.forEach(w => { const k = fn(w) || "Sem dado"; m[k] = (m[k] || 0) + w.qtd; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  PAISES = Object.fromEntries(por(w => w.pais, base).filter(([k]) => k !== "Sem dado"));
  const tot = W.reduce((a, w) => a + w.qtd, 0);
  if (!tot) return `<h2>Painel</h2>${filtros}<p class="vazio">Nenhum vinho com esses filtros.</p>`;
  const barras = (t, e) => { const max = e[0][1]; return `<section><h3>${t}</h3>${e.slice(0, 8).map(([k, n]) => `<div class="barra"><span>${esc(k)}</span><div><i style="width:${n / max * 100}%"></i></div><b>${n}</b></div>`).join("")}</section>`; };
  const pontos = W.flatMap(w => Array(w.qtd).fill(CORES[w.tipo] || "#888")).slice(0, 400).map(c => `<i class="pt" style="--cor:${c}"></i>`).join("");
  const leg = por(w => w.tipo).map(([t, n]) => `<span><i style="--cor:${CORES[t] || "#888"}"></i>${esc(t)} ${n}</span>`).join("");
  const jan = { pronto: 0, cedo: 0, passou: 0 };
  W.forEach(w => { const j = janela(w); if (j) jan[j[0]] += w.qtd; });
  const logo = W.filter(w => janela(w)?.[0] === "pronto" && w.guardaAte).sort((a, b) => a.guardaAte - b.guardaAte).slice(0, 5);
  const zoom = Object.entries(ZOOMS).map(([k, [t]]) => `<button class="chip ${S.zoom === k ? "on" : ""}" data-z="${k}">${t}</button>`).join("");
  const info = f.pais ? `Filtrando por ${paises.get(f.pais) || "país"}. Toque no país de novo ou em Limpar filtros para voltar.` : "Toque num país colorido para filtrar. Quanto mais escuro, mais garrafas.";
  return `<h2>Painel</h2>${filtros}
    <div class="total">${tot}</div><p>garrafas em ${W.length} rótulos</p>
    <div class="pontos">${pontos}</div><div class="leg">${leg}</div>
    <section><h3>Países</h3><div class="mapa" id="mapa">Carregando mapa...</div><div>${zoom}</div><p class="peq" id="mapaInfo">${esc(info)}</p></section>
    <section><h3>Momento de beber</h3><div class="janela"><div><b>${jan.pronto}</b>prontas</div><div><b>${jan.cedo}</b>ainda cedo</div><div><b>${jan.passou}</b>passaram do ponto</div></div></section>
    ${logo.length ? `<section><h3>Beber primeiro</h3>${logo.map(w => `<p>${esc(w.nome)} ${w.safra || ""}, até ${w.guardaAte}</p>`).join("")}</section>` : ""}
    ${barras("Por país", por(w => w.pais))}${barras("Por uva", por(w => w.uva))}${barras("Por vinícola", por(w => w.produtor))}
    ${barras("Por década de safra", por(w => w.safra ? Math.floor(w.safra / 10) * 10 + "s" : "Sem safra"))}
    <section><h3>Vinhos${ativo ? " neste filtro" : ""} (${W.length})</h3><div class="rolagem"><table class="tabela"><thead><tr><th>Vinho</th><th>Vinícola</th><th>Qtd</th></tr></thead><tbody>
    ${[...W].sort((a, b) => (a.nome || "").localeCompare(b.nome || "")).map(w => `<tr data-ficha="${w.id}"><td>${esc(w.nome)}${w.safra ? ` <span class="peq">${w.safra}</span>` : ""}</td><td>${esc(w.produtor || "")}</td><td class="n">${w.qtd}</td></tr>`).join("")}
    </tbody><tfoot><tr><td colspan="2">Total</td><td class="n">${tot}</td></tr></tfoot></table></div></section>`;
}
function bindPainel() {
  document.querySelectorAll("[data-f]").forEach(x => x.onchange = () => { S.f[x.dataset.f] = x.value; render(); });
  if ($("#limpaF")) $("#limpaF").onclick = () => { S.f = { tipo: "", pais: "", jan: "" }; render(); };
  document.querySelectorAll("[data-z]").forEach(b => b.onclick = () => { S.zoom = b.dataset.z; render(); });
  document.querySelectorAll("[data-ficha]").forEach(r => r.onclick = () => { const w = S.wines.find(x => x.id === r.dataset.ficha); if (w) abrirFicha(w); });
  desenharMapa();
}

/* ================= Revisão da adega ================= */
const CAMPOS = ["nome", "produtor", "pais", "regiao", "uva", "tipo"];
const ROT = { nome: "Nome", produtor: "Vinícola", pais: "País", regiao: "Região", uva: "Uvas", tipo: "Tipo", safra: "Safra", guardaDe: "Beber a partir de", guardaAte: "Beber até" };
const vazio = (w, k) => !String(w[k] ?? "").trim();
const esperar = ms => new Promise(r => setTimeout(r, ms));
const status = t => { S.revMsg = t; const b = $("#revMsg"); if (b) b.textContent = t; };

async function pesquisar(prompt, web) {
  const contents = [{ role: "user", parts: [{ text: prompt }] }];
  const tenta = async busca => {
    try { return await gemini({ contents, busca, json: !busca, temp: 0.1 }); }
    catch (e) { if (/429|quota|rate|exhaust/i.test(e.message)) { await esperar(20000); return await gemini({ contents, busca, json: !busca, temp: 0.1 }); } throw e; }
  };
  try { return extrairJson(await tenta(web)); }
  catch (e) { if (web) return extrairJson(await tenta(false)); throw e; }
}

async function revisarAdega() {
  const ws = S.wines;
  if (!ws.length) { status("A adega está vazia."); return; }
  if (!lerCfg("geminiKey")) { status("Cole sua chave do Gemini primeiro."); return; }
  S.revOcupado = true; render();
  const prop = new Map();
  const marca = (w, k, v) => {
    if (k === "safra") { v = Number(v); if (!(v >= 1800 && v <= ANO) || w.safra) return; }
    else { v = String(v ?? "").trim(); if (!v || v === String(w[k] ?? "")) return; if (k === "tipo" && !TIPOS.includes(v)) return; }
    if (!prop.has(w.id)) prop.set(w.id, {});
    prop.get(w.id)[k] = v;
  };
  try {
    status("Passo 1 de 2: padronizando nomes de vinícolas e países...");
    const prods = [...new Set(ws.filter(w => w.produtor).map(w => `${w.produtor} | ${w.pais || "país não informado"}`))];
    const paises = [...new Set(ws.map(w => w.pais).filter(Boolean))];
    const r1 = await pesquisar(`Padronize nomes de uma adega. Entrada: vinícolas (formato "nome | país") e países como foram cadastrados.
Quando duas ou mais grafias se referem à MESMA vinícola (ex.: "Catena Zapata" e "Bodega Catena Zapata"), escolha UMA grafia canônica: a forma oficial ou mais conhecida, sem prefixos genéricos (Bodega, Vinícola, Vinhos) quando o nome funciona sem eles. Não una vinícolas diferentes. Corrija erros de digitação óbvios. Para países, use a forma correta em português do Brasil (Itália, França, Estados Unidos...), unificando grafias.
Responda SOMENTE um JSON: {"produtores":[{"de":"nome exato como veio, sem o país","para":"grafia canônica"}],"paises":[{"de":"...","para":"..."}]} incluindo só o que precisa mudar.
VINÍCOLAS: ${JSON.stringify(prods)}
PAÍSES: ${JSON.stringify(paises)}`, false);
    const mp = new Map((r1.produtores || []).map(x => [String(x.de).trim(), x.para])), mc = new Map((r1.paises || []).map(x => [String(x.de).trim(), x.para]));
    ws.forEach(w => { if (mp.has(w.produtor)) marca(w, "produtor", mp.get(w.produtor)); if (mc.has(w.pais)) marca(w, "pais", mc.get(w.pais)); });

    const atual = w => ({ ...w, ...(prop.get(w.id) || {}) });
    const alvo = ws.filter(w => CAMPOS.some(k => vazio(w, k)) || String(w.nome || "").length > 40);
    const canon = [...new Set(ws.map(w => atual(w).produtor).filter(Boolean))];
    const web = true, lote = 12, nLotes = Math.ceil(alvo.length / lote);
    for (let i = 0; i < alvo.length; i += lote) {
      status(`Passo 2 de 2: pesquisando e completando dados (lote ${i / lote + 1} de ${nLotes})...`);
      const L = alvo.slice(i, i + lote).map(w => { const a = atual(w); return { id: w.id, nome: a.nome || "", produtor: a.produtor || "", pais: a.pais || "", regiao: a.regiao || "", uva: a.uva || "", tipo: a.tipo || "", safra: a.safra ?? null }; });
      const r2 = await pesquisar(`Complete e padronize os dados destes vinhos de uma adega (ano atual: ${ANO}). Regras:
- nome: o nome do vinho como no rótulo, curto (idealmente até 40 caracteres), sem repetir a vinícola e sem safra nem descrições longas. Só mude se o nome atual for muito longo ou tiver a vinícola/safra embutida.
- produtor: se for a mesma vinícola de uma destas, use exatamente a grafia da lista: ${JSON.stringify(canon)}. Se estiver vazio, descubra.
- pais e regiao em português do Brasil. regiao = denominação ou região (ex.: Mendoza, Barolo, Rioja). Preencha o que estiver vazio.
- uva: uvas principais separadas por vírgula. tipo: exatamente um de ${TIPOS.join(", ")}.
- safra: NÃO invente. Só preencha se o ano aparecer claramente no nome atual; senão null.
- Não altere campos que já estão preenchidos e corretos. Se tiver dúvida real sobre um dado, deixe o campo de fora.
Responda SOMENTE um JSON: array de objetos {"id", "nome", "produtor", "pais", "regiao", "uva", "tipo", "safra"} com apenas os campos que devem mudar ou ser preenchidos.
VINHOS: ${JSON.stringify(L)}`, web);
      for (const x of (Array.isArray(r2) ? r2 : [])) {
        const w = ws.find(y => y.id === x.id); if (!w) continue;
        const a = atual(w);
        for (const k of ["nome", "produtor", "pais", "regiao", "uva", "tipo", "safra"]) {
          if (x[k] === undefined || x[k] === null || x[k] === "") continue;
          if (k === "nome") { if (String(a.nome || "").length > 40 || vazio(a, "nome")) marca(w, k, x[k]); }
          else if (k === "produtor") { if (vazio(a, k) || chaveProd(a.produtor) === chaveProd(x[k])) marca(w, k, x[k]); }
          else if (k === "safra") marca(w, k, x[k]);
          else if (vazio(a, k)) marca(w, k, x[k]);
        }
      }
      if (i + lote < alvo.length) await esperar(2500);
    }
    status("");
    S.revOcupado = false; render();
    mostrarRevisao(prop, ws, atual);
  } catch (e) { S.revOcupado = false; status("Falhou: " + e.message); render(); }
}

function mostrarRevisao(prop, ws, atual, o = {}) {
  const d = $("#dlg");
  const faltam = o.sem ? [] : ws.filter(w => CAMPOS.some(k => vazio(atual(w), k)));
  const itens = [...prop].map(([id, ch]) => {
    const w = ws.find(x => x.id === id);
    return `<label class="rev"><input type="checkbox" data-id="${id}" checked><div><b>${esc(w.nome)}</b>${w.safra ? ` <span class="peq">${w.safra}</span>` : ""}${Object.entries(ch).filter(([k]) => k !== "janelaSafra").map(([k, v]) => `<p class="peq">${ROT[k]}: ${esc(vazio(w, k) ? "(vazio)" : w[k])} → <b>${esc(v)}</b></p>`).join("")}${o.notas?.get(id) ? `<p class="peq">${esc(o.notas.get(id))}</p>` : ""}</div></label>`;
  }).join("");
  d.innerHTML = `<h2>${esc(o.titulo || "Revisão da adega")}</h2>
    <p class="peq">${prop.size ? (o.aviso || "Desmarque o que não quiser mudar. Nada é alterado até você aplicar. Quantidade, notas e janela de guarda não são tocadas.") : (o.vazio || "Nada para ajustar: os dados já estão completos e padronizados.")}</p>
    ${o.extra ? `<p class="peq">${esc(o.extra)}</p>` : ""}
    ${itens}
    ${faltam.length ? `<p class="peq" style="margin-top:12px">Ainda com dados faltando depois da revisão: ${esc(faltam.map(w => w.nome).join("; "))}. Preencha à mão.</p>` : ""}
    ${prop.size ? `<button class="btn" type="button" id="aplicar">Aplicar selecionados</button>` : ""}
    <button class="btn sec" type="button" id="cancela">${prop.size ? "Cancelar" : "Fechar"}</button>`;
  $("#cancela").onclick = () => d.close();
  if (prop.size) $("#aplicar").onclick = async () => {
    const ids = [...d.querySelectorAll("input[data-id]:checked")].map(i => i.dataset.id);
    try {
      for (let i = 0; i < ids.length; i += 400) { const b = writeBatch(db); ids.slice(i, i + 400).forEach(id => b.update(doc(db, "wines", id), prop.get(id))); await b.commit(); }
      d.close(); alert(`${ids.length} vinho(s) atualizado(s).`);
    } catch (e) { alert("Não foi possível aplicar: " + (e.code || e.message)); }
  };
  if (!d.open) d.showModal();
}

/* ---------- Recalcular janelas de guarda ---------- */
const statusJ = t => { S.janMsg = t; const b = $("#janMsg"); if (b) b.textContent = t; };
async function recalcularJanelas() {
  const ws = S.wines;
  if (!ws.length) { statusJ("A adega está vazia."); return; }
  if (!lerCfg("geminiKey")) { statusJ("Cole sua chave do Gemini primeiro."); return; }
  S.janOcupado = true; render();
  const temJ = w => w.guardaDe || w.guardaAte;
  const alvo = ws.filter(w => w.safra || !temJ(w));
  const mantidos = ws.length - alvo.length, prop = new Map(), notas = new Map();
  let passados = 0;
  const sit = (de, ate) => ANO < de ? "Ainda cedo" : ANO > ate ? "Passou do ponto" : "Pronto para beber";
  try {
    const lote = 10, n = Math.ceil(alvo.length / lote);
    for (let i = 0; i < alvo.length; i += lote) {
      statusJ(`Calculando as janelas (lote ${i / lote + 1} de ${n})...`);
      const L = alvo.slice(i, i + lote).map(w => ({ id: w.id, nome: w.nome, produtor: w.produtor || "", pais: w.pais || "", regiao: w.regiao || "", uva: w.uva || "", tipo: w.tipo || "", safra: w.safra ?? null }));
      const r = await pesquisar(`Estime a janela de consumo de cada vinho de uma adega. Pense só no vinho (tipo, uva, região, nível e estilo); NÃO leve em conta a data de hoje nem se a janela já passou. Vinhos com safra podem já estar fora da janela, e isso é normal.
Para vinhos COM safra, devolva {"id","idadeDe","idadeAte"}: idadeDe = quantos anos depois da safra ele começa a estar bom de beber (0 se já está bom no próprio ano da safra); idadeAte = quantos anos depois da safra ele ainda está bom. Referências: vinhos simples e frescos (tintos, brancos e rosés de entrada): idadeDe 0 ou 1 e idadeAte 2 a 5 (brancos leves e rosés, 1 a 3); tintos de médio porte (reserva, crianza): idadeDe 2 a 3 e idadeAte 6 a 10; grandes vinhos de guarda (Barolo, Brunello, Bordeaux, Rioja Gran Reserva e semelhantes): idadeDe 6 a 10 e idadeAte 20 a 35; espumantes com safra: idadeDe 0 a 1 e idadeAte 3 a 6; vinhos de sobremesa e fortificados: prazos longos.
Para vinhos SEM safra (safra null), devolva {"id","vidaUtil"}: por quantos anos, contados a partir de uma garrafa comprada agora, ele ainda estará bom (espumante sem safra: 2 a 4; Champagne sem safra: até 5; vinhos simples: 1 a 3).
Responda SOMENTE um JSON: array com um objeto por vinho.\nVINHOS: ${JSON.stringify(L)}`, false);
      for (const x of (Array.isArray(r) ? r : [])) {
        const w = ws.find(y => y.id === x.id); if (!w) continue;
        let de, ate;
        if (w.safra) { const p = Math.round(Number(x.idadeDe)), q = Math.round(Number(x.idadeAte)); if (!(p >= 0 && q >= p && q <= 80)) continue; de = w.safra + p; ate = w.safra + q; }
        else { const v = Math.round(Number(x.vidaUtil)); if (!(v >= 1 && v <= 15)) continue; de = ANO; ate = ANO + v; }
        if (!(de > 1800 && ate >= de && ate < ANO + 150)) continue;
        const semAntes = !temJ(w);
        const invalido = !semAntes && ((w.safra && w.guardaDe && w.guardaDe < w.safra) || (w.guardaDe && w.guardaAte && w.guardaAte < w.guardaDe));
        const safraMudou = w.janelaSafra !== undefined && (w.janelaSafra ?? null) !== (w.safra ?? null);
        if (!semAntes && w.guardaAte && w.guardaAte < ANO && !safraMudou && !invalido) { passados++; continue; }
        const difere = Math.abs(de - (w.guardaDe ?? de)) >= 2 || Math.abs(ate - (w.guardaAte ?? ate)) >= 2;
        if (!(semAntes || invalido || safraMudou || difere)) continue;
        if (de === w.guardaDe && ate === w.guardaAte) continue;
        prop.set(w.id, { guardaDe: de, guardaAte: ate, janelaSafra: w.safra ?? null });
        const antes = janela(w)?.[1] || "Sem janela", depois = sit(de, ate);
        notas.set(w.id, [semAntes ? (w.safra ? "A janela estava vazia." : "Sem safra e sem janela: estimado a partir de hoje.")
          : safraMudou ? "A safra foi alterada depois de a janela ser definida."
          : invalido ? "A janela anterior não combinava com a safra." : "", antes !== depois ? `Situação: ${antes} → ${depois}.` : ""].filter(Boolean).join(" "));
      }
      if (i + lote < alvo.length) await esperar(2500);
    }
    statusJ(""); S.janOcupado = false; render();
    mostrarRevisao(prop, ws, null, { sem: true, titulo: "Janelas de guarda", notas,
      aviso: "Desmarque o que não quiser mudar. Nada é alterado até você aplicar. Só aparecem vinhos com janela vazia, incoerente com a safra, alterada depois da safra, ou que mudaria 2 anos ou mais.",
      vazio: "Nada para ajustar: as janelas parecem coerentes com as safras.",
      extra: [mantidos ? `${mantidos} vinho(s) sem safra e com janela já definida foram mantidos como estão.` : "", passados ? `${passados} vinho(s) que já passaram do ponto foram mantidos como estão.` : ""].filter(Boolean).join(" ") });
  } catch (e) { S.janOcupado = false; statusJ("Falhou: " + e.message); render(); }
}

/* ================= Ajustes ================= */
function ajustes() {
  return `<h2>Ajustes</h2>
    <label>Chave do Gemini (fica salva só neste aparelho)<input id="chave" type="password" autocomplete="off" value="${esc(lerCfg("geminiKey"))}"></label>
    <label>Modelo do Gemini<input id="modelo" type="text" value="${esc(lerCfg("geminiModelo") || MODELO)}"></label>
    <button class="btn" id="salvaChave">Salvar</button>
    <button class="btn sec" id="listaMod">Ver modelos disponíveis</button>
    <div id="mods" class="peq"></div><hr>
    <h3>Revisar adega</h3>
    <p class="peq">A IA procura vinhos com dados faltando, vinícolas escritas de jeitos diferentes e nomes muito longos, pesquisa e propõe correções. Você confere antes de aplicar.</p>
    <button class="btn sec" id="revisar" ${S.revOcupado ? "disabled" : ""}>Revisar adega com IA</button>
    <p class="peq" id="revMsg">${esc(S.revMsg || "")}</p><hr>
    <h3>Janela de guarda</h3>
    <p class="peq">Recalcula "beber a partir de" e "beber até" dos vinhos com safra (útil depois de corrigir uma safra). Vinhos sem safra que já têm janela não são mexidos. Você confere antes de aplicar.</p>
    <button class="btn sec" id="recalc" ${S.janOcupado ? "disabled" : ""}>Recalcular janelas de guarda</button>
    <p class="peq" id="janMsg">${esc(S.janMsg || "")}</p><hr>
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
  $("#revisar").onclick = revisarAdega;
  $("#recalc").onclick = recalcularJanelas;
  $("#sair").onclick = () => signOut(auth);
  $("#exp").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(S.wines, null, 2)], { type: "application/json" }));
    a.download = "adega-backup-" + new Date().toISOString().slice(0, 10) + ".json"; a.click();
  };
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
