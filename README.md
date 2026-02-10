# Sopranos

CLI-first customer support infrastructure. Handle support tickets from your terminal with AI-assisted replies.

## Live Demo Instance

A test instance is deployed and ready to use:

| Resource | Value |
|----------|-------|
| Server URL | `https://sopranos-server.hormo.workers.dev` |
| Project ID | `e4ab1282-7971-4bb1-9eeb-5736e6d80ea7` |
| API Key | `sk_3c077b933f5dee98559b367343de7ce0` |
| Project | Emailr (189 docs from docs.emailr.dev) |

### Quick Start with Test Instance

```bash
# Install CLI
npm install -g sopranos-cli

# Create config
mkdir -p ~/.sopranos

# Add config (copy this JSON to ~/.sopranos/config.json)
```

```json
{
  "version": 1,
  "project_id": "e4ab1282-7971-4bb1-9eeb-5736e6d80ea7",
  "project_name": "Emailr",
  "api_key": "sk_3c077b933f5dee98559b367343de7ce0",
  "server_url": "https://sopranos-server.hormo.workers.dev",
  "support_email": "support@emailr.dev",
  "docs": {
    "type": "mintlify",
    "url": "https://docs.emailr.dev",
    "local_path": "~/.sopranos/docs/emailr",
    "last_synced": null
  }
}
```

```bash
# Sync documentation (189 pages)
sopranos docs sync

# View inbox
sopranos inbox
```

## Features

- 📧 **Email Integration** - Receive customer emails as tickets via webhooks
- 🔍 **Documentation Search** - Index and search your docs locally with qmd
- 🤖 **AI-Assisted Replies** - Draft replies with OpenCode integration
- 📴 **Offline Support** - Work offline with local SQLite cache
- 🔄 **Sync** - Pull/push changes when back online

## Installation

```bash
npm install -g sopranos-cli
```

## Initialize Your Own Project

```bash
sopranos init --server-url https://sopranos-server.hormo.workers.dev
```

This will:
1. Prompt for your project name
2. Ask for your documentation URL (Mintlify sitemap)
3. Set up your support email
4. Create your project on the server
5. Download and index your documentation

## Commands

### View Your Inbox

```bash
# List all tickets
sopranos inbox

# View a specific ticket
sopranos inbox <ticket-id>

# Filter by status
sopranos inbox --status open
```

### Search Documentation

```bash
sopranos search "how to reset password"
```

Note: Search requires `qmd` to be installed: `npm install -g qmd`

### Reply to Tickets

```bash
# Open ticket in OpenCode for AI-assisted drafting
sopranos reply <ticket-id>

# Save a draft
sopranos reply <ticket-id> --draft "Your reply content here"
```

### Send Replies

```bash
sopranos send <ticket-id>
```

### Sync for Offline Work

```bash
# Pull latest tickets from server
sopranos pull

# Pull all tickets (ignore last sync)
sopranos pull --all

# Push local changes to server
sopranos push
```

### Update Documentation

```bash
sopranos docs sync
```

## Commands Reference

| Command | Description |
|---------|-------------|
| `sopranos init` | Initialize a new project |
| `sopranos inbox [id]` | View tickets or a specific ticket thread |
| `sopranos search <query>` | Search local documentation |
| `sopranos reply <id>` | Draft a reply with AI assistance |
| `sopranos send <id>` | Send the latest draft for a ticket |
| `sopranos pull` | Fetch tickets from server |
| `sopranos push` | Push local changes to server |
| `sopranos docs sync` | Re-download and re-index documentation |

## Configuration

Configuration is stored at `~/.sopranos/config.json`:

```json
{
  "version": 1,
  "project_id": "your-project-id",
  "project_name": "My Project",
  "api_key": "your-api-key",
  "server_url": "https://sopranos-server.hormo.workers.dev",
  "support_email": "support@yourcompany.com",
  "docs": {
    "type": "mintlify",
    "url": "https://docs.yourcompany.com",
    "local_path": "~/.sopranos/docs/my-project",
    "last_synced": "2024-01-15T12:00:00.000Z"
  }
}
```

## Deployment Configuration

The server is deployed on Cloudflare Workers with:

| Service | Resource ID |
|---------|-------------|
| D1 Database | `50e24a31-24b6-429c-943b-e98c06be6ec5` |
| R2 Bucket | `sopranos-storage` |
| KV Namespace | `ce76bc1efcb04f468eeafd42505caa9a` |

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for full deployment instructions.

## Local Data

Sopranos stores data locally for offline access:

- `~/.sopranos/config.json` - Project configuration
- `~/.sopranos/local.db` - SQLite cache for tickets and messages
- `~/.sopranos/docs/<project>/` - Downloaded documentation

## Prerequisites

- **Node.js** 18+ 
- **qmd** (optional) - For documentation search
  ```bash
  npm install -g qmd
  ```

## Architecture

Sopranos consists of two packages:

1. **sopranos-cli** - The command-line interface
2. **sopranos-server** - Cloudflare Workers API

The CLI communicates with the server for:
- Project creation and authentication
- Ticket synchronization
- Email sending via emailr.dev

## Development

```bash
# Clone the repo
git clone https://github.com/your-org/sopranos.git
cd sopranos

# Install dependencies
npm install

# Build all packages
npm run build

# Run tests
npm test

# Run CLI locally
node packages/cli/dist/index.js --help
```

## License

MIT
