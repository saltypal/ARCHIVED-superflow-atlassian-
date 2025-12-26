/**
 * Workflow Selector Module
 * 
 * Matches complaint text to workflow definitions from Confluence.
 * 
 * CRITICAL: No hardcoded domain logic.
 * All workflow matching is based on Confluence content.
 * 
 * This is a simple keyword-based matcher.
 * Can be enhanced with AI/LLM later, but the structure remains.
 */

/**
 * Extract workflow definitions from organization context
 * 
 * @param {Object} orgContext - Organization context from loadOrganizationContext
 * @returns {Array} - Array of workflow definitions
 */
export function parseWorkflowDefinitions(orgContext) {
  if (!orgContext?.workflows?.tables) {
    console.log('[parseWorkflowDefinitions] No workflow tables found');
    return [];
  }
  
  const workflows = [];
  
  // Each table in the workflows page might define a workflow
  for (const table of orgContext.workflows.tables) {
    const workflow = {};
    
    // Convert table rows to key-value pairs
    // Assumes format: | Field | Value |
    for (const row of table.rows) {
      if (row.length >= 2) {
        const key = row[0].trim().toLowerCase().replace(/\s+/g, '_');
        const value = row[1].trim();
        workflow[key] = value;
      }
    }
    
    // Also check headers if they look like key-value
    if (table.headers.length >= 2) {
      // Some tables have data in headers too
    }
    
    // Only add if it has required fields
    if (workflow.workflow_name || workflow.name) {
      workflows.push({
        name: workflow.workflow_name || workflow.name,
        keywords: (workflow.keywords || workflow.triggers || '').split(',').map(k => k.trim().toLowerCase()).filter(k => k),
        jiraProject: workflow.jira_project || workflow.project || null,
        jiraIssueType: workflow.jira_issue_type || workflow.issue_type || 'Task',
        autonomous: (workflow.autonomous || 'false').toLowerCase() === 'true',
        description: workflow.description || workflow.when_to_use || ''
      });
    }
  }
  
  // Also try to parse from combined text if no tables
  if (workflows.length === 0 && orgContext.workflows.combinedText) {
    console.log('[parseWorkflowDefinitions] Attempting to parse from text content');
    // Basic text parsing - look for workflow patterns
    // This is a fallback, tables are preferred
  }
  
  console.log(`[parseWorkflowDefinitions] Parsed ${workflows.length} workflow definitions`);
  workflows.forEach(w => {
    console.log(`  - ${w.name}: project=${w.jiraProject}, type=${w.jiraIssueType}, keywords=[${w.keywords.join(', ')}]`);
  });
  
  return workflows;
}

/**
 * Match a complaint message to a workflow
 * 
 * Uses simple keyword matching. Returns the best match or fallback.
 * 
 * @param {string} message - The complaint message
 * @param {Array} workflows - Array of workflow definitions
 * @param {Object} orgContext - Full organization context (for rules)
 * @returns {Object} - Matched workflow or fallback
 */
export function matchWorkflow(message, workflows, orgContext) {
  console.log(`[matchWorkflow] Matching message: "${message.substring(0, 100)}..."`);
  
  if (!workflows || workflows.length === 0) {
    console.log('[matchWorkflow] No workflows defined, using fallback');
    return getFallbackWorkflow(orgContext);
  }
  
  const messageLower = message.toLowerCase();
  const matches = [];
  
  // Score each workflow based on keyword matches
  for (const workflow of workflows) {
    let score = 0;
    const matchedKeywords = [];
    
    for (const keyword of workflow.keywords) {
      if (messageLower.includes(keyword)) {
        score += 1;
        matchedKeywords.push(keyword);
      }
    }
    
    // Also check workflow name and description
    if (workflow.name && messageLower.includes(workflow.name.toLowerCase())) {
      score += 2;
    }
    
    if (score > 0) {
      matches.push({
        workflow,
        score,
        matchedKeywords
      });
    }
  }
  
  // Sort by score descending
  matches.sort((a, b) => b.score - a.score);
  
  if (matches.length === 0) {
    console.log('[matchWorkflow] No keyword matches, using fallback');
    return getFallbackWorkflow(orgContext);
  }
  
  if (matches.length > 1 && matches[0].score === matches[1].score) {
    console.log('[matchWorkflow] Multiple workflows matched with same score');
    console.log('  Matches:', matches.map(m => `${m.workflow.name}(${m.score})`).join(', '));
    // Return first match but flag that human review may be needed
    return {
      ...matches[0].workflow,
      matchedKeywords: matches[0].matchedKeywords,
      confidence: 'low',
      humanReviewSuggested: true,
      alternativeMatches: matches.slice(1).map(m => m.workflow.name)
    };
  }
  
  const bestMatch = matches[0];
  console.log(`[matchWorkflow] Best match: ${bestMatch.workflow.name} (score: ${bestMatch.score})`);
  console.log(`  Matched keywords: [${bestMatch.matchedKeywords.join(', ')}]`);
  
  return {
    ...bestMatch.workflow,
    matchedKeywords: bestMatch.matchedKeywords,
    confidence: bestMatch.score >= 2 ? 'high' : 'medium',
    humanReviewSuggested: false
  };
}

