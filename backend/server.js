import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, ".env"), override: true });

const app = express();
const PORT = process.env.PORT || 3000;
const GROQ_API_KEY = process.env.GROQ_API_KEY?.trim();
const TOKEN_SECRET = process.env.TOKEN_SECRET || "smarttaste_clave_secreta_2026";

console.log(
  "API Key Groq cargada:",
  GROQ_API_KEY ? `gsk_...${GROQ_API_KEY.slice(-4)}` : "NO ENCONTRADA"
);

const DATA_DIR = path.join(__dirname, "data");
const USUARIOS_FILE = path.join(DATA_DIR, "usuarios.json");
const RECETAS_FILE = path.join(DATA_DIR, "recetas_guardadas.json");
const FRONTEND_DIR = path.join(__dirname, "..", "frontend");

app.use(cors());
app.use(express.json());
app.use(express.static(FRONTEND_DIR));

// --- Utilidades de seguridad y archivos ---

function hashPassword(password) {
  return crypto.createHash("sha256").update(password).digest("hex");
}

function crearToken(payload) {
  const datos = Buffer.from(
    JSON.stringify({ ...payload, exp: Date.now() + 1000 * 60 * 60 * 24 })
  ).toString("base64url");
  const firma = crypto
    .createHmac("sha256", TOKEN_SECRET)
    .update(datos)
    .digest("base64url");
  return `${datos}.${firma}`;
}

function verificarToken(token) {
  if (!token || !token.includes(".")) return null;
  const [datos, firma] = token.split(".");
  const firmaEsperada = crypto
    .createHmac("sha256", TOKEN_SECRET)
    .update(datos)
    .digest("base64url");

  if (firma !== firmaEsperada) return null;

  try {
    const payload = JSON.parse(Buffer.from(datos, "base64url").toString("utf8"));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

async function inicializarAlmacenamiento() {
  await fs.mkdir(DATA_DIR, { recursive: true });

  try {
    await fs.access(USUARIOS_FILE);
  } catch {
    const usuariosIniciales = [
      {
        id: "usr-demo-1",
        nombre: "Chef Demo",
        usuario: "demo",
        passwordHash: hashPassword("1234"),
        creadoEn: new Date().toISOString(),
      },
    ];
    await fs.writeFile(USUARIOS_FILE, JSON.stringify(usuariosIniciales, null, 2), "utf8");
  }

  try {
    await fs.access(RECETAS_FILE);
  } catch {
    await fs.writeFile(RECETAS_FILE, JSON.stringify([], null, 2), "utf8");
  }
}

async function leerJSON(ruta) {
  const contenido = await fs.readFile(ruta, "utf8");
  return JSON.parse(contenido);
}

async function escribirJSON(ruta, datos) {
  await fs.writeFile(ruta, JSON.stringify(datos, null, 2), "utf8");
}

// --- Middleware de autenticación ---

function requerirAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  const usuario = verificarToken(token);

  if (!usuario) {
    return res.status(401).json({ error: "Sesión no válida o expirada. Inicia sesión nuevamente." });
  }

  req.usuario = usuario;
  next();
}

// --- Rutas de Autenticación (Log in y Registro) ---

app.post("/api/auth/register", async (req, res) => {
  try {
    const { nombre, usuario, password } = req.body;

    if (!nombre || !usuario || !password) {
      return res.status(400).json({ error: "Todos los campos son obligatorios." });
    }

    const userClean = usuario.trim();
    if (userClean.length < 3) {
      return res.status(400).json({ error: "El usuario debe tener al menos 3 caracteres." });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: "La contraseña debe tener al menos 4 caracteres." });
    }

    const usuarios = await leerJSON(USUARIOS_FILE);
    if (usuarios.some((u) => u.usuario === userClean)) {
      return res.status(409).json({ error: "Ese nombre de usuario ya está registrado." });
    }

    const nuevoUsuario = {
      id: crypto.randomUUID(),
      nombre: nombre.trim(),
      usuario: userClean,
      passwordHash: hashPassword(password),
      creadoEn: new Date().toISOString(),
    };

    usuarios.push(nuevoUsuario);
    await escribirJSON(USUARIOS_FILE, usuarios);

    const token = crearToken({
      id: nuevoUsuario.id,
      usuario: nuevoUsuario.usuario,
      nombre: nuevoUsuario.nombre,
    });

    res.status(201).json({
      token,
      usuario: { id: nuevoUsuario.id, usuario: nuevoUsuario.usuario, nombre: nuevoUsuario.nombre },
    });
  } catch (error) {
    console.error("Error en register:", error);
    res.status(500).json({ error: "Error interno al registrar el usuario." });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { usuario, password } = req.body;

    if (!usuario || !password) {
      return res.status(400).json({ error: "Ingresa tu usuario y contraseña." });
    }

    const userClean = usuario.trim();
    const usuarios = await leerJSON(USUARIOS_FILE);
    const encontrado = usuarios.find(
      (u) => u.usuario === userClean && u.passwordHash === hashPassword(password)
    );

    if (!encontrado) {
      return res.status(401).json({ error: "Usuario o contraseña incorrectos." });
    }

    const token = crearToken({
      id: encontrado.id,
      usuario: encontrado.usuario,
      nombre: encontrado.nombre,
    });

    res.json({
      token,
      usuario: { id: encontrado.id, usuario: encontrado.usuario, nombre: encontrado.nombre },
    });
  } catch (error) {
    console.error("Error en login:", error);
    res.status(500).json({ error: "Error interno al iniciar sesión." });
  }
});

