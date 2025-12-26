# Deployment and Testing Guide

## Prerequisites

1. **Forge CLI installed**
   ```bash
   npm install -g @forge/cli
   ```

2. **Logged in to Atlassian**
   ```bash
   forge login
   ```

## Deploy to Atlassian

### Step 1: Install Dependencies
```bash
cd superflow-forge-app
npm install
```

### Step 2: Register the App (First Time Only)
```bash
forge register
```
- This creates a unique app ID in your Atlassian developer account
- The app ID will be added to `manifest.yml`

### Step 3: Deploy the App
```bash
forge deploy
```
- This packages your code and uploads it to Atlassian
- Each deployment gets a version number

### Step 4: Install on a Site
```bash
forge install
```
- Choose a Jira or Confluence site from your account
- This makes the app available on that site

## Development Mode (Recommended for Testing)

Instead of deploying repeatedly, use **tunnel mode** for live development:

```bash
forge tunnel
```
- Changes to code take effect immediately (no redeploy needed)
- Logs appear in your terminal in real-time
- Press Ctrl+C to stop

## Testing the Web Trigger

### Step 1: Get the Web Trigger URL

After deploying/installing, get the trigger URL:

```bash
forge webtrigger
```

This will display something like:
```
complaint-receiver: https://your-site.atlassian.net/gateway/api/webhook/YOUR_WEBHOOK_ID
```

Copy this URL.

### Step 2: Test with cURL

```bash
curl -X POST "https://your-site.atlassian.net/gateway/api/webhook/YOUR_WEBHOOK_ID" \
  -H "Content-Type: application/json" \
  -d '{
    "source": "discord",
    "external_user_id": "user123",
    "external_username": "TestUser",
    "message": "My cab went to the wrong address!",
    "metadata": {
      "order_id": "ORDER-456",
      "channel": "complaints"
    },
    "timestamp": "2025-12-20T10:30:00Z"
  }'
```

**Expected Response:**
```json
{
  "status": "received",
  "session_id": "user123",
  "is_new_session": true,
  "current_stage": "NEW",
  "message": "Complaint received and session created/updated"
}
```

### Step 3: Test Again with Same User

Run the same cURL command again. This time:
```json
{
  "status": "received",
  "session_id": "user123",
  "is_new_session": false,
  "current_stage": "NEW",
  "message": "Complaint received and session created/updated"
}
```

Notice `is_new_session: false` — the session was loaded, not created.

### Step 4: Test Validation Errors

**Missing required field:**
```bash
curl -X POST "YOUR_WEBHOOK_URL" \
  -H "Content-Type: application/json" \
  -d '{
    "source": "discord",
    "external_user_id": "user123"
  }'
```

**Expected Response (400 error):**
```json
{
  "error": "Missing required fields",
  "missing": ["message", "timestamp"],
  "required": ["source", "external_user_id", "message", "timestamp"]
}
```

**Invalid source:**
```bash
curl -X POST "YOUR_WEBHOOK_URL" \
  -H "Content-Type: application/json" \
  -d '{
    "source": "email",
    "external_user_id": "user123",
    "message": "Test",
    "timestamp": "2025-12-20T10:30:00Z"
  }'
```

**Expected Response (400 error):**
```json
{
  "error": "Invalid source",
  "provided": "email",
  "valid": ["discord", "website", "api"]
}
```

## View Logs

### During Tunnel Mode
Logs appear automatically in your terminal.

### After Deployment
```bash
forge logs
```

Look for lines like:
```
[handleComplaint] Received complaint
[handleComplaint] Processing complaint from discord user user123
[handleComplaint] Creating new session
[handleComplaint] Complaint stored successfully
```

## Inspect Storage (Debugging)

You can't directly query Forge storage from CLI, but you can add a temporary debug function:

**Add to `src/index.js`:**
```javascript
import { storage } from '@forge/api';

export async function debugStorage(request) {
  const userId = request.queryParameters?.user_id?.[0];
  if (!userId) {
    return { statusCode: 400, body: 'Missing user_id parameter' };
  }
  
  const session = await storage.get(`session:${userId}`);
  return {
    statusCode: 200,
    body: JSON.stringify(session, null, 2)
  };
}
```

**Add to `manifest.yml`:**
```yaml
webtrigger:
  - key: debug-storage
    function: debugStorageHandler

function:
  - key: debugStorageHandler
    handler: index.debugStorage
```

Then access: `YOUR_SITE/gateway/api/webhook/DEBUG_WEBHOOK_ID?user_id=user123`

## Common Issues

### "App not found"
- Run `forge install` again
- Ensure you're logged in: `forge whoami`

### "Permission denied"
- Check `manifest.yml` has `storage:app` permission
- Redeploy: `forge deploy`

### "Webtrigger not found"
- Run `forge webtrigger` to get the URL
- Ensure module key matches manifest: `complaint-receiver`

### Changes not appearing
- Are you using `forge tunnel`? Changes should be instant
- If using `forge deploy`, you must run it again after code changes

## Next Steps

Once the web trigger is working:
- Build the Discord bot to send complaints here
- Implement Confluence readers (Step 4)
- Connect Jira issue creation (Step 5)
