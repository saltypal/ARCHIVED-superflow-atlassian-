/**
 * Confluence Writer Module
 * 
 * Creates summary pages in Confluence when issues are resolved.
 * This is how the agent "learns" from resolved cases.
 * 
 * Pages are tagged with 'org-knowledge' so the agent can reference
 * past resolutions when handling similar future complaints.
 * 
 * IMPORTANT: We use Confluence API v2 for page creation.
 * API Reference: https://developer.atlassian.com/cloud/confluence/rest/v2/
 */

import api, { route } from '@forge/api';

// Default space for knowledge pages - should match your Confluence setup
const KNOWLEDGE_SPACE_KEY = 'SETUP';

/**
 * Create a summary page for a resolved issue
 * 
 * This page documents:
 * - Original complaint details
 * - How it was categorized (workflow, severity)
 * - Resolution outcome
 * - Timeline of events
 * 
 * @param {Object} session - The complete session object
 * @param {Object} options - Additional options
 * @param {string} options.spaceKey - Confluence space key (default: SETUP)
 * @param {string} options.rovoGeneratedContent - Rovo-generated narrative (optional)
 * @returns {Object} - Created page info or error
 */
export async function createResolutionSummary(session, options = {}) {
  const spaceKey = options.spaceKey || KNOWLEDGE_SPACE_KEY;
  const rovoContent = options.rovoGeneratedContent || null;
  
  console.log('[createResolutionSummary] ========================================');
  console.log(`[createResolutionSummary] Creating summary for session: ${session.external_user_id}`);
  console.log(`[createResolutionSummary] Target space: ${spaceKey}`);
  console.log(`[createResolutionSummary] Rovo content provided: ${rovoContent ? 'Yes' : 'No'}`);
  
  try {
    // First, get the space ID (Confluence v2 API requires space ID, not key)
    const spaceId = await getSpaceId(spaceKey);
    
    if (!spaceId) {
      throw new Error(`Space not found: ${spaceKey}`);
    }
    
    console.log(`[createResolutionSummary] Space ID: ${spaceId}`);
    
    // Build the page title (unique, descriptive)
    const timestamp = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
    const source = session.complaint?.source || 'unknown';
    const shortComplaint = truncateText(session.complaint?.content || 'No content', 50);
    const pageTitle = `[Resolution] ${timestamp} - ${source} - ${shortComplaint}`;
    
    console.log(`[createResolutionSummary] Page title: ${pageTitle}`);
    
    // Build the page content
    // If Rovo provided content, use it; otherwise fall back to deterministic template
    const pageContent = rovoContent 
      ? buildRovoEnhancedContent(session, rovoContent)
      : buildResolutionPageContent(session);
    
    // Create the page using Confluence v2 API
    const response = await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({
        spaceId: spaceId,
        status: 'current',
        title: pageTitle,
        body: {
          representation: 'storage',
          value: pageContent
        }
      })
    });
    
    console.log(`[createResolutionSummary] API response status: ${response.status}`);
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[createResolutionSummary] Failed to create page: ${errorText}`);
      throw new Error(`Failed to create page: ${response.status} - ${errorText}`);
    }
    
    const pageData = await response.json();
    console.log(`[createResolutionSummary] Page created: ${pageData.id}`);
    
    // Add the 'org-knowledge' label to the page
    await addLabelToPage(pageData.id, 'org-knowledge');
    
    console.log('[createResolutionSummary] ✓ Summary page created and labeled');
    console.log('[createResolutionSummary] ========================================');
    
    return {
      success: true,
      pageId: pageData.id,
      pageTitle: pageData.title,
      webUrl: pageData._links?.webui || null
    };
    
  } catch (error) {
    console.error('[createResolutionSummary] Error:', error.message);
    console.error('[createResolutionSummary] Stack:', error.stack);
    
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Get Confluence space ID from space key
 * 
 * @param {string} spaceKey - The space key (e.g., 'SETUP')
 * @returns {string|null} - Space ID or null if not found
 */
async function getSpaceId(spaceKey) {
  console.log(`[getSpaceId] Looking up space: ${spaceKey}`);
  
  const response = await api.asApp().requestConfluence(
    route`/wiki/api/v2/spaces?keys=${spaceKey}`,
    {
      headers: {
        'Accept': 'application/json'
      }
    }
  );
  
  if (!response.ok) {
    console.error(`[getSpaceId] Failed to get space: ${response.status}`);
    return null;
  }
  
  const data = await response.json();
  
  if (data.results && data.results.length > 0) {
    return data.results[0].id;
  }
  
  return null;
}

/**
 * Add a label to a Confluence page
 * 
 * @param {string} pageId - The page ID
 * @param {string} label - The label to add
 */
async function addLabelToPage(pageId, label) {
  console.log(`[addLabelToPage] Adding label '${label}' to page ${pageId}`);
  
  // Confluence v2 API for labels
  const response = await api.asApp().requestConfluence(
    route`/wiki/rest/api/content/${pageId}/label`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify([
        { prefix: 'global', name: label }
      ])
    }
  );
  
  if (!response.ok) {
    const errorText = await response.text();
    console.error(`[addLabelToPage] Failed to add label: ${errorText}`);
    // Don't throw - label failure shouldn't break the whole flow
  } else {
    console.log(`[addLabelToPage] ✓ Label added successfully`);
  }
}

/**
 * Build the page content in Confluence storage format
 * 
 * This creates a well-structured summary including:
 * - Complaint details
 * - Classification info
 * - Jira issue link
 * - Session timeline
 * 
 * @param {Object} session - The session object
 * @returns {string} - HTML content in Confluence storage format
 */
function buildResolutionPageContent(session) {
  const complaint = session.complaint || {};
  const jiraIssueKey = session.jira_issue_key || 'N/A';
  const selectedWorkflow = session.selected_workflow || {};
  const events = session.events || [];
  
  // Build timeline from events
  const timelineRows = events.map(event => {
    const time = new Date(event.timestamp).toLocaleString();
    const type = event.type || 'unknown';
    const details = JSON.stringify(event.data || {}).substring(0, 100);
    return `<tr><td>${escapeHtml(time)}</td><td>${escapeHtml(type)}</td><td>${escapeHtml(details)}</td></tr>`;
  }).join('\n');
  
  return `
