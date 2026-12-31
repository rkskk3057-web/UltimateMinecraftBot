# Ultimate Minecraft Bot Platform (Java + Bedrock Edition)

A modular, open-source Minecraft bot management platform supporting **both** Minecraft **Java Edition** (`mineflayer` + `mineflayer-pathfinder`) and **Bedrock Edition** (`bedrock-protocol`) through independent engine adapters, a shared management layer, SQLite persistence, REST API, Socket.IO real-time updates, and a dark Minecraft-inspired dashboard.

> **Responsible Use Notice:** Connect only to servers you own or are explicitly authorized to automate. Offline-mode connections must only be used on servers explicitly configured for offline mode. This platform never bypasses Microsoft authentication, CAPTCHAs, or anti-cheat protections.

---

## Key Features

- **Independent Java Engine** (`src/engines/java/`): `mineflayer` + `mineflayer-pathfinder` with Vanilla, Paper, Purpur, Spigot, Bukkit, Fabric support (and limited Forge compatibility).
- **Independent Bedrock Engine** (`src/engines/bedrock/`): `bedrock-protocol` (pinned to `3.59.0` to avoid git-only dependencies under npm 12) with honest capability boundaries — unsupported features return `UNSUPPORTED_CAPABILITY` instead of faking parity.
- **Unified Bot Manager**: Lifecycle controls (`start`, `stop`, `restart`, `pause`, `resume`), bot groups, bulk `start-all`/`stop-all`, concurrency & resource limits, reconnect backoff, and error isolation.
- **15 Built-in Behaviour Profiles**: AFK, Survival, Explorer, Follower, Guard, Farmer, Miner, Fishing, Builder Assistant, Inventory Manager, Social, Chat, SMP Assistant, PvE Training, and Custom (all editable & duplicable).
- **Movement & Navigation**: WASD, jump, sprint, sneak, look, follow player, goto coordinates, return home, and group controls.
- **Survival Automation & Task Queue**: SQLite-backed priority queue with pause/resume/cancel and handlers for eat, collect, craft, fish, inventory categorization, goto, home, chat, and wait.
- **Chat Automation**: Welcome templates, auto-replies, command triggers, player filters, cooldowns, and anti-spam interval floors (≥ 30s).
- **Event Automation & Local Rule-Based AI**: 16 supported events mapped to configurable actions with cooldowns, plus a local rule-based decision engine logging every choice (no paid AI APIs required).
- **Internal `/bot` Command Console**: Built-in console drawer and API endpoint (`/api/commands`) with history, validation, permission checks, and plugin-registered custom commands.
- **Modular Plugin System**: Manifest validation (`plugin.json`), dependency checking, enable/disable toggles, config storage, error isolation, and sample `welcome-banner` plugin (`/bot greet`).
- **Sandboxed Workflow Scripting**: Restricted `node:vm` execution with static blocklist checks, 2s timeout, starter templates, variables, and run history.
- **SQLite Database & Backups**: Built-in `node:sqlite` (zero native compile issues), WAL mode, migrations, `VACUUM INTO` snapshot backups, restore (with pre-restore snapshot), and JSON import/export.
- **Security**: Localhost binding (`127.0.0.1`) by default, optional `bcryptjs` dashboard login, SHA-256 hashed API keys, Helmet CSP headers, CORS restriction, Zod validation, and rate limiting.
- **Dashboard (`public/`)**: Responsive dark UI with emerald accents covering all 19 sections + Bot Detail modal + live Socket.IO streaming.

---

## Project Structure

```text
UltimateMinecraftBot/
├── src/
│   ├── index.js               # Entry point & graceful shutdown
│   ├── app.js                 # Express 5 + Socket.IO bootstrap
│   ├── config/                # Env + JSON config loader
│   ├── database/              # node:sqlite DB, schema migrations, seed profiles, backups
│   ├── security/              # AuthService (bcrypt, sessions, API keys) & Zod schemas
│   ├── monitoring/            # CPU/RAM/latency sampling & diagnostics
│   ├── engines/
│   │   ├── BaseEngine.js      # Shared contract & capability checks
│   │   ├── java/              # Independent Mineflayer + Pathfinder engine
│   │   └── bedrock/           # Independent bedrock-protocol engine
│   ├── bots/                  # BotInstance wrapper
│   ├── managers/              # BotManager & ServerManager
│   ├── navigation/            # Unified movement & coordinate navigation
│   ├── behaviours/            # 15+ behaviour profiles CRUD service
│   ├── automation/            # Priority TaskQueue & survival handlers
│   ├── ai/                    # Local rule-based BehaviourAI + decision logs
│   ├── events/                # EventBus & EventAutomationService
│   ├── chat/                  # Anti-spam ChatAutomation engine
│   ├── commands/              # Internal /bot command console service
│   ├── plugins/               # PluginManager + manifest validation
│   ├── scripts/               # Sandboxed node:vm ScriptEngine
│   ├── api/                   # REST API router & OpenAPI-style /api/docs
│   └── utils/                 # Errors, logger (Winston), helpers
├── public/                    # Responsive dark dashboard (19 views + Bot Detail)
├── plugins/welcome-banner/    # Working sample plugin (/bot greet)
├── config/default.json        # Default resource limits & safety config
├── scripts/setup-wizard.js    # Interactive setup & env check
├── tests/                     # Automated unit, protocol & REST API tests
├── Dockerfile
├── docker-compose.yml
├── .env.example
└── package.json
```

