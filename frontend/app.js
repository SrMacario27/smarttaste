const API_BASE = "";

const state = {
  token: localStorage.getItem("smarttaste_token") || null,
  usuario: null,
  ingredientes: [],
  propuestas: [],
  guardadas: [],
  faltantes: [],
};

// --- Utilidades ---
function escapeHTML(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function mostrarToast(mensaje, tipo = "info") {
  const container = document.getElementById("toast-container");
  const toast = document.createElement("div");
  toast.className = `toast ${tipo}`;
  toast.textContent = mensaje;
  container.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 3500);
}

async function apiFetch(ruta, opciones = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(opciones.headers || {}),
  };

  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }

  const respuesta = await fetch(`${API_BASE}${ruta}`, {
    ...opciones,
    headers,
  });

  const data = await respuesta.json().catch(() => ({}));

  if (respuesta.status === 401 && state.token) {
    cerrarSesion(false);
    throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
  }

  if (!respuesta.ok) {
    throw new Error(data.error || "Ocurrió un error al comunicarse con el servidor.");
  }

  return data;
}

// --- Gestión de Vistas y Autenticación ---
function mostrarVistaAuth() {
  document.getElementById("auth-view").classList.remove("hidden");
  document.getElementById("app-view").classList.add("hidden");
}

function mostrarVistaApp() {
  document.getElementById("auth-view").classList.add("hidden");
  document.getElementById("app-view").classList.remove("hidden");
  document.getElementById("user-greeting").textContent = `👨‍🍳 ${state.usuario?.nombre || "Chef"}`;
  renderIngredientes();
  actualizarListaFaltantes();
  cargarRecetasGuardadas();
}

function guardarSesion(token, usuario) {
  state.token = token;
  state.usuario = usuario;
  localStorage.setItem("smarttaste_token", token);
  mostrarVistaApp();
}

function cerrarSesion(notificar = true) {
  state.token = null;
  state.usuario = null;
  state.ingredientes = [];
  state.propuestas = [];
  state.guardadas = [];
  state.faltantes = [];
  localStorage.removeItem("smarttaste_token");

  const grid = document.getElementById("grid-propuestas");
  const estado = document.getElementById("estado-generacion");
  const contadorProp = document.getElementById("contador-propuestas");
  const formLogin = document.getElementById("form-login");
  const formRegister = document.getElementById("form-register");

  if (grid) grid.innerHTML = "";
  if (estado) estado.classList.remove("hidden");
  if (contadorProp) contadorProp.textContent = "Listo para cocinar";
  if (formLogin) formLogin.reset();
  if (formRegister) formRegister.reset();

  mostrarVistaAuth();
  if (notificar) mostrarToast("Sesión cerrada.");
}

async function verificarSesionInicial() {
  if (!state.token) {
    mostrarVistaAuth();
    return;
  }

  try {
    const data = await apiFetch("/api/auth/me");
    state.usuario = data.usuario;
    mostrarVistaApp();
  } catch {
    cerrarSesion(false);
  }
}

// --- Inventario de Ingredientes ---
function renderIngredientes() {
  const contenedor = document.getElementById("lista-ingredientes");
  const contador = document.getElementById("contador-ingredientes");
  contador.textContent = `${state.ingredientes.length} ingrediente${state.ingredientes.length === 1 ? "" : "s"}`;

  if (state.ingredientes.length === 0) {
    contenedor.innerHTML = `<span class="muted small">No has añadido ingredientes todavía.</span>`;
    return;
  }

  contenedor.innerHTML = state.ingredientes
    .map(
      (item, idx) => `
      <div class="chip ${item.prioritario ? "prioritario" : ""}">
        <span>${escapeHTML(item.nombre)}</span>
        <button type="button" class="chip-priority-btn" data-action="toggle-prio" data-index="${idx}">
          ${item.prioritario ? "★ Prioritario" : "Normal"}
        </button>
        <button type="button" class="chip-remove-btn" data-action="remove-ing" data-index="${idx}" title="Quitar">✕</button>
      </div>`
    )
    .join("");
}

function agregarIngrediente(texto) {
  const limpio = texto.trim();
  if (!limpio) return;

  const normalizado = limpio.toLowerCase();
  const yaExiste = state.ingredientes.some((i) => i.nombre.toLowerCase() === normalizado);

  if (yaExiste) {
    mostrarToast(`"${limpio}" ya está en tu lista.`, "error");
    return;
  }

  if (state.ingredientes.length >= 20) {
    mostrarToast("Máximo 20 ingredientes por consulta.", "error");
    return;
  }

  state.ingredientes.push({ nombre: limpio, prioritario: false });
  renderIngredientes();
}

