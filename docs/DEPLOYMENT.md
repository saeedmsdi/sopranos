# Sopranos Deployment Guide

This guide walks you through deploying Sopranos for production use.

## Current Production Deployment

The following resources are deployed on Cloudflare (lindo.ai account):

| Resource | ID/URL |
|----------|--------|
| Worker URL | `https://sopranos-server.hormo.workers.dev` |
| D1 Database | `50e24a31-24b6-429c-943b-e98c06be6ec5` |
| R2 Bucket | `sopranos-storage` |
| KV Namespace | `ce76bc1efcb04f468eeafd42505caa9a` |

### Test Project (Emailr)

| Field | Value |
|-------|-------|
| Project ID | `e4ab1282-7971-4bb1-9eeb-5736e6d80ea7` |
| API Key | `sk_3c077b933f5dee98559b367343de7ce0` |
| Docs URL | `https://docs.emailr.dev` |
| Pages Indexed | 189 |

## Prerequisites

- Node.js 18+
- Cloudflare account (free tier works)
- Wrangler CLI: `npm install -g wrangler`
- emailr.dev account (for email integration)

## Step 1: Deploy the Server

### 1.1 Login to Cloudflare

```bash
wrangler login
```

### 1.2 Create D1 Database

```bash
cd packages/server

# Create the database
wrangler d1 create sopranos-db

# Note the database ID from the output
```

### 1.3 Update wrangler.toml

Edit `packages/server/wrangler.toml` and replace the placeholder database ID:

```toml
[[d1_databases]]
binding = "DB"
database_name = "sopranos-db"
database_id = "YOUR_DATABASE_ID_HERE"
```

### 1.4 Create Database Schema

```bash
wrangler d1 execute sopranos-db --file=./schema.sql
```

### 1.5 Create R2 Bucket

```bash
wrangler r2 bucket create sopranos-storage
```

### 1.6 Create KV Namespace

```bash
wrangler kv:namespace create CACHE

# Note the namespace ID and update wrangler.toml
```

### 1.7 Set Environment Secrets

```bash
# Get these from emailr.dev dashboard
wrangler secret put EMAILR_API_KEY
wrangler secret put EMAILR_WEBHOOK_SECRET
```

### 1.8 Deploy

```bash
wrangler deploy
```

Note your worker URL (e.g., `https://sopranos-server.your-account.workers.dev`)

## Step 2: Configure emailr.dev

### 2.1 Create a Domain

In emailr.dev dashboard:
1. Add your domain (e.g., `support.yourcompany.com`)
2. Configure DNS records as instructed

### 2.2 Set Up Webhook

Configure the inbound webhook to point to your worker:

```
POST https://sopranos-server.your-account.workers.dev/api/email/inbound
```

### 2.3 Get API Credentials

From emailr.dev dashboard, copy:
- API Key
- Webhook Secret

These should match what you set in Step 1.7.

## Step 3: Install and Configure CLI

### 3.1 Install CLI

```bash
npm install -g sopranos-cli
```

### 3.2 Initialize Project

```bash
sopranos init
```

When prompted:
- **Project name**: Your project name
- **Documentation URL**: Your Mintlify docs URL (e.g., `https://docs.yourcompany.com`)
- **Support email**: The email address configured in emailr.dev
- **Server URL**: Your deployed worker URL

### 3.3 Verify Setup

```bash
# Check your inbox (should be empty initially)
sopranos inbox

# Search your docs
sopranos search "getting started"
```

## Step 4: Test the Flow

### 4.1 Send a Test Email

Send an email to your support address (e.g., `support@yourcompany.com`)

### 4.2 Check Inbox

```bash
sopranos pull
sopranos inbox
```

You should see the test ticket.

### 4.3 Reply to Ticket

```bash
# View the ticket
sopranos inbox <ticket-id>

# Draft a reply
sopranos reply <ticket-id> --draft "Thanks for reaching out! How can I help?"

# Send the reply
sopranos send <ticket-id>
```

## Environment Variables Reference

### Server (Cloudflare Worker)

| Variable | Description |
|----------|-------------|
| `EMAILR_API_KEY` | emailr.dev API key |
| `EMAILR_WEBHOOK_SECRET` | emailr.dev webhook secret |

### CLI (Local)

Configuration stored at `~/.sopranos/config.json`:

| Field | Description |
|-------|-------------|
| `server_url` | Your deployed worker URL |
| `api_key` | Project API key (generated on init) |
| `docs.url` | Your documentation URL |

## Troubleshooting

### "Cannot connect to server"

- Verify your worker is deployed: `wrangler tail`
- Check the server URL in your config

### "Authentication failed"

- Your API key may be invalid
- Run `sopranos init` to reconfigure

### "No documentation indexed"

- Run `sopranos docs sync`
- Ensure qmd is installed: `npm install -g qmd`

### Emails not appearing

- Check emailr.dev webhook logs
- Verify webhook URL is correct
- Check worker logs: `wrangler tail`

## Production Checklist

- [ ] D1 database created and schema applied
- [ ] R2 bucket created
- [ ] KV namespace created
- [ ] Environment secrets set
- [ ] Worker deployed
- [ ] emailr.dev domain configured
- [ ] Webhook URL set in emailr.dev
- [ ] CLI installed and initialized
- [ ] Test email flow verified