---

## Installation

### Prerequisites
- **Node.js >= 22.5.0** (uses built-in `node:sqlite`)
- **npm >= 10**

### Linux / macOS
```bash
git clone <your-repo> UltimateMinecraftBot
cd UltimateMinecraftBot
npm install
npm run setup        # Optional interactive .env wizard
npm start
```

### Windows (PowerShell)
```powershell
git clone <your-repo> UltimateMinecraftBot
cd UltimateMinecraftBot
npm install
npm run setup
npm start
```

### Docker
```bash
cp .env.example .env
docker compose up --build -d
```
Access the dashboard at `http://127.0.0.1:3000`.

### Android (Termux) Compatibility Assessment
- **Core backend, dashboard, REST API, SQLite (`node:sqlite`), and Java Edition (`mineflayer`)**: Compatible when running Node.js >= 22.5 in Termux.
- **Bedrock Edition (`bedrock-protocol`)**: **Limited / manual setup required.** `raknet-native` does not ship prebuilt Android ARM64 binaries, so compiling requires `clang`, `cmake`, `make`, and Python, or switching to pure-JS `jsp-raknet`. Expect higher battery/RAM usage on mobile devices.

---

## Startup & Dashboard Access

```bash
npm start            # Production start (http://127.0.0.1:3000)
npm run dev          # Auto-reload during development
npm run setup -- --check-only   # Verify environment & engines
npm test             # Run automated unit, engine, and API tests
```

By default, the dashboard binds strictly to **`http://127.0.0.1:3000`**. To require login credentials (recommended before exposing beyond localhost), set in `.env`:
```env
DASHBOARD_AUTH_ENABLED=true
ADMIN_USERNAME=admin
ADMIN_PASSWORD=your-strong-password
```

---

## Java vs Bedrock Compatibility Matrix

| Feature | Java (`mineflayer`) | Bedrock (`bedrock-protocol`) | Notes |
|---|---|---|---|
| Server connection & version config | Supported | Supported | Independent adapters |
| Authorized offline & Microsoft auth | Supported | Supported | Never bypasses auth |
| Player detection & join/leave events | Supported | Supported | Bedrock uses `player_list` packets |
| Chat send/receive & automation | Supported | Supported | Cooldowns & anti-spam guards |
| Movement controls (WASD/jump/look) | Supported | Supported | Bedrock uses `move_player` packets |
| Full A* block pathfinding | Supported | Unsupported | Java uses `mineflayer-pathfinder` |
| Direct coordinate goto / follow | Supported | Limited | Bedrock steers straight-line only |
| Entity tracking | Supported | Supported | Radius-sorted nearby entities |
| Dimension tracking | Supported | Supported | Overworld / Nether / End |
| Block lookup & biome queries | Supported | Unsupported | Needs full chunk state machine |
| Inventory monitoring | Supported | Limited | Bedrock is read-only best-effort |
| Crafting / furnace / chest / farming / fishing | Supported | Unsupported | Java authorized test envs only |
| Auto-reconnect & error isolation | Supported | Supported | Configurable attempt limits |

---

## Backups & Updates

- **Manual backup**: Click **Database & Backup → Create Backup Now** or `POST /api/database/backups`.
- **Automatic backups**: Enabled by default every `BACKUP_INTERVAL_MINUTES` (default 60 min), retaining the latest `BACKUP_KEEP_COUNT` snapshots in `./backups/`.
- **Restore**: Restoring automatically creates a `pre-restore` snapshot first.
- **JSON export/import**: Available via `GET /api/database/export` and `POST /api/database/import` (credentials and password hashes are excluded).
- **Updating**: Stop the app, create a backup, pull new code, run `npm install`, and run `npm start` (SQLite migrations run automatically).

---

## Troubleshooting

- **`raknet-native` binding missing on Linux 6+**: `src/engines/bedrock/loadProtocol.js` automatically links `prebuilds/linux-5-x64` to `linux-6-x64`. Ensure the `node_modules/raknet-native/prebuilds` directory is writable.
- **`EALLOWGIT` on npm 12+**: `bedrock-protocol` is intentionally pinned to `3.59.0` (registry-only dependencies). Do not upgrade to versions introducing raw `github:` dependencies unless you explicitly allow git fetches.
- **Connection refused / timeout**: Verify the target server is running, matches the bot edition/port (`25565` TCP for Java, `19132` UDP for Bedrock), and permits offline-mode if using `offline` auth.
- **Version mismatch**: Specify the exact Minecraft version (e.g., `1.21.4`) instead of `auto`.
