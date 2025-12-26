# Discord Bot Setup Guide

## What This Bot Does

This is a **dumb message pipe**. It:
1. Listens to messages in a specific Discord channel
2. Extracts user ID, username, message, timestamp
3. POSTs the data to the Forge web trigger
4. Reacts with ✅ if successful, ❌ if failed

**It does NOT:**
- Process or analyze messages
- Store any data
- Make decisions
- Implement workflows
- Remember anything

## Prerequisites

1. **Discord Developer Account**: https://discord.com/developers/applications
2. **Node.js 18+**: Installed on your system

## Step 1: Create Discord Application

1. Go to https://discord.com/developers/applications
2. Click **"New Application"**
3. Name it "SuperFlow Complaint Bot"
4. Click **"Create"**

## Step 2: Create Bot User

1. In your application, go to **"Bot"** tab (left sidebar)
2. Click **"Add Bot"** → **"Yes, do it!"**
3. Under "Token", click **"Reset Token"** and copy it (save it securely)
4. Scroll down to **"Privileged Gateway Intents"**:
   - Enable **"Message Content Intent"** ✅
5. Click **"Save Changes"**

## Step 3: Invite Bot to Your Server

1. Go to **"OAuth2"** tab → **"URL Generator"**
2. Select scopes:
   - ✅ `bot`
3. Select bot permissions:
   - ✅ `Read Messages/View Channels`
   - ✅ `Send Messages`
   - ✅ `Add Reactions`
4. Copy the generated URL at the bottom
5. Open URL in browser and add bot to your server

## Step 4: Get Channel ID

1. In Discord, enable **Developer Mode**:
   - Settings → Advanced → Developer Mode ✅
2. Go to your server
3. Create a channel called `#complaints` (or use existing)
4. Right-click the channel → **"Copy Channel ID"**

## Step 5: Configure Environment

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```

2. Edit `.env` with your values:
   ```env
   DISCORD_BOT_TOKEN=YOUR_BOT_TOKEN_FROM_STEP_2
   DISCORD_CHANNEL_ID=YOUR_CHANNEL_ID_FROM_STEP_4
   FORGE_WEBHOOK_URL=https://your-site.atlassian.net/gateway/api/webhook/YOUR_WEBHOOK_ID
   ```

## Step 6: Install Dependencies

```bash
npm install
```

## Step 7: Run the Bot

```bash
npm start
```

You should see:
```
Starting Discord bot...
============================================================
Discord Bot Connected
============================================================
Logged in as: SuperFlow Complaint Bot#1234
Bot ID: 123456789012345678
Listening to channel: 987654321098765432
Forwarding to: https://your-site.atlassian.net/gateway/api/...
============================================================
```

## Testing

1. In Discord, go to the `#complaints` channel
2. Type a message:
   ```
   My cab arrived late and went to the wrong address!
   ```
3. The bot should:
   - React with ✅
   - Log in terminal:
     ```
     [messageCreate] New complaint detected
       User: YourUsername (123456789)
       Channel: complaints
       Message: My cab arrived late and went to the wrong address!
     [forwardToForge] Sending to Forge: {...}
     [forwardToForge] Forge response: { status: 'received', ... }
     ```

## Troubleshooting

### Bot doesn't respond
- Check bot has **Message Content Intent** enabled
- Verify `DISCORD_CHANNEL_ID` matches the channel you're typing in
- Check bot has permission to **Read Messages** and **Add Reactions**

### "Missing Access" error
- Invite bot to server again with correct permissions
- Check bot role is not below a role that denies permissions

### Forge webhook fails
- Verify `FORGE_WEBHOOK_URL` is correct (run `forge webtrigger`)
- Ensure Forge app is deployed (`forge tunnel` or `forge deploy`)
- Check Forge logs: `forge logs`

### Bot disconnects randomly
- This is usually a network issue
- Bot will auto-reconnect
- Add process manager for production (PM2, systemd)

## Production Deployment

For production, use a process manager:

### Using PM2
```bash
npm install -g pm2
pm2 start index.js --name superflow-discord-bot
pm2 save
pm2 startup
```

### Using systemd (Linux)
Create `/etc/systemd/system/superflow-discord-bot.service`:
```ini
[Unit]
Description=SuperFlow Discord Bot
After=network.target

[Service]
Type=simple
User=your-user
WorkingDirectory=/path/to/complainbox-discord-bot
ExecStart=/usr/bin/node index.js
Restart=always

[Install]
WantedBy=multi-user.target
```

Then:
```bash
sudo systemctl enable superflow-discord-bot
sudo systemctl start superflow-discord-bot
```

## Architecture Flow

```
Discord User
    ↓
Types in #complaints
    ↓
Discord Bot (this)
    ↓
Extracts: userId, username, message, timestamp
    ↓
POSTs JSON to Forge Web Trigger
    ↓
Forge creates/updates session
    ↓
(Later: Forge processes complaint)
```

## What's NOT in This Bot

❌ AI/LLM integration  
❌ Message classification  
❌ Workflow logic  
❌ Database/storage  
❌ User authentication  
❌ Rate limiting  
❌ Message queuing  

All intelligence lives in the Forge app, not here.
