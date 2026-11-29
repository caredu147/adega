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
const norm = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const brl = n => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const ANO = new Date().getFullYear();
const TIPOS = ["Tinto", "Branco", "Rosé", "Espumante", "Sobremesa", "Fortificado"];
const CORES = { Tinto: "#6B1E3A", Branco: "#C9B458", "Rosé": "#D98A9A", Espumante: "#8FB0C2", Sobremesa: "#B5762A", Fortificado: "#5A3A22" };
const S = { user: null, wines: [], tab: "adega", q: "", erro: "" };
let unsub = null;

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
  if (S.tab === "adega") { el.innerHTML = erro + viewAdega(); bindAdega(); }
  else if (S.tab === "painel") el.innerHTML = erro + `<div class="painel">${painel()}</div>`;
  else { el.innerHTML = erro + ajustes(); bindAjustes(); }
}

/* ---------- Adega ---------- */
function viewAdega() {
  return `<h2>Adega</h2><input class="busca" id="q" type="search" placeholder="Buscar por nome, uva, país, produtor" value="${esc(S.q)}"><div id="lista">${lista()}</div><button class="novo" id="novo">Cadastrar vinho</button>`;
}
function lista() {
  const f = norm(S.q);
  const ws = S.wines.filter(w => norm([w.nome, w.produtor, w.pais, w.regiao, w.uva, w.tipo, w.safra].join(" ")).includes(f))
    .sort((a, b) => (a.nome || "").localeCompare(b.nome || ""));
  if (!ws.length) return `<p class="vazio">${S.wines.length ? "Nenhum vinho encontrado." : "A adega está vazia. Toque em Cadastrar vinho para começar."}</p>`;
  return ws.map(w => {
    const j = janela(w);
    const origem = [w.pais, w.regiao, w.uva].filter(Boolean).join(", ");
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
  document.querySelectorAll("[data-open]").forEach(el => el.onclick = () => abrirForm(achar(el)));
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

function abrirForm(w) {
  const d = $("#dlg"), uid = S.user.uid, minha = w.notas?.[uid] || {};
  const c = (n, l, t = "text", extra = "") => `<label>${l}<input name="${n}" type="${t}" ${extra} value="${esc(w[n])}"></label>`;
  const outros = Object.entries(w.notas || {}).filter(([u]) => u !== uid)
    .map(([, n]) => `<p class="outra"><b>${esc(n.nome)}:</b> ${n.nota ?? "sem nota"} ${esc(n.comentario)}</p>`).join("");
  d.innerHTML = `<form id="f"><h2>${w.id ? "Editar vinho" : "Novo vinho"}</h2>
    <div class="foto"><button class="btn sec" type="button" id="foto">Preencher com foto do rótulo</button><input type="file" id="arq" accept="image/*" hidden><p class="peq" id="fotoMsg"></p></div>
    ${c("nome", "Nome do vinho", "text", "required")}${c("produtor", "Vinícola / produtor")}
    <div class="duo">${c("pais", "País")}${c("regiao", "Região")}</div>
    ${c("uva", "Uvas")}
    <div class="duo"><label>Tipo<select name="tipo">${TIPOS.map(t => `<option ${w.tipo === t ? "selected" : ""}>${t}</option>`).join("")}</select></label>${c("safra", "Safra (ano)", "number", 'inputmode="numeric"')}</div>
    <div class="duo">${c("qtd", "Garrafas", "number", 'min="0" inputmode="numeric"')}${c("preco", "Preço pago (R$)", "number", 'step="0.01" inputmode="decimal"')}</div>
    <div class="duo">${c("guardaDe", "Beber a partir de (ano)", "number")}${c("guardaAte", "Beber até (ano)", "number")}</div>
    ${c("local", "Onde está na adega")}
    <hr><h3>Minha avaliação</h3>
    ${c("nota", "Minha nota (0 a 100)", "number", 'min="0" max="100"').replace(`value="${esc(w.nota)}"`, `value="${esc(minha.nota)}"`)}
    <label>Meu comentário<textarea name="comentario" rows="3">${esc(minha.comentario)}</textarea></label>
    ${outros}
    <button class="btn" type="submit">Salvar</button>
    <button class="btn sec" type="button" id="fechar">Cancelar</button>
    ${w.id ? `<button class="btn perigo" type="button" id="apagar">Apagar vinho</button>` : ""}</form>`;
  $("#fechar").onclick = () => d.close();
  $("#foto").onclick = () => $("#arq").click();
  $("#arq").onchange = e => { const a = e.target.files[0]; if (a) lerRotulo(a, $("#f"), $("#fotoMsg")); e.target.value = ""; };
  if (w.id) $("#apagar").onclick = async () => { if (confirm("Apagar este vinho da adega?")) { await deleteDoc(doc(db, "wines", w.id)); d.close(); } };
  $("#f").onsubmit = async e => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    const num = k => v[k] === "" ? null : Number(v[k]);
    const data = { nome: v.nome.trim(), produtor: v.produtor.trim(), pais: v.pais.trim(), regiao: v.regiao.trim(), uva: v.uva.trim(), tipo: v.tipo,
      safra: num("safra"), qtd: num("qtd") ?? 0, preco: num("preco"), guardaDe: num("guardaDe"), guardaAte: num("guardaAte"), local: v.local.trim() };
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

/* ---------- Painel ---------- */
function painel() {
  const W = S.wines.filter(w => w.qtd > 0), tot = W.reduce((a, w) => a + w.qtd, 0);
  if (!tot) return `<h2>Painel</h2><p class="vazio">Cadastre vinhos na aba Adega para ver o painel.</p>`;
  const valor = W.reduce((a, w) => a + w.qtd * (w.preco || 0), 0);
  const por = fn => { const m = {}; W.forEach(w => { const k = fn(w) || "Sem dado"; m[k] = (m[k] || 0) + w.qtd; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const barras = (t, e) => { const max = e[0][1]; return `<section><h3>${t}</h3>${e.slice(0, 8).map(([k, n]) => `<div class="barra"><span>${esc(k)}</span><div><i style="width:${n / max * 100}%"></i></div><b>${n}</b></div>`).join("")}</section>`; };
  const pontos = W.flatMap(w => Array(w.qtd).fill(CORES[w.tipo] || "#888")).slice(0, 400).map(c => `<i class="pt" style="--cor:${c}"></i>`).join("");
  const leg = por(w => w.tipo).map(([t, n]) => `<span><i style="--cor:${CORES[t] || "#888"}"></i>${esc(t)} ${n}</span>`).join("");
  const jan = { pronto: 0, cedo: 0, passou: 0 };
  W.forEach(w => { const j = janela(w); if (j) jan[j[0]] += w.qtd; });
  const logo = W.filter(w => janela(w)?.[0] === "pronto" && w.guardaAte).sort((a, b) => a.guardaAte - b.guardaAte).slice(0, 5);
  return `<div class="total">${tot}</div><p>garrafas em ${W.length} rótulos${valor ? `, ${brl(valor)} investidos` : ""}</p>
    <div class="pontos">${pontos}</div><div class="leg">${leg}</div>
    <section><h3>Momento de beber</h3><div class="janela"><div><b>${jan.pronto}</b>prontas</div><div><b>${jan.cedo}</b>ainda cedo</div><div><b>${jan.passou}</b>passaram do ponto</div></div></section>
    ${logo.length ? `<section><h3>Beber primeiro</h3>${logo.map(w => `<p>${esc(w.nome)} ${w.safra || ""}, até ${w.guardaAte}</p>`).join("")}</section>` : ""}
    ${barras("Por país", por(w => w.pais))}${barras("Por uva", por(w => w.uva))}${barras("Por vinícola", por(w => w.produtor))}
    ${barras("Por década de safra", por(w => w.safra ? Math.floor(w.safra / 10) * 10 + "s" : null))}`;
}

/* ---------- IA (Gemini) ---------- */
const MODELO = "gemini-3.5-flash-lite";
const API = "https://generativelanguage.googleapis.com/v1beta/";
const lerCfg = k => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const PROMPT = `Você lê rótulos de vinho em fotos. Extraia só o que dá para ver ou deduzir com segurança e responda SOMENTE um JSON com estas chaves:
nome (nome do vinho como no rótulo), produtor (vinícola), pais, regiao (denominação ou região, ex.: Barolo), uva (uvas separadas por vírgula; só se estiverem no rótulo ou forem obrigatórias na denominação), tipo (Tinto, Branco, Rosé, Espumante, Sobremesa ou Fortificado), safra (número do ano ou null), guardaDe e guardaAte (estimativa de anos para beber, números, ou null se estiver incerto), confianca (alta, media ou baixa).
Use null no que não aparecer. Não invente. País e região podem ser deduzidos da denominação (ex.: Barolo é Itália, Piemonte). Escreva pais e regiao em português.`;

async function reduzir(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85).split(",")[1];
}

async function lerRotulo(file, f, msg) {
  const chave = lerCfg("geminiKey"), modelo = lerCfg("geminiModelo") || MODELO;
  if (!chave) { msg.textContent = "Cole sua chave do Gemini na aba Ajustes primeiro."; return; }
  msg.textContent = "Lendo o rótulo...";
  try {
    const dados = await reduzir(file);
    const r = await fetch(`${API}models/${modelo}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: "image/jpeg", data: dados } }, { text: PROMPT }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.1 }
      })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || ("erro " + r.status));
    const txt = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
    const v = JSON.parse(txt.replace(/```json|```/g, "").trim());
    let n = 0;
    for (const k of ["nome", "produtor", "pais", "regiao", "uva", "tipo", "safra", "guardaDe", "guardaAte"]) {
      const val = v[k];
      if (val !== null && val !== undefined && val !== "" && f.elements[k]) {
        if (k === "tipo" && !TIPOS.includes(val)) continue;
        f.elements[k].value = val; n++;
      }
    }
    msg.textContent = n
      ? `Preenchido (confiança ${v.confianca || "?"}). Confira os campos antes de salvar; a janela de guarda é só estimativa.`
      : "Não consegui ler o rótulo. Tente uma foto mais próxima e com boa luz.";
  } catch (e) {
    msg.textContent = "Falhou: " + e.message;
  }
}

/* ---------- Ajustes ---------- */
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
    try {
      localStorage.setItem("geminiKey", $("#chave").value.trim());
      localStorage.setItem("geminiModelo", $("#modelo").value.trim());
      alert("Salvo neste aparelho.");
    } catch { alert("Não foi possível salvar neste navegador."); }
  };
  $("#listaMod").onclick = async () => {
    const chave = $("#chave").value.trim(), box = $("#mods");
    if (!chave) { box.textContent = "Cole a chave primeiro."; return; }
    box.textContent = "Consultando...";
    try {
      const r = await fetch(API + "models?pageSize=200", { headers: { "x-goog-api-key": chave } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error?.message || r.status);
      const nomes = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent") && /flash/.test(m.name))
        .map(m => m.name.replace("models/", ""));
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