// --- Generación de Recetas con IA ---
async function generarPropuestas() {
  if (state.ingredientes.length === 0) {
    mostrarToast("Agrega al menos un ingrediente primero.", "error");
    return;
  }

  const btn = document.getElementById("btn-generar");
  const textoBtn = document.getElementById("btn-generar-texto");
  const spinner = document.getElementById("btn-generar-spinner");
  const estado = document.getElementById("estado-generacion");

  btn.disabled = true;
  textoBtn.textContent = "Consultando chef IA...";
  spinner.classList.remove("hidden");

  try {
    const ingredientesPayload = state.ingredientes.map((i) =>
      i.prioritario ? `${i.nombre} (PRIORITARIO - usar obligatoriamente)` : i.nombre
    );
    const enfoque = document.getElementById("select-enfoque").value;
    const tiempo = document.getElementById("select-tiempo").value;

    const data = await apiFetch("/api/recetas/generar", {
      method: "POST",
      body: JSON.stringify({
        ingredientes: ingredientesPayload,
        enfoque,
        tiempo,
      }),
    });

    state.propuestas = data.recetas || [];
    estado.classList.add("hidden");
    renderPropuestas();
    actualizarListaFaltantes();
    mostrarToast("¡3 recetas generadas con éxito!", "success");
  } catch (error) {
    mostrarToast(error.message, "error");
  } finally {
    btn.disabled = false;
    textoBtn.textContent = "✨ Generar 3 propuestas con IA";
    spinner.classList.add("hidden");
  }
}

function renderPropuestas() {
  const grid = document.getElementById("grid-propuestas");
  const contador = document.getElementById("contador-propuestas");
  contador.textContent = `${state.propuestas.length} opciones disponibles`;

  grid.innerHTML = state.propuestas
    .map(
      (rec, idx) => `
      <article class="recipe-card">
        <div class="recipe-top">
          <div>
            <h3>${escapeHTML(rec.titulo)}</h3>
            <p class="muted">${escapeHTML(rec.descripcion)}</p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="guardar-receta" data-index="${idx}">
            🔖 Guardar
          </button>
        </div>

        <div class="recipe-meta">
          <span class="meta-pill">⏱ ${escapeHTML(rec.tiempo_minutos)} min</span>
          <span class="meta-pill">📊 ${escapeHTML(rec.dificultad || "Fácil")}</span>
          ${rec.porciones ? `<span class="meta-pill">🍽️ ${escapeHTML(rec.porciones)}</span>` : ""}
          <span class="meta-pill">🔥 ~${escapeHTML(rec.calorias_aprox)} kcal</span>
          <span class="meta-pill">🥗 ${escapeHTML(rec.enfoque)}</span>
        </div>

        <div class="recipe-columns">
          <div>
            <h4>De tu inventario</h4>
            <ul>
              ${(rec.ingredientes_usados || []).map((i) => `<li>${escapeHTML(i)}</li>`).join("")}
            </ul>
          </div>
          <div>
            <h4>Extras / Faltantes</h4>
            <ul>
              ${
                (rec.ingredientes_extra || []).length > 0
                  ? rec.ingredientes_extra.map((i) => `<li>${escapeHTML(i)}</li>`).join("")
                  : "<li>Ninguno</li>"
              }
            </ul>
          </div>
        </div>

        <ol class="recipe-steps">
          ${(rec.pasos || []).map((p) => `<li>${escapeHTML(p)}</li>`).join("")}
        </ol>

        ${rec.tip_chef ? `<div class="chef-tip">💡 <strong>Tip del chef:</strong> ${escapeHTML(rec.tip_chef)}</div>` : ""}
      </article>`
    )
    .join("");
}

function actualizarListaFaltantes() {
  const listaEl = document.getElementById("lista-faltantes");
  const unicos = new Set();

  state.propuestas.forEach((rec) => {
    (rec.ingredientes_extra || []).forEach((extra) => {
      const limpio = String(extra).trim();
      if (limpio) unicos.add(limpio);
    });
  });

  state.faltantes = [...unicos];

  if (state.faltantes.length === 0) {
    listaEl.innerHTML = `
      <li class="empty-state">
        <span class="empty-emoji" aria-hidden="true">🥕</span>
        <span>Aquí aparecerán los ingredientes que hacen falta para preparar las recetas generadas.</span>
      </li>`;
    return;
  }

  listaEl.innerHTML = state.faltantes
    .map((item) => `<li><span>•</span> <span>${escapeHTML(item)}</span></li>`)
    .join("");
}

