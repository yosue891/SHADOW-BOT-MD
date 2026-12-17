## SHADOW-BOT-MD

> Bot de WhatsApp Multi-Device modular y de alto rendimiento, construido sobre Baileys y respaldado por SQLite (WAL) para persistencia unificada de datos, sesiones y sub-bots.

<p align="center">
  <img src="https://files.catbox.moe/tep16z.jpg" width="220px" alt="SHADOW-BOT-MD" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-22%2B-0f172a?style=flat&logo=nodedotjs&logoColor=22c55e" alt="Node.js" />
  <img src="https://img.shields.io/badge/SQLite-WAL-0f172a?style=flat&logo=sqlite&logoColor=38bdf8" alt="SQLite" />
  <img src="https://img.shields.io/badge/Baileys-Multi--Device-0f172a?style=flat&logo=whatsapp&logoColor=25D366" alt="Baileys" />
  <img src="https://img.shields.io/badge/License-MIT-0f172a?style=flat" alt="License" />
</p>

---

### Características

- Vinculación mediante código QR o código de emparejamiento de 8 dígitos
- Persistencia centralizada en SQLite (WAL) con migración automática desde `database.json`
- Arquitectura modular con despacho de comandos indexado e invalidación de caché por eventos
- Soporte multiusuario para sub-bots con prefijos y configuración independiente
- Gestión de grupos (bienvenida, antilink, moderación, modo administrador y control de roles)
- Descargas multimedia, generación de stickers, traducción automática e integraciones de IA

---

### Requisitos

- Git
- Node.js v22.5+ (`node:sqlite` integrado)
- FFmpeg

<p>
  <a href="https://git-scm.com/downloads"><img src="https://img.shields.io/badge/Git-0f172a?style=flat&logo=git&logoColor=ef4444" alt="Git" /></a>
  <a href="https://nodejs.org/en/download"><img src="https://img.shields.io/badge/Node.js-1e3a8a?style=flat&logo=nodedotjs&logoColor=white" alt="Node.js" /></a>
  <a href="https://ffmpeg.org/download.html"><img src="https://img.shields.io/badge/FFmpeg-14532d?style=flat&logo=ffmpeg&logoColor=white" alt="FFmpeg" /></a>
  <a href="https://code.visualstudio.com/"><img src="https://img.shields.io/badge/VSCode-2563eb?style=flat&logo=visual-studio-code&logoColor=white" alt="VSCode" /></a>
</p>

---

### Instalación

#### Linux / Termux / Ubuntu

```bash
apt update && apt install -y git nodejs ffmpeg
git clone https://github.com/yosue891/SHADOW-BOT-MD.git
cd SHADOW-BOT-MD
npm install
npm start
```

#### Windows

```powershell
git clone https://github.com/yosue891/SHADOW-BOT-MD.git
cd SHADOW-BOT-MD
npm install
npm start
```

#### Producción con PM2

```bash
npm install -g pm2
pm2 start ecosystem.config.cjs
```

---

### Opciones de inicio

```bash
node src/index.js --qr
node src/index.js --code
```

---

### Panel Web de Sub-Bots (`Web-shadow`)

El bot incluye una API HTTP integrada (`lib/web-api.js`) que se conecta con el panel [`Web-shadow`](https://github.com/yosue891/Web-shadow) para:

- Registro e inicio de sesión de usuarios con número de teléfono (contraseña + OTP opcional por WhatsApp)
- Vinculación de Sub-Bots mediante código de 8 dígitos o código QR
- Activar o desactivar comandos, alias y categorías completas por Sub-Bot
- Activar o desactivar cada Sub-Bot de forma independiente en los grupos deseados (modo lista negra o solo grupos permitidos)
- Configurar nombre, prefijo, banner y ajustes del Sub-Bot (`self`, `gponly`, `antiPrivate`, `antiSpam`, `autoread`, `restrict`)

Copia `.env.example` a `.env` y define `WEB_API_KEY` (y opcionalmente `WEB_API_PORT`, por defecto `3001`, y `OWNER_SETUP_CODE`). Si colocas el build de `Web-shadow` en `../Web-shadow/dist` o `./web/dist` (o configuras `WEB_PANEL_DIR`), el bot servirá el panel directamente en el mismo puerto.

---

### Aviso

Este software es un proyecto independiente y no está afiliado ni respaldado por WhatsApp LLC. El uso del servicio es responsabilidad exclusiva del operador.

---

### Creador y Colaboradores

<div align="center">
  <a href="https://github.com/yosue891">
    <img src="https://github.com/yosue891.png" width="110" height="110" alt="Yosue" />
  </a>
  <p><strong>Yosue</strong> — Creador</p>
</div>

<p align="center">
  <a href="https://github.com/toZyn"><img src="https://github.com/toZyn.png" width="52" height="52" alt="toZyn" /></a>
  <a href="https://github.com/naut21"><img src="https://github.com/naut21.png" width="52" height="52" alt="naut21" /></a>
  <a href="https://github.com/GianPoolS"><img src="https://github.com/GianPoolS.png" width="52" height="52" alt="GianPoolS" /></a>
  <a href="https://github.com/DevZylJx"><img src="https://github.com/DevZylJx.png" width="52" height="52" alt="DevZylJx" /></a>
  <a href="https://github.com/Andresv27728"><img src="https://github.com/Andresv27728.png" width="52" height="52" alt="Andresv27728" /></a>
  <a href="https://github.com/dvwilker"><img src="https://github.com/dvwilker.png" width="52" height="52" alt="dvwilker" /></a>
</p>

---

### Licencia

Distribuido bajo licencia **MIT**.