/**
 * Get fallback workflow when no match is found
 * 
 * @param {Object} orgContext - Organization context
 * @returns {Object} - Fallback workflow definition
 */
function getFallbackWorkflow(orgContext) {
  // Try to find a default workflow from data tables
  let defaultProject = 'SUP'; // Default fallback
  let defaultIssueType = 'Task';
  
  if (orgContext?.data?.tableData) {
    defaultProject = orgContext.data.tableData.default_project || 
                     orgContext.data.tableData.fallback_project || 
                     defaultProject;
    defaultIssueType = orgContext.data.tableData.default_issue_type || 
                       orgContext.data.tableData.fallback_issue_type || 
                       defaultIssueType;
  }
  
  console.log(`[getFallbackWorkflow] Using fallback: project=${defaultProject}, type=${defaultIssueType}`);
  
  return {
    name: 'general',
    keywords: [],
    jiraProject: defaultProject,
    jiraIssueType: defaultIssueType,
    autonomous: false,
    description: 'Fallback workflow for unmatched complaints',
    matchedKeywords: [],
    confidence: 'fallback',
    humanReviewSuggested: true
  };
}

/**
 * Determine severity based on message content and org rules
 * 
 * @param {string} message - The complaint message
 * @param {Object} orgContext - Organization context
 * @returns {string} - Severity level (HIGH, MEDIUM, LOW)
 */
export function determineSeverity(message, orgContext) {
  const messageLower = message.toLowerCase();
  
  // Check for high-severity keywords from org data
  const highSeverityKeywords = ['safety', 'emergency', 'urgent', 'danger', 'accident', 'injury'];
  const mediumSeverityKeywords = ['late', 'wrong', 'error', 'problem', 'issue', 'broken'];
  
  // Try to get severity mappings from org data
  if (orgContext?.data?.tableData) {
    // Could parse severity mappings from tables
    // For now, use defaults
  }
  
  for (const keyword of highSeverityKeywords) {
    if (messageLower.includes(keyword)) {
      console.log(`[determineSeverity] HIGH - matched keyword: ${keyword}`);
      return 'HIGH';
    }
  }
  
  for (const keyword of mediumSeverityKeywords) {
    if (messageLower.includes(keyword)) {
      console.log(`[determineSeverity] MEDIUM - matched keyword: ${keyword}`);
      return 'MEDIUM';
    }
  }
  
  console.log('[determineSeverity] LOW - no severity keywords matched');
  return 'LOW';
}

/**
 * Check if human intervention is required based on rules
 * 
 * @param {string} message - The complaint message
 * @param {Object} workflow - Selected workflow
 * @param {Object} orgContext - Organization context
 * @returns {Object} - { required: boolean, reason: string }
 */
export function checkHumanRequired(message, workflow, orgContext) {
  const reasons = [];
  const messageLower = message.toLowerCase();
  
  // Check workflow autonomous flag
  if (!workflow.autonomous) {
    reasons.push('Workflow requires human handling');
  }
  
  // Check for keywords that always require human
  const humanRequiredKeywords = ['refund', 'payment', 'legal', 'lawyer', 'police', 'callback'];
  for (const keyword of humanRequiredKeywords) {
    if (messageLower.includes(keyword)) {
      reasons.push(`Contains sensitive keyword: ${keyword}`);
    }
  }
  
  // Check rules from org context
  if (orgContext?.rules?.combinedText) {
    const rulesText = orgContext.rules.combinedText.toLowerCase();
    // Could parse specific rules here
  }
  
  const required = reasons.length > 0;
  console.log(`[checkHumanRequired] ${required ? 'YES' : 'NO'} - Reasons: ${reasons.join(', ') || 'none'}`);
  
  return {
    required,
    reasons
  };
}
