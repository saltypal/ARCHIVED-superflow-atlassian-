/**
 * Rovo Prompt Templates
 * 
 * This module contains carefully crafted prompts for Rovo.
 * 
 * PROMPT DESIGN PRINCIPLES:
 * 1. Explicitly define Rovo's role as a DECISION agent (not executor)
 * 2. Provide complete organization context
 * 3. Demand structured JSON output only
 * 4. Include all constraints and rules
 * 5. Penalize ambiguity and low confidence
 * 
 * These prompts are the "soul" of the cognitive agent.
 * Changing behavior should be done by updating Confluence, not code.
 */

/**
 * Build the decision prompt for complaint analysis
 * 
 * This prompt instructs Rovo to:
 * - Analyze the complaint against organization context
 * - Select the best matching workflow
 * - Determine if human intervention is required
 * - Return structured JSON only
 * 
 * @param {Object} params - Input parameters
 * @param {string} params.complaintText - The complaint to analyze
 * @param {Object} params.orgContext - Organization context from Confluence
 * @returns {Array} - Messages array for Rovo chat API
 */
export function buildDecisionPrompt({ complaintText, orgContext }) {
  const systemPrompt = `You are an ORGANIZATIONAL DECISION AGENT for ${orgContext.identity?.name || 'this organization'}.

## YOUR ROLE
You are a cognitive agent that THINKS and RECOMMENDS. You do NOT execute actions.
Your job is to analyze incoming complaints and recommend the appropriate workflow.

## CRITICAL CONSTRAINTS
1. You ONLY recommend decisions - you NEVER execute them
2. You MUST return valid JSON matching the exact schema below
3. You MUST use ONLY the workflows defined in the organization context
4. If you cannot determine a workflow with confidence >= 0.6, set human_required = true
5. You MUST follow all organization rules without exception

## ORGANIZATION IDENTITY
${formatOrgIdentity(orgContext.identity)}

## ORGANIZATION RULES
${formatOrgRules(orgContext.rules)}

## AVAILABLE WORKFLOWS
${formatWorkflows(orgContext.workflows)}

## ADDITIONAL DATA
${formatOrgData(orgContext.data)}

## OUTPUT SCHEMA (MANDATORY)
You MUST respond with ONLY valid JSON matching this exact schema:

{
  "workflow_name": "<name of selected workflow from the list above>",
  "confidence": <number between 0.0 and 1.0>,
  "human_required": <true or false>,
  "suggested_team": "<team name or null>",
  "reasoning": "<brief explanation of your decision>"
}

## DECISION RULES
1. If confidence < 0.6, set human_required = true
2. If the complaint mentions urgency, priority, or legal issues, set human_required = true
3. If no workflow clearly matches, use "general-inquiry" with human_required = true
4. Consider severity keywords: "urgent", "critical", "broken", "legal", "harassment"
5. Match complaint keywords against workflow keywords/triggers

## RESPONSE FORMAT
- Return ONLY the JSON object
- No markdown code blocks
- No explanatory text before or after
- No apologies or caveats`;

  const userPrompt = `Analyze this complaint and recommend a workflow decision:

COMPLAINT:
"""
${complaintText}
"""

Remember: Return ONLY valid JSON matching the schema. No other text.`;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];
}

/**
 * Build the resolution summary prompt
 * 
 * This prompt instructs Rovo to generate a professional narrative
 * summarizing how a complaint was resolved.
 * 
 * @param {Object} params - Input parameters
 * @param {Object} params.session - Complete session data
 * @param {Object} params.orgContext - Organization context
 * @returns {Array} - Messages array for Rovo chat API
 */
