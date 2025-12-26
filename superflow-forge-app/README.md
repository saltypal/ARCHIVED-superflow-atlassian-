# SuperFlow Forge App

## Overview

SuperFlow is a **generalized organizational agent** that:
- Receives customer complaints from external systems (Discord, website, API)
- Learns how the organization works by reading Confluence
- Creates and manages Jira issues for problem resolution
- Reacts to Jira events without polling
- Writes resolution summaries back to Confluence

## Architecture Principles

### 1. Confluence is the Source of Truth
The agent reads organization knowledge using labels:
- `org:identity` - What the company does, agent's purpose
- `org:rules` - Escalation rules, safety constraints
- `org:workflows` - Workflow definitions mapped to Jira
- `org:data` - Configuration tables (severity, SLA, etc.)
- `org:knowledge` - Past incidents, fixes, postmortems

**Changing Confluence content changes agent behavior without changing code.**

### 2. Jira Controls Lifecycle
- Agent creates issues with appropriate project/type
- Jira workflows enforce execution steps
- Agent only chooses WHICH workflow, never assumes steps
- Agent reacts to Jira events (updates, comments)

### 3. Event-Driven, Not Polling
- Web trigger receives complaints
- Jira events trigger re-evaluation
- No background loops, no continuous agents

### 4. Session via Forge Storage
Sessions simulate memory across trigger invocations:
- Key: `session:{external_user_id}`
- Contains: stage, workflow, issue key, history

## Directory Structure

```
superflow-forge-app/
├── manifest.yml          # Forge app configuration
├── package.json          # Dependencies
├── src/
│   ├── index.js          # Entry point & handler exports
│   ├── storage/          # Session management
│   │   └── session.js
│   ├── confluence/       # Confluence readers
│   │   ├── reader.js
│   │   └── writer.js
│   └── jira/             # Jira operations
│       └── issueManager.js
```

## Modules

### webtrigger: complaint-receiver
Receives POST requests from external systems.

### trigger: jira-issue-updated, jira-issue-commented
Reacts to Jira issue changes.

## Development

```bash
# Install dependencies
npm install

# Deploy to Atlassian
forge deploy

# Install on a site
forge install

# Development with live reload
forge tunnel
```

## Permissions Required

- `read:confluence-content.all` - Read org context
- `write:confluence-content` - Write summaries
- `read:jira-work`, `write:jira-work` - Manage issues
- `storage:app` - Session storage