// --- Recetas Guardadas (Backend JSON) ---
async function cargarRecetasGuardadas() {
  try {
    const data = await apiFetch("/api/recetas/guardadas");
    state.guardadas = data.recetas || [];
    renderGuardadas();
  } catch (error) {
    mostrarToast(error.message, "error");
  }
}

async function guardarReceta(indice) {
  const receta = state.propuestas[indice];
  if (!receta) return;

  try {
    const data = await apiFetch("/api/recetas/guardadas", {
      method: "POST",
      body: JSON.stringify({ receta }),
    });
    state.guardadas.unshift(data.receta);
    renderGuardadas();
    mostrarToast("Receta guardada en tu recetario.", "success");
  } catch (error) {
    mostrarToast(error.message, "error");
  }
}

async function eliminarRecetaGuardada(id) {
  try {
    await apiFetch(`/api/recetas/guardadas/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    state.guardadas = state.guardadas.filter((r) => r.id !== id);
    renderGuardadas();
    mostrarToast("Receta eliminada.");
  } catch (error) {
    mostrarToast(error.message, "error");
  }
}

function renderGuardadas() {
  const contenedor = document.getElementById("lista-guardadas");
  const contador = document.getElementById("contador-guardadas");
  contador.textContent = state.guardadas.length;

  if (state.guardadas.length === 0) {
    contenedor.innerHTML = `
      <div class="empty-state">
        <span class="empty-emoji" aria-hidden="true">🌿</span>
        <span>Todavía no has guardado ninguna receta.</span>
      </div>`;
    return;
  }

  contenedor.innerHTML = state.guardadas
    .map(
      (rec) => `
      <div class="saved-item">
        <div class="saved-item-info">
          <div class="saved-item-title">${escapeHTML(rec.titulo)}</div>
          <div class="muted small">⏱ ${escapeHTML(rec.tiempo_minutos)} min · ${escapeHTML(rec.enfoque)}</div>
        </div>
        <div class="saved-item-actions">
          <button type="button" class="btn btn-outline btn-sm" data-action="ver-guardada" data-id="${escapeHTML(rec.id)}">Ver</button>
          <button type="button" class="btn-danger-soft" data-action="borrar-guardada" data-id="${escapeHTML(rec.id)}">🗑</button>
        </div>
      </div>`
    )
    .join("");
}

function abrirModalReceta(rec) {
  const modal = document.getElementById("modal-receta");
  const contenido = document.getElementById("modal-contenido");

  contenido.innerHTML = `
    <h2 style="color: var(--dark-green); margin-bottom: 6px; padding-right: 30px;">${escapeHTML(rec.titulo)}</h2>
    <p class="muted" style="margin-bottom: 12px;">${escapeHTML(rec.descripcion)}</p>
    <div class="recipe-meta">
      <span class="meta-pill">⏱ ${escapeHTML(rec.tiempo_minutos)} min</span>
      <span class="meta-pill">📊 ${escapeHTML(rec.dificultad || "Fácil")}</span>
      ${rec.porciones ? `<span class="meta-pill">🍽️ ${escapeHTML(rec.porciones)}</span>` : ""}
      <span class="meta-pill">🔥 ~${escapeHTML(rec.calorias_aprox)} kcal</span>
    </div>
    <h4 style="margin-top: 14px; color: var(--dark-green);">Ingredientes</h4>
    <ul style="padding-left: 20px; margin: 8px 0;">
      ${[...(rec.ingredientes_usados || []), ...(rec.ingredientes_extra || [])]
        .map((i) => `<li>${escapeHTML(i)}</li>`)
        .join("")}
    </ul>
    <h4 style="margin-top: 14px; color: var(--dark-green);">Preparación</h4>
    <ol class="recipe-steps">
      ${(rec.pasos || []).map((p) => `<li>${escapeHTML(p)}</li>`).join("")}
    </ol>
    ${rec.tip_chef ? `<div class="chef-tip">💡 <strong>Tip del chef:</strong> ${escapeHTML(rec.tip_chef)}</div>` : ""}
  `;

  modal.classList.remove("hidden");
}

// --- Eventos del DOM ---
document.addEventListener("DOMContentLoaded", () => {
  const tabLogin = document.getElementById("tab-login");
  const tabRegister = document.getElementById("tab-register");
  const formLogin = document.getElementById("form-login");
  const formRegister = document.getElementById("form-register");
  const authError = document.getElementById("auth-error");

  tabLogin.addEventListener("click", () => {
    tabLogin.classList.add("active");
    tabRegister.classList.remove("active");
    formLogin.classList.remove("hidden");
    formRegister.classList.add("hidden");
    authError.classList.add("hidden");
  });

  tabRegister.addEventListener("click", () => {
    tabRegister.classList.add("active");
    tabLogin.classList.remove("active");
    formRegister.classList.remove("hidden");
    formLogin.classList.add("hidden");
    authError.classList.add("hidden");
  });

  document.getElementById("btn-demo-fill").addEventListener("click", () => {
    document.getElementById("login-usuario").value = "demo";
    document.getElementById("login-password").value = "1234";
  });

  formLogin.addEventListener("submit", async (e) => {
    e.preventDefault();
    authError.classList.add("hidden");
    try {
      const usuario = document.getElementById("login-usuario").value;
      const password = document.getElementById("login-password").value;
      const data = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ usuario, password }),
      });
      formLogin.reset();
      guardarSesion(data.token, data.usuario);
      mostrarToast(`Bienvenido, ${data.usuario.nombre}`, "success");
    } catch (error) {
      authError.textContent = error.message;
      authError.classList.remove("hidden");
    }
  });

  formRegister.addEventListener("submit", async (e) => {
    e.preventDefault();
    authError.classList.add("hidden");
    try {
      const nombre = document.getElementById("reg-nombre").value;
      const usuario = document.getElementById("reg-usuario").value;
      const password = document.getElementById("reg-password").value;
      const data = await apiFetch("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ nombre, usuario, password }),
      });
      formRegister.reset();
      guardarSesion(data.token, data.usuario);
      mostrarToast("Cuenta creada correctamente.", "success");
    } catch (error) {
      authError.textContent = error.message;
      authError.classList.remove("hidden");
    }
  });

  document.getElementById("btn-logout").addEventListener("click", () => {
    cerrarSesion(true);
  });

  const btnEjemplo = document.getElementById("btn-ejemplo-ing");
  if (btnEjemplo) {
    btnEjemplo.addEventListener("click", () => {
      state.ingredientes = [
        { nombre: "pechuga de pollo", prioritario: true },
        { nombre: "arroz", prioritario: false },
        { nombre: "tomate", prioritario: false },
        { nombre: "huevo", prioritario: false },
      ];
      renderIngredientes();
    });
  }

  document.getElementById("form-ingrediente").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("input-ingrediente");
    agregarIngrediente(input.value);
    input.value = "";
    input.focus();
  });

  document.getElementById("lista-ingredientes").addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const idx = Number(btn.dataset.index);
    if (btn.dataset.action === "toggle-prio") {
      state.ingredientes[idx].prioritario = !state.ingredientes[idx].prioritario;
      renderIngredientes();
    } else if (btn.dataset.action === "remove-ing") {
      state.ingredientes.splice(idx, 1);
      renderIngredientes();
    }
  });

  document.getElementById("btn-generar").addEventListener("click", generarPropuestas);

  document.getElementById("grid-propuestas").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action='guardar-receta']");
    if (!btn) return;
    guardarReceta(Number(btn.dataset.index));
  });

  document.getElementById("lista-guardadas").addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === "ver-guardada") {
      const rec = state.guardadas.find((r) => r.id === id);
      if (rec) abrirModalReceta(rec);
    } else if (btn.dataset.action === "borrar-guardada") {
      eliminarRecetaGuardada(id);
    }
  });

  document.getElementById("btn-copiar-faltantes").addEventListener("click", async () => {
    if (state.faltantes.length === 0) {
      mostrarToast("No hay ingredientes faltantes para copiar.", "error");
      return;
    }
    await navigator.clipboard.writeText(state.faltantes.join("\n"));
    mostrarToast("Lista de faltantes copiada al portapapeles.", "success");
  });

  document.getElementById("btn-cerrar-modal").addEventListener("click", () => {
    document.getElementById("modal-receta").classList.add("hidden");
  });
  document.getElementById("modal-receta").addEventListener("click", (e) => {
    if (e.target.id === "modal-receta") {
      e.currentTarget.classList.add("hidden");
    }
  });

  verificarSesionInicial();
});