<h2>Complaint Details</h2>
<table>
  <tr><th>Field</th><th>Value</th></tr>
  <tr><td>Source</td><td>${escapeHtml(complaint.source || 'N/A')}</td></tr>
  <tr><td>User ID</td><td>${escapeHtml(session.external_user_id || 'N/A')}</td></tr>
  <tr><td>Username</td><td>${escapeHtml(complaint.external_username || 'N/A')}</td></tr>
  <tr><td>Received</td><td>${escapeHtml(session.created_at || 'N/A')}</td></tr>
</table>

<h3>Original Complaint</h3>
<ac:structured-macro ac:name="panel">
  <ac:parameter ac:name="bgColor">#f4f5f7</ac:parameter>
  <ac:rich-text-body>
    <p>${escapeHtml(complaint.content || 'No content provided')}</p>
  </ac:rich-text-body>
</ac:structured-macro>

<h2>Classification</h2>
<table>
  <tr><th>Field</th><th>Value</th></tr>
  <tr><td>Workflow</td><td>${escapeHtml(selectedWorkflow.name || 'N/A')}</td></tr>
  <tr><td>Confidence</td><td>${selectedWorkflow.confidence || 'N/A'}%</td></tr>
  <tr><td>Severity</td><td>${escapeHtml(session.severity || 'N/A')}</td></tr>
  <tr><td>Human Required</td><td>${session.requires_human_intervention ? 'Yes' : 'No'}</td></tr>
</table>

<h2>Resolution</h2>
<table>
  <tr><th>Field</th><th>Value</th></tr>
  <tr><td>Jira Issue</td><td><a href="#">${escapeHtml(jiraIssueKey)}</a></td></tr>
  <tr><td>Final Stage</td><td>${escapeHtml(session.current_stage || 'N/A')}</td></tr>
  <tr><td>Resolved At</td><td>${escapeHtml(session.updated_at || 'N/A')}</td></tr>
</table>

<h2>Timeline</h2>
<table>
  <tr><th>Time</th><th>Event</th><th>Details</th></tr>
  ${timelineRows || '<tr><td colspan="3">No events recorded</td></tr>'}
</table>

<hr />
<p><em>This page was automatically generated by SuperFlow Agent.</em></p>
<p><strong>Labels:</strong> org-knowledge</p>
`.trim();
}

/**
 * Build page content using Rovo-generated narrative
 * 
 * Rovo generates the professional narrative, we wrap it with metadata.
 * 
 * @param {Object} session - The session object
 * @param {string} rovoContent - Rovo-generated HTML content
 * @returns {string} - Complete page content
 */
function buildRovoEnhancedContent(session, rovoContent) {
  const complaint = session.complaint || {};
  const jiraIssueKey = session.jira_issue_key || 'N/A';
  const selectedWorkflow = session.selected_workflow || {};
  
  // Sanitize Rovo content (basic XSS prevention)
  const sanitizedContent = rovoContent
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/on\w+="[^"]*"/gi, '');
  
  return `
<ac:structured-macro ac:name="info">
  <ac:rich-text-body>
    <p><strong>AI-Generated Summary</strong></p>
    <p>This resolution summary was generated by SuperFlow Agent using Rovo AI.</p>
    <p><strong>Jira Issue:</strong> ${escapeHtml(jiraIssueKey)} | <strong>Workflow:</strong> ${escapeHtml(typeof selectedWorkflow === 'string' ? selectedWorkflow : selectedWorkflow.name || 'N/A')}</p>
  </ac:rich-text-body>
</ac:structured-macro>

<h2>Case Metadata</h2>
<table>
  <tr><th>Field</th><th>Value</th></tr>
  <tr><td>Source</td><td>${escapeHtml(complaint.source || 'N/A')}</td></tr>
  <tr><td>User</td><td>${escapeHtml(session.external_user_id || 'N/A')}</td></tr>
  <tr><td>Received</td><td>${escapeHtml(session.created_at || 'N/A')}</td></tr>
  <tr><td>Resolved</td><td>${escapeHtml(session.updated_at || 'N/A')}</td></tr>
  <tr><td>Decision Source</td><td>Rovo AI (Cognitive Layer)</td></tr>
</table>

<hr />

${sanitizedContent}

<hr />

<ac:structured-macro ac:name="note">
  <ac:rich-text-body>
    <p><em>This page was automatically generated by SuperFlow Agent using Rovo AI for narrative generation.</em></p>
    <p><strong>Labels:</strong> org-knowledge, ai-generated</p>
  </ac:rich-text-body>
</ac:structured-macro>
`.trim();
}

/**
 * Escape HTML special characters
 * @param {string} text - Text to escape
 * @returns {string} - Escaped text
 */
function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Truncate text to a maximum length
 * @param {string} text - Text to truncate
 * @param {number} maxLength - Maximum length
 * @returns {string} - Truncated text with ellipsis if needed
 */
function truncateText(text, maxLength) {
  if (!text) return '';
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength - 3) + '...';
}
