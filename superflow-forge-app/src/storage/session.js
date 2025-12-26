/**
 * Session Storage Module
 * 
 * Forge has no long-running processes, so we simulate "memory" using Forge Storage API.
 * 
 * Sessions are keyed by external_user_id: session:{external_user_id}
 * 
 * Session lifecycle:
 * - Created when first complaint arrives
 * - Updated as agent progresses through stages
 * - Persists across multiple trigger invocations
 */

import { storage } from '@forge/api';

/**
 * Valid session stages (must move forward only)
 */
export const STAGES = {
  NEW: 'NEW',
  ORG_CONTEXT_LOADED: 'ORG_CONTEXT_LOADED',
  RULES_APPLIED: 'RULES_APPLIED',
  WORKFLOW_SELECTED: 'WORKFLOW_SELECTED',
  ISSUE_CREATED: 'ISSUE_CREATED',
  AWAITING_HUMAN: 'AWAITING_HUMAN',
  IN_PROGRESS: 'IN_PROGRESS',
  RESOLVED: 'RESOLVED',
  COMPLETED: 'COMPLETED'
};

/**
 * Generate storage key for a user's session
 * @param {string} externalUserId - The external user identifier
 * @returns {string} - Storage key
 */
function getSessionKey(externalUserId) {
  return `session:${externalUserId}`;
}

/**
 * Load an existing session from storage
 * @param {string} externalUserId - The external user identifier
 * @returns {Object|null} - Session object or null if not found
 */
export async function loadSession(externalUserId) {
  const key = getSessionKey(externalUserId);
  const session = await storage.get(key);
  return session || null;
}

/**
 * Create a new session
 * @param {string} externalUserId - The external user identifier
 * @param {string} externalUsername - The external username
 * @param {string} source - Where the complaint came from (discord, website, api)
 * @returns {Object} - New session object
 */
export async function createSession(externalUserId, externalUsername, source) {
  const now = new Date().toISOString();
  
  const session = {
    external_user_id: externalUserId,
    external_username: externalUsername,
    source: source,
    current_stage: STAGES.NEW,
    selected_workflow: null,
    jira_issue_key: null,
    severity: null,
    human_required: false,
    history: [
      {
        event: 'session_created',
        timestamp: now
      }
    ],
    created_at: now,
    updated_at: now
  };
  
  const key = getSessionKey(externalUserId);
  await storage.set(key, session);
  
  return session;
}

/**
 * Update an existing session
 * @param {string} externalUserId - The external user identifier
 * @param {Object} updates - Fields to update
 * @returns {Object} - Updated session object
 */
export async function updateSession(externalUserId, updates) {
  const session = await loadSession(externalUserId);
  
  if (!session) {
    throw new Error(`Session not found for user: ${externalUserId}`);
  }
  
  const now = new Date().toISOString();
  
  // Merge updates
  const updatedSession = {
    ...session,
    ...updates,
    updated_at: now
  };
  
  const key = getSessionKey(externalUserId);
  await storage.set(key, updatedSession);
  
  return updatedSession;
}

/**
 * Add an event to session history
 * @param {string} externalUserId - The external user identifier
 * @param {string} eventName - Name of the event
 * @param {Object} eventData - Optional event data
 * @returns {Object} - Updated session
 */
export async function addSessionEvent(externalUserId, eventName, eventData = {}) {
  const session = await loadSession(externalUserId);
  
  if (!session) {
    throw new Error(`Session not found for user: ${externalUserId}`);
  }
  
  const now = new Date().toISOString();
  
  const event = {
    event: eventName,
    timestamp: now,
    ...eventData
  };
  
  session.history.push(event);
  session.updated_at = now;
  
  const key = getSessionKey(externalUserId);
  await storage.set(key, session);
  
  return session;
}

/**
 * Delete a session (for cleanup/testing)
 * @param {string} externalUserId - The external user identifier
 */
export async function deleteSession(externalUserId) {
  const key = getSessionKey(externalUserId);
  await storage.delete(key);
}

/**
 * Store a mapping from Jira issue key to external user ID
 * This allows us to find the session when we receive Jira events
 * 
 * @param {string} issueKey - Jira issue key (e.g., "SUP-123")
 * @param {string} externalUserId - The external user identifier
 */
export async function mapIssueToSession(issueKey, externalUserId) {
  const mappingKey = `issue_mapping:${issueKey}`;
  await storage.set(mappingKey, {
    external_user_id: externalUserId,
    issue_key: issueKey,
    created_at: new Date().toISOString()
  });
  console.log(`[mapIssueToSession] Mapped ${issueKey} -> ${externalUserId}`);
}

/**
 * Find session by Jira issue key
 * 
 * @param {string} issueKey - Jira issue key (e.g., "SUP-123")
 * @returns {Object|null} - Session object or null if not found
 */
export async function findSessionByIssueKey(issueKey) {
  console.log(`[findSessionByIssueKey] Looking up session for issue: ${issueKey}`);
  
  const mappingKey = `issue_mapping:${issueKey}`;
  const mapping = await storage.get(mappingKey);
  
  if (!mapping) {
    console.log(`[findSessionByIssueKey] No mapping found for issue: ${issueKey}`);
    return null;
  }
  
  const session = await loadSession(mapping.external_user_id);
  
  if (!session) {
    console.log(`[findSessionByIssueKey] Mapping exists but session not found for user: ${mapping.external_user_id}`);
    return null;
  }
  
  console.log(`[findSessionByIssueKey] Found session for user: ${mapping.external_user_id}`);
  return session;
}
