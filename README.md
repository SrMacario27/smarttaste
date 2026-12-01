# SmartTaste

Aplicación web para aprovechar los ingredientes que tienes en casa y generar recetas según el tiempo disponible y el enfoque nutricional, dando prioridad a los alimentos que están próximos a caducar para evitar desperdicios.

## Funciones principales

- Registro e inicio de sesión de usuarios con contraseñas encriptadas (SHA-256) y validación por token.
- Gestión de inventario de ingredientes con opción para marcar cuáles son prioritarios.
- Generación de 3 recetas mediante la API de Groq con ingredientes usados, faltantes, calorías aproximadas, tiempo y pasos de preparación.
- Lista automática de ingredientes faltantes con opción para copiarla al portapapeles.
- Recetario personal para guardar, revisar y eliminar recetas por cuenta.

## Tecnologías

- Frontend: HTML5, CSS3 y JavaScript.
- Backend: Node.js con Express.
- Inteligencia Artificial: API de Groq.
- Almacenamiento: Archivos JSON (`usuarios.json` y `recetas_guardadas.json`).
- Despliegue: GitHub y Render.

## Estructura de carpetas

```text
Proyecto Final-SmartTaste/
├── backend/
│   ├── data/                  # Base de datos local en JSON (usuarios y recetas)
│   ├── .env.example           # Ejemplo de variables de entorno
│   ├── package.json           # Dependencias y script de arranque
│   └── server.js              # Servidor Express, rutas API y entrega del frontend
├── frontend/
│   ├── app.js                 # Lógica de la interfaz y peticiones al servidor
│   ├── index.html             # Vistas de login, registro y planificador
│   └── styles.css             # Estilos y diseño responsivo
├── .gitignore
└── README.md
```

## Cómo ejecutarlo en local

1. Clona este repositorio y entra a la carpeta del proyecto:

   ```bash
   git clone [https://github.com/SrMacario27/smarttaste](https://github.com/SrMacario27/smarttaste)
   cd smarttaste
   ```

2. Entra a la carpeta `backend` e instala las dependencias:

   ```bash
   cd backend
   npm install
   ```

3. Crea un archivo `.env` dentro de `backend/` tomando como referencia `backend/.env.example`:

   ```env
   PORT=3000
   GROQ_API_KEY=tu_api_key_de_groq
   TOKEN_SECRET=clave_secreta_para_sesiones
   ```

4. Arranca el servidor:

   ```bash
   npm start
   ```

5. Abre `http://localhost:3000` en tu navegador. Puedes registrar una cuenta nueva o entrar con el usuario de prueba (`demo` / `1234`).

## Guía para desplegar el proyecto en Render

1. Sube el proyecto a un repositorio en GitHub (asegurándote de que `.env` esté listado en `.gitignore` para no exponer tus claves).
2. Entra a [render.com](https://render.com) e inicia sesión con tu cuenta de GitHub.
3. Haz clic en **New +** y selecciona **Web Service**.
4. Conecta el repositorio donde subiste el proyecto.
5. En la configuración del servicio coloca los siguientes datos:
   - **Root Directory:** `backend`
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
6. Baja a la sección **Environment Variables** y agrega:
   - `GROQ_API_KEY`: tu clave generada en Groq.
   - `TOKEN_SECRET`: una cadena de texto secreta para firmar las sesiones.
7. Haz clic en **Deploy Web Service** y espera a que termine la instalación. Una vez activo, Render te dará el enlace público de la aplicación.

## Capturas de pantalla

### Pantalla de inicio

![Inicio](screenshots/inicio1.png)

### Pantalla de inicio de sesión

![Inicio de sesión](screenshots/login2.png)

### Inventario con ejemplo cargado

![Inventario](screenshots/recetas-ejemplo3.png)

### Propuestas generadas por la IA

![Recetas generadas](screenshots/recetas-generadas4.png)
