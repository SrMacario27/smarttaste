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

async function obtenerModeloGroq() {
  if (modeloGroqCache) return modeloGroqCache;

  const resModelos = await fetch("https://api.groq.com/openai/v1/models", {
    headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
  });

  if (!resModelos.ok) return "llama-3.1-8b-instant";

  const { data = [] } = await resModelos.json();
  const ids = data
    .map((m) => m.id)
    .filter((id) => !/whisper|guard|tts|orpheus|playai|embed|r1|qwq/i.test(id));

  const preferencias = [
    "llama-3.3-70b",
    "llama-4-scout",
    "llama-4-maverick",
    "llama-3.1-8b-instant",
  ];

  for (const pref of preferencias) {
    const encontrado = ids.find((id) => id.toLowerCase().includes(pref));
    if (encontrado) {
      modeloGroqCache = encontrado;
      console.log("Modelo Groq seleccionado:", modeloGroqCache);
      return modeloGroqCache;
    }
  }

  modeloGroqCache = ids[0] || "llama-3.1-8b-instant";
  console.log("Modelo Groq seleccionado:", modeloGroqCache);
  return modeloGroqCache;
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

    const promptSistema = `Eres un chef experto en cocina práctica y aprovechamiento de ingredientes.
Responde ÚNICAMENTE con un objeto JSON válido (sin texto adicional ni bloques markdown) con la propiedad "recetas", que contenga un arreglo de exactamente 3 recetas distintas y realistas.
Reglas importantes:
1. Respeta siempre el enfoque nutricional ("${enfoque}") y el tiempo máximo ("${tiempo}").
2. Si el enfoque es "Vegetariano" y en la lista del usuario hay carnes, pollo o pescado (incluso si dicen PRIORITARIO), omítelos por completo y prepara las 3 recetas usando únicamente los ingredientes vegetarianos disponibles más básicos de despensa.
3. Si el enfoque es "Alto en proteínas", prioriza huevos, carnes, legumbres o lácteos disponibles.
4. Si el tiempo es corto (ej. 15 minutos), usa técnicas rápidas (salteados, cortes delgados, tortillas, ingredientes previamente cocidos) para que el tiempo real no supere "${tiempo}".
Cada receta debe seguir exactamente esta estructura:
{
  "titulo": "Nombre atractivo del platillo",
  "descripcion": "Breve descripción apetitosa en 1 o 2 líneas",
  "tiempo_minutos": 20,
  "dificultad": "Fácil",
  "calorias_aprox": 420,
  "enfoque": "${enfoque}",
  "ingredientes_usados": ["2 huevos", "1 taza de tomate"],
  "ingredientes_extra": ["Sal y pimienta al gusto", "1 cda de aceite"],
  "pasos": ["Paso 1 claro...", "Paso 2 claro..."],
  "tip_chef": "Un consejo breve para que quede mejor"
}`;

    const promptUsuario = `Ingredientes disponibles: ${listaLimpia.join(", ")}.
Tiempo máximo deseado: ${tiempo}.
Enfoque nutricional: ${enfoque}.`;

    const modeloActivo = await obtenerModeloGroq();

    const respuestaIA = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: modeloActivo,
        temperature: 0.7,
        messages: [
          { role: "system", content: promptSistema },
          { role: "user", content: promptUsuario },
        ],
      }),
    });

    const dataIA = await respuestaIA.json();

    if (!respuestaIA.ok) {
      modeloGroqCache = null;
      const detalle = dataIA?.error?.message || "Error al consultar la API de Groq.";
      console.error("Error Groq:", detalle);
      return res.status(502).json({ error: `Groq: ${detalle}` });
    }

    const textoRespuesta = dataIA.choices?.[0]?.message?.content || "";
    const matchJson = textoRespuesta.match(/\{[\s\S]*\}/);
    if (!matchJson) {
      throw new Error("La IA no devolvió un JSON válido.");
    }

    const parsed = JSON.parse(matchJson[0]);

    if (!Array.isArray(parsed.recetas)) {
      throw new Error("Formato de recetas inesperado.");
    }

    res.json({ recetas: parsed.recetas });
  } catch (error) {
    console.error("Error al generar recetas:", error);
    res.status(500).json({
      error: "No se pudieron generar las recetas en este momento. Intenta de nuevo.",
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