app.get("/api/auth/me", requerirAuth, (req, res) => {
  res.json({ usuario: req.usuario });
});

// --- Ruta de Generación de Recetas con Groq ---

let modeloGroqCache = null;
let modelosDisponiblesCache = [];

async function obtenerModelosCandidatos() {
  if (modelosDisponiblesCache.length > 0) return modelosDisponiblesCache;

  const resModelos = await fetch("https://api.groq.com/openai/v1/models", {
    headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
  });

  if (!resModelos.ok) {
    throw new Error("No se pudieron consultar los modelos disponibles en Groq.");
  }

  const { data = [] } = await resModelos.json();
  const todosLosModelos = data.map((m) => m.id);
  const candidatos = todosLosModelos.filter(
    (id) => !/whisper|guard|tts|orpheus|playai|embed/i.test(id)
  );

  const preferencias = [
    "gpt-oss-120b",
    "gpt-oss-20b",
    "llama-3.3-70b",
    "llama-4-scout",
    "llama-4-maverick",
    "llama-3.1-8b-instant",
    "llama",
    "gemma",
    "mistral",
    "allam",
    "qwen",
  ];

  const ordenados = [];
  for (const pref of preferencias) {
    for (const id of candidatos) {
      if (id.toLowerCase().includes(pref) && !ordenados.includes(id)) {
        ordenados.push(id);
      }
    }
  }
  for (const id of candidatos) {
    if (!ordenados.includes(id)) {
      ordenados.push(id);
    }
  }

  modelosDisponiblesCache = ordenados;
  return modelosDisponiblesCache;
}

async function obtenerModeloGroq() {
  if (modeloGroqCache) return modeloGroqCache;
  const candidatos = await obtenerModelosCandidatos();
  if (candidatos.length === 0) {
    throw new Error("No hay modelos de chat disponibles en la cuenta de Groq.");
  }
  modeloGroqCache = candidatos[0];
  console.log("Modelo Groq seleccionado:", modeloGroqCache);
  return modeloGroqCache;
}

function repararJsonBasico(raw) {
  let texto = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]+/g, " ");

  // Escapa comillas dobles internas dentro de strings analizando carácter por carácter
  let resultado = "";
  let enString = false;
  let escapado = false;

  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];

    if (escapado) {
      resultado += ch;
      escapado = false;
      continue;
    }

    if (ch === "\\") {
      resultado += ch;
      escapado = true;
      continue;
    }

    if (ch === '"') {
      if (!enString) {
        enString = true;
        resultado += ch;
      } else {
        // Mira el siguiente carácter no vacío para saber si cierra el string o es una comilla interna
        let j = i + 1;
        while (j < texto.length && /\s/.test(texto[j])) j++;
        const siguiente = texto[j] || "";

        if (
          siguiente === ":" ||
          siguiente === "," ||
          siguiente === "]" ||
          siguiente === "}" ||
          siguiente === ""
        ) {
          enString = false;
          resultado += ch;
        } else {
          resultado += '\\"';
        }
      }
      continue;
    }

    if (ch === "\n" || ch === "\r") {
      resultado += enString ? " " : "\n";
      continue;
    }

    resultado += ch;
  }

  // Si quedó un string abierto al final, ciérralo
  if (enString) {
    resultado += '"';
  }

  // Elimina comas finales antes de } o ]
  resultado = resultado.replace(/,\s*([}\]])/g, "$1");

  // Balancea corchetes y llaves si la respuesta quedó truncada
  let llaves = 0;
  let corchetes = 0;
  let dentro = false;
  let esc = false;

  for (let i = 0; i < resultado.length; i++) {
    const c = resultado[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (c === "\\") {
      esc = true;
      continue;
    }
    if (c === '"') {
      dentro = !dentro;
      continue;
    }
    if (dentro) continue;
    if (c === "{") llaves++;
    else if (c === "}") llaves--;
    else if (c === "[") corchetes++;
    else if (c === "]") corchetes--;
  }

  while (corchetes > 0) {
    resultado += "]";
    corchetes--;
  }
  while (llaves > 0) {
    resultado += "}";
    llaves--;
  }

  return resultado;
}

