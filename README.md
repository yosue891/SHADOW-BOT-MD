# SHADOW-BOT-MD 🌌

<p align="center">
  <img src="https://files.catbox.moe/tep16z.jpg" width="260px" alt="SHADOW-BOT-MD" />
</p>

> Bot de WhatsApp Multi-Device rápido, ligero y modular, desarrollado con **Baileys** y respaldado por **SQLite (WAL)** para sesiones, base de datos, traducciones y subbots.

<p align="center">
  <img src="https://img.shields.io/badge/Status-Activo-22c55e?style=flat" alt="Status" />
  <img src="https://img.shields.io/badge/Node.js-v22%2B-16a34a?style=flat&logo=nodedotjs&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/Database-SQLite%20WAL-2563eb?style=flat&logo=sqlite&logoColor=white" alt="SQLite" />
  <img src="https://img.shields.io/badge/Baileys-WhatsApp%20MD-0f172a?style=flat&logo=whatsapp&logoColor=25D366" alt="Baileys" />
</p>

<p align="center">
  <a href="https://github.com/yosue891/SHADOW-BOT-MD">
    <img src="https://img.shields.io/github/stars/yosue891/SHADOW-BOT-MD?style=for-the-badge&color=1E90FF&logo=github" alt="Stars" />
  </a>
  <a href="https://github.com/yosue891">
    <img src="https://img.shields.io/github/followers/yosue891?style=for-the-badge&color=0f172a&logo=github" alt="Followers" />
  </a>
  <a href="https://whatsapp.com/channel/0029VbArz9fAO7RGy2915k3O">
    <img src="https://img.shields.io/badge/Canal-WhatsApp-16a34a?style=for-the-badge&logo=whatsapp&logoColor=white" alt="Canal" />
  </a>
</p>

> [!WARNING]
> **SHADOW-BOT-MD** es un proyecto independiente y no está afiliado a WhatsApp Inc. El uso indebido puede ocasionar restricciones en tu cuenta; úsalo bajo tu propia responsabilidad.

---

## ✨ Características

- ⚡ **Motor optimizado** — Despacho de comandos O(1), carga paralela de plugins y cachés acotados en memoria.
- 🗄️ **Persistencia en SQLite (WAL)** — Base de datos, sesiones Baileys, subbots y caché de idiomas unificados en `database/shadow.sqlite` con migración automática desde `database.json`.
- 🤖 **Sub-Bots multiusuario** — Vinculación por código QR o código de 8 dígitos (`--qr` / `--code`).
- 🛡️ **Administración de grupos** — Bienvenida/despedida con tarjetas y audio, antilink, modoadmin, mute y detección de eventos.
- 📥 **Descargas y multimedia** — YouTube, TikTok, Spotify, Pinterest, stickers, audio y herramientas de imagen.
- 🧠 **IA, juegos y economía** — Chatbots integrados, sistema RPG/gacha, tienda y traducción automática multi-idioma.

---

## 📋 Requisitos

| Requisito | Versión / Nota |
|---|---|
| **Git** | Cualquier versión reciente |
| **Node.js** | `>= 22.5.0` (incluye `node:sqlite` nativo) |
| **FFmpeg** | Para audio, video y stickers |
| **ImageMagick** *(opcional)* | Conversión avanzada de stickers |

<p>
  <a href="https://git-scm.com/downloads"><img src="https://img.shields.io/badge/Git-0f172a?style=flat&logo=git&logoColor=F05032" alt="Git" /></a>
  <a href="https://nodejs.org/en/download"><img src="https://img.shields.io/badge/Node.js-1e3a8a?style=flat&logo=nodedotjs&logoColor=white" alt="Node.js" /></a>
  <a href="https://ffmpeg.org/download.html"><img src="https://img.shields.io/badge/FFmpeg-14532d?style=flat&logo=ffmpeg&logoColor=white" alt="FFmpeg" /></a>
</p>

---

## 🚀 Instalación

<details>
<summary><strong>📱 Termux (Android)</strong></summary>

```bash
termux-setup-storage
pkg update && pkg upgrade -y
pkg install -y git nodejs ffmpeg imagemagick
git clone https://github.com/yosue891/SHADOW-BOT-MD.git
cd SHADOW-BOT-MD
npm install
npm start
```

Para volver a iniciarlo tras cerrar Termux:

```bash
cd SHADOW-BOT-MD && npm start
```

</details>

<details>
<summary><strong>🐧 Linux / Ubuntu / VPS</strong></summary>

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y git nodejs npm ffmpeg imagemagick
git clone https://github.com/yosue891/SHADOW-BOT-MD.git
cd SHADOW-BOT-MD
npm install
npm start
```

Con **PM2** en segundo plano:

```bash
npm install -g pm2
pm2 start ecosystem.config.cjs
```

</details>

<details>
<summary><strong>🪟 Windows</strong></summary>

```powershell
git clone https://github.com/yosue891/SHADOW-BOT-MD.git
cd SHADOW-BOT-MD
npm install
npm start
```

> [!TIP]
> Puedes iniciar directamente con `node src/index.js --qr` o `node src/index.js --code`.

</details>

---

## ⌘ Comandos Principales

| Categoría | Comandos |
|---|---|
| 📌 **Info** | `.menu` `.ping` `.estado` `.infobot` |
| 📥 **Descargas** | `.play` `.ytmp3` `.ytmp4` `.tiktok` `.spotify` `.pinterest` |
| 🛡️ **Grupos** | `.welcome` `.antilink` `.kick` `.mute` `.invocar` `.fantasmas` |
| 🎨 **Stickers** | `.sticker` `.toimg` `.robar` `.qc` `.brat` |
| 🧠 **IA** | `.gemini` `.copilot` `.venice` `.simi` |
| 💰 **Economía & RPG** | `.reg` `.perfil` `.work` `.aventura` `.rw` `.harem` |
| 🤖 **Sub-Bots** | `.qr` `.code` `.listbots` `.setprimary` |
| 👑 **Owner** | `.idioma` `.setreply` `.addowner` `.dsowner` `.bcgc` |

---

## 👑 Creador y Colaboradores

<div align="center">
  <a href="https://github.com/yosue891">
    <img src="https://github.com/yosue891.png" width="110" height="110" alt="Yosue" />
  </a>
  <p><strong>Yosue</strong> — Creador de SHADOW-BOT-MD</p>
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

## 📄 Licencia

Distribuido bajo la licencia **MIT**. Consulta los términos en el repositorio.