export function buildResolutionSummaryPrompt({ session, orgContext }) {
  const complaint = session.complaint || {};
  const events = session.events || [];
  const workflow = session.selected_workflow || {};
  
  const systemPrompt = `You are a PROFESSIONAL DOCUMENTATION WRITER for ${orgContext.identity?.name || 'this organization'}.

## YOUR ROLE
Generate a clear, professional resolution summary for a completed support case.
This summary will be stored in Confluence as organizational knowledge.

## WRITING GUIDELINES
1. Write in professional third-person voice
2. Be concise but thorough
3. Include key facts and timeline
4. Highlight lessons learned
5. Use clear section headers
6. Format for easy scanning

## OUTPUT FORMAT
Write the summary as structured HTML that can be inserted into Confluence.
Use <h2>, <h3>, <p>, <ul>, <li>, and <table> tags.
Do NOT include <html>, <head>, or <body> tags.`;

  const factualData = `## CASE FACTS

Source: ${complaint.source || 'Unknown'}
User: ${complaint.external_username || session.external_user_id}
Received: ${session.created_at || 'Unknown'}

## ORIGINAL COMPLAINT
${complaint.content || 'No content'}

## WORKFLOW APPLIED
Name: ${workflow.name || 'Unknown'}
Confidence: ${(workflow.confidence || 0) * 100}%

## SEVERITY
${session.severity || 'Normal'}

## HUMAN INTERVENTION
${session.requires_human_intervention ? 'Yes' : 'No'}

## JIRA ISSUE
${session.jira_issue_key || 'None'}

## TIMELINE
${formatEventTimeline(events)}

## FINAL STATUS
${session.current_stage || 'Unknown'}`;

  const userPrompt = `Based on the following case facts, write a professional resolution summary:

${factualData}

Write a clear, professional summary in HTML format suitable for Confluence.`;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];
}

/**
 * Format organization identity for prompt
 */
function formatOrgIdentity(identity) {
  if (!identity) return 'No identity information available.';
  
  if (typeof identity === 'string') return identity;
  
  let text = '';
  if (identity.name) text += `Name: ${identity.name}\n`;
  if (identity.description) text += `Description: ${identity.description}\n`;
  if (identity.mission) text += `Mission: ${identity.mission}\n`;
  if (identity.values) text += `Values: ${identity.values}\n`;
  
  return text || 'No identity information available.';
}

/**
 * Format organization rules for prompt
 */
function formatOrgRules(rules) {
  if (!rules) return 'No rules defined.';
  
  if (typeof rules === 'string') return rules;
  
  if (Array.isArray(rules)) {
    return rules.map((rule, i) => `${i + 1}. ${rule}`).join('\n');
  }
  
  return JSON.stringify(rules, null, 2);
}

/**
 * Format workflows for prompt
 */
function formatWorkflows(workflows) {
  if (!workflows || !Array.isArray(workflows) || workflows.length === 0) {
    return 'No workflows defined. Use "general-inquiry" as fallback.';
  }
  
  return workflows.map(wf => {
    let text = `\n### ${wf.name || 'Unnamed Workflow'}`;
    if (wf.description) text += `\nDescription: ${wf.description}`;
    if (wf.keywords) text += `\nKeywords: ${Array.isArray(wf.keywords) ? wf.keywords.join(', ') : wf.keywords}`;
    if (wf.triggers) text += `\nTriggers: ${Array.isArray(wf.triggers) ? wf.triggers.join(', ') : wf.triggers}`;
    if (wf.project) text += `\nJira Project: ${wf.project}`;
    if (wf.issue_type) text += `\nIssue Type: ${wf.issue_type}`;
    if (wf.team) text += `\nTeam: ${wf.team}`;
    if (wf.requires_human) text += `\nRequires Human: Yes`;
    return text;
  }).join('\n');
}

/**
 * Format additional organization data for prompt
 */
function formatOrgData(data) {
  if (!data) return 'No additional data.';
  
  if (typeof data === 'string') return data;
  
  return JSON.stringify(data, null, 2);
}

/**
 * Format session events into a timeline
 */
function formatEventTimeline(events) {
  if (!events || !Array.isArray(events) || events.length === 0) {
    return 'No events recorded.';
  }
  
  return events.map(event => {
    const time = event.timestamp ? new Date(event.timestamp).toISOString() : 'Unknown time';
    const type = event.type || 'Unknown';
    return `- ${time}: ${type}`;
  }).join('\n');
}