function extraerListaRecetas(texto) {
  const sinBloques = String(texto || "")
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  const matchJson = sinBloques.match(/\{[\s\S]*\}/) || sinBloques.match(/\[[\s\S]*\]/);
  const baseTexto = matchJson ? matchJson[0] : sinBloques;

  let parsed;
  try {
    parsed = JSON.parse(baseTexto.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]+/g, " "));
  } catch {
    parsed = JSON.parse(repararJsonBasico(baseTexto));
  }

  const lista = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.recetas)
    ? parsed.recetas
    : Array.isArray(parsed.recipes)
    ? parsed.recipes
    : Array.isArray(parsed.platillos)
    ? parsed.platillos
    : null;

  if (!Array.isArray(lista) || lista.length === 0) {
    throw new Error("Formato de recetas inesperado.");
  }

  // Conserva solo recetas con título y pasos válidos
  const recetasValidas = lista.filter(
    (r) => r && typeof r === "object" && r.titulo && Array.isArray(r.pasos) && r.pasos.length > 0
  );

  if (recetasValidas.length === 0) {
    throw new Error("Formato de recetas inesperado.");
  }

  return recetasValidas;
}

function construirPrompts(listaLimpia, tiempo, enfoque, cantidad = 3, excluirTitulos = []) {
  const notaExclusion =
    excluirTitulos.length > 0
      ? `\n10. No repitas ninguno de estos platillos ya generados: ${excluirTitulos.join(", ")}.`
      : "";

  const promptSistema = `Eres un chef instructor experto en cocina práctica y aprovechamiento de ingredientes.
Responde ÚNICAMENTE con un objeto JSON válido (sin texto adicional ni bloques markdown) con la propiedad "recetas", que contenga un arreglo de exactamente ${cantidad} ${cantidad === 1 ? "receta distinta" : "recetas distintas"}, realistas y bien explicadas.
Reglas importantes:
1. Respeta siempre el enfoque nutricional ("${enfoque}") y el tiempo máximo ("${tiempo}").
2. Si el enfoque es "Vegetariano" y en la lista del usuario hay carnes, pollo o pescado (incluso si dicen PRIORITARIO), omítelos por completo y prepara ${cantidad === 1 ? "la receta" : "las recetas"} usando únicamente los ingredientes vegetarianos disponibles más básicos de despensa.
3. Si el enfoque es "Alto en proteínas", prioriza huevos, carnes, legumbres o lácteos disponibles.
4. Si el enfoque es "Baja en calorías", prioriza cocciones al vapor, a la plancha o salteados ligeros con poca grasa y porciones moderadas.
5. Si el tiempo es corto (ej. 15 minutos), usa técnicas rápidas (salteados, cortes delgados, tortillas, ingredientes previamente cocidos) para que el tiempo real no supere "${tiempo}".
6. Calcula cuántas porciones rinde cada receta según los ingredientes disponibles y ponlo en "porciones" (ej. "2 porciones", "3 porciones"), dejando "titulo" solo con el nombre del platillo.
7. Asigna en "dificultad" uno de estos valores: "Fácil", "Media" o "Difícil".
8. Procedimientos detallados sin quitar pasos: escribe exactamente 5 pasos en "pasos". Cada paso debe ser claro pero completo, indicando qué hacer, el corte o técnica, la intensidad del fuego (bajo, medio o alto), el tiempo aproximado en minutos de ese paso y qué señal visual indica que ya está listo. No uses comillas dobles dentro de los textos.
9. En "tip_chef" da un consejo práctico y concreto para mejorar el sabor o la textura.${notaExclusion}
Cada receta debe seguir exactamente esta estructura:
{
  "titulo": "Nombre atractivo del platillo",
  "descripcion": "Breve descripción apetitosa en 1 o 2 líneas",
  "tiempo_minutos": 20,
  "dificultad": "Fácil",
  "porciones": "2 porciones",
  "calorias_aprox": 420,
  "enfoque": "${enfoque}",
  "ingredientes_usados": ["2 huevos", "1 taza de tomate"],
  "ingredientes_extra": ["Sal y pimienta al gusto", "1 cda de aceite"],
  "pasos": [
    "Paso 1: prepara y corta los ingredientes...",
    "Paso 2: calienta el sartén a fuego medio durante 2 minutos...",
    "Paso 3: agrega y cocina...",
    "Paso 4: sazona, ajusta fuego y cocina...",
    "Paso 5: sirve y termina..."
  ],
  "tip_chef": "Un consejo breve para que quede mejor"
}`;

  const promptUsuario = `Ingredientes disponibles: ${listaLimpia.join(", ")}.
Tiempo máximo deseado: ${tiempo}.
Enfoque nutricional: ${enfoque}.
Cantidad de recetas requeridas: ${cantidad}.`;

  return { promptSistema, promptUsuario };
}

async function consultarGroqRecetas(modelo, promptSistema, promptUsuario) {
  const usaJsonObject = !/gpt-oss/i.test(modelo);
  const maxTokens = /qwen/i.test(modelo) ? 900 : 2400;

  const cuerpo = {
    model: modelo,
    temperature: 0.6,
    max_tokens: maxTokens,
    messages: [
      { role: "system", content: promptSistema },
      { role: "user", content: promptUsuario },
    ],
  };

  if (usaJsonObject) {
    cuerpo.response_format = { type: "json_object" };
  }

  const respuestaIA = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${GROQ_API_KEY}`,
    },
    body: JSON.stringify(cuerpo),
  });

  const dataIA = await respuestaIA.json();

  if (!respuestaIA.ok) {
    const detalle = dataIA?.error?.message || "Error al consultar la API de Groq.";
    const err = new Error(`Groq: ${detalle}`);
    err.statusCode = 502;
    throw err;
  }

  const textoRespuesta = dataIA.choices?.[0]?.message?.content || "";
  return extraerListaRecetas(textoRespuesta);
}

app.post("/api/recetas/generar", requerirAuth, async (req, res) => {
  try {
    if (!GROQ_API_KEY) {
      return res.status(500).json({ error: "Falta configurar GROQ_API_KEY en el servidor." });
    }

    const { ingredientes, tiempo = "30 minutos", enfoque = "Equilibrado" } = req.body;

    if (!Array.isArray(ingredientes) || ingredientes.length === 0) {
      return res.status(400).json({ error: "Agrega al menos un ingrediente disponible." });
    }

    const listaLimpia = [
      ...new Set(ingredientes.map((i) => String(i).trim()).filter(Boolean)),
    ].slice(0, 20);

    if (listaLimpia.length === 0) {
      return res.status(400).json({ error: "Los ingredientes ingresados no son válidos." });
    }

    const modeloPrincipal = await obtenerModeloGroq();
    const candidatos = await obtenerModelosCandidatos();
    const ordenIntento = [modeloPrincipal, ...candidatos.filter((m) => m !== modeloPrincipal)];

    let recetasAcumuladas = [];
    let modeloGanador = modeloPrincipal;
    let ultimoError = null;

    for (const modelo of ordenIntento) {
      try {
        const { promptSistema, promptUsuario } = construirPrompts(
          listaLimpia,
          tiempo,
          enfoque,
          3,
          []
        );
        const recetas = await consultarGroqRecetas(modelo, promptSistema, promptUsuario);
        recetasAcumuladas = recetas.slice(0, 3);
        modeloGanador = modelo;
        modeloGroqCache = modelo;
        break;
      } catch (err) {
        ultimoError = err;
        console.warn(`Intento con modelo ${modelo} falló:`, err.message);
        if (modelo === modeloGroqCache) {
          modeloGroqCache = null;
        }
      }
    }

    if (recetasAcumuladas.length === 0) {
      throw ultimoError || new Error("No se pudieron generar las recetas.");
    }

    // Completa hasta 3 recetas usando el mismo modelo ganador (evitando qwen por su tope OTPM)
    if (!/qwen/i.test(modeloGanador) && recetasAcumuladas.length < 3) {
      const faltantes = 3 - recetasAcumuladas.length;
      const titulosExistentes = recetasAcumuladas.map((r) => r.titulo).filter(Boolean);

      try {
        const { promptSistema, promptUsuario } = construirPrompts(
          listaLimpia,
          tiempo,
          enfoque,
          faltantes,
          titulosExistentes
        );
        const extra = await consultarGroqRecetas(modeloGanador, promptSistema, promptUsuario);
        for (const item of extra) {
          const esDuplicado = recetasAcumuladas.some(
            (r) => r.titulo?.trim().toLowerCase() === item.titulo?.trim().toLowerCase()
          );
          if (!esDuplicado && recetasAcumuladas.length < 3) {
            recetasAcumuladas.push(item);
          }
        }
      } catch (err) {
        console.warn("No se pudieron completar recetas faltantes:", err.message);
      }
    }

    res.json({ recetas: recetasAcumuladas });
  } catch (error) {
    console.error("Error al generar recetas:", error);
    const status = error.statusCode || 500;
    res.status(status).json({
      error:
        status === 502
          ? error.message
          : "No se pudieron generar las recetas en este momento. Intenta de nuevo.",
    });
  }
});

// --- Rutas de Recetas Guardadas (Persistencia en JSON por usuario) ---

app.get("/api/recetas/guardadas", requerirAuth, async (req, res) => {
  try {
    const todas = await leerJSON(RECETAS_FILE);
    const delUsuario = todas
      .filter((r) => r.usuario === req.usuario.usuario)
      .sort((a, b) => new Date(b.guardadoEn) - new Date(a.guardadoEn));

    res.json({ recetas: delUsuario });
  } catch (error) {
    console.error("Error al leer recetas guardadas:", error);
    res.status(500).json({ error: "No se pudieron cargar las recetas guardadas." });
  }
});

app.post("/api/recetas/guardadas", requerirAuth, async (req, res) => {
  try {
    const { receta } = req.body;
    if (!receta || !receta.titulo || !Array.isArray(receta.pasos)) {
      return res.status(400).json({ error: "Los datos de la receta son inválidos." });
    }

    const todas = await leerJSON(RECETAS_FILE);
    const yaExiste = todas.some(
      (r) =>
        r.usuario === req.usuario.usuario &&
        r.titulo.trim().toLowerCase() === receta.titulo.trim().toLowerCase()
    );

    if (yaExiste) {
      return res.status(409).json({ error: "Ya tienes guardada una receta con ese nombre." });
    }

    const nuevaGuardada = {
      ...receta,
      id: crypto.randomUUID(),
      usuario: req.usuario.usuario,
      guardadoEn: new Date().toISOString(),
    };

    todas.push(nuevaGuardada);
    await escribirJSON(RECETAS_FILE, todas);

    res.status(201).json({ mensaje: "Receta guardada correctamente.", receta: nuevaGuardada });
  } catch (error) {
    console.error("Error al guardar receta:", error);
    res.status(500).json({ error: "No se pudo guardar la receta." });
  }
});

app.delete("/api/recetas/guardadas/:id", requerirAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const todas = await leerJSON(RECETAS_FILE);
    const filtradas = todas.filter(
      (r) => !(r.id === id && r.usuario === req.usuario.usuario)
    );

    if (filtradas.length === todas.length) {
      return res.status(404).json({ error: "No se encontró la receta a eliminar." });
    }

    await escribirJSON(RECETAS_FILE, filtradas);
    res.json({ mensaje: "Receta eliminada correctamente." });
  } catch (error) {
    console.error("Error al eliminar receta:", error);
    res.status(500).json({ error: "No se pudo eliminar la receta." });
  }
});

// --- Ruta de estado y fallback para el Frontend ---

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", servicio: "SmartTaste API" });
});

app.use((req, res) => {
  if (req.path.startsWith("/api")) {
    return res.status(404).json({ error: "Endpoint no encontrado." });
  }
  res.sendFile(path.join(FRONTEND_DIR, "index.html"));
});

inicializarAlmacenamiento()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Servidor SmartTaste activo en http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("Error al iniciar almacenamiento:", err);
  });
