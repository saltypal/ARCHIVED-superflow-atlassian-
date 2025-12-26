/**
 * SuperFlow Agent - Main Entry Point
 * 
 * This is the Forge app entry point.
 * 
 * IMPORTANT PRINCIPLES:
 * 1. The agent learns ONLY from Confluence (org:identity, org:rules, org:workflows, org:data)
 * 2. The agent executes ONLY via Jira (issue creation, transitions)
 * 3. The agent receives complaints ONLY via web trigger
 * 4. The agent reacts to Jira events (no polling, no loops)
 * 5. Session state is stored in Forge Storage
 * 
 * Each function here is triggered by a module defined in manifest.yml
 */

import { loadSession, createSession, addSessionEvent, updateSession, STAGES, mapIssueToSession, findSessionByIssueKey } from './storage/session.js';
import { loadOrganizationContext } from './confluence/reader.js';
import { createResolutionSummary } from './confluence/writer.js';
import { parseWorkflowDefinitions, matchWorkflow, determineSeverity, checkHumanRequired } from './workflow/selector.js';
import { createJiraIssue, addJiraComment } from './jira/issueManager.js';
// Rovo Cognitive Layer - THINKING happens here
import { askRovoForDecision, askRovoForResolutionSummary } from './rovo/agent.js';
import { validateAndEnforceDecision, generateAuditRecord } from './rovo/validator.js';

/**
 * handleComplaint - Web trigger handler
 * 
 * Called when external systems (Discord, website, API) POST a complaint.
 * 
 * Input JSON structure:
 * {
 *   "source": "discord | website | api",
 *   "external_user_id": "string",
 *   "external_username": "string",
 *   "message": "string",
 *   "metadata": {
 *     "order_id": "optional",
 *     "channel": "optional"
 *   },
 *   "timestamp": "ISO-8601"
 * }
 * 
 * @param {Object} request - The HTTP request object
 * @returns {Object} - Response with status and session info
 */
export async function handleComplaint(request) {
  console.log('[handleComplaint] Received complaint');
  
  try {
    // Parse request body
    let payload;
    try {
      payload = JSON.parse(request.body);
    } catch (parseError) {
      console.error('[handleComplaint] Invalid JSON:', parseError);
      return {
        statusCode: 400,
        body: JSON.stringify({
          error: 'Invalid JSON',
          message: parseError.message
        })
      };
    }
    
    // Validate required fields
    const requiredFields = ['source', 'external_user_id', 'message', 'timestamp'];
    const missingFields = requiredFields.filter(field => !payload[field]);
    
    if (missingFields.length > 0) {
      console.error('[handleComplaint] Missing required fields:', missingFields);
      return {
        statusCode: 400,
        body: JSON.stringify({
          error: 'Missing required fields',
          missing: missingFields,
          required: requiredFields
        })
      };
    }
    
    // Validate source value
    const validSources = ['discord', 'website', 'api'];
    if (!validSources.includes(payload.source)) {
      console.error('[handleComplaint] Invalid source:', payload.source);
      return {
        statusCode: 400,
        body: JSON.stringify({
          error: 'Invalid source',
          provided: payload.source,
          valid: validSources
        })
      };
    }
    
    // Extract fields
    const {
      source,
      external_user_id,
      external_username,
      message,
      metadata,
      timestamp
    } = payload;
    
    console.log(`[handleComplaint] Processing complaint from ${source} user ${external_user_id}`);
    
    // Load or create session
    let session = await loadSession(external_user_id);
    let isNewSession = false;
    
    if (!session) {
      console.log('[handleComplaint] Creating new session');
      session = await createSession(external_user_id, external_username || 'Unknown', source);
      isNewSession = true;
    } else {
      console.log('[handleComplaint] Existing session found');
    }
    
    // Add complaint event to session history
    await addSessionEvent(external_user_id, 'complaint_received', {
      message: message,
      source: source,
      metadata: metadata,
      timestamp: timestamp
    });
    
    console.log('[handleComplaint] Complaint stored successfully');
    
    // ========================================
    // STEP 2: Load Organization Context from Confluence
    // ========================================
    console.log('[handleComplaint] ========================================');
    console.log('[handleComplaint] CHECKPOINT: Starting Confluence context load');
    console.log('[handleComplaint] ========================================');
    
    // Configuration: Space key where organization pages are stored
    // SuperCabs uses 'supercabs' space with the new structure:
    // - ORGANIZATION IDENTITY (org-identity)
    // - RULES & POLICIES (org-rules)
    // - WORKFLOW DEFINITIONS (org-workflows)
    // - DATA & CONFIGURATION (org-data) with subpages: ride-logs, driver-profiles, booking-logs
    // - Knowledge (org-knowledge) with incident history
    const CONFLUENCE_SPACE_KEY = 'supercabs';
    
    console.log(`[handleComplaint] CHECKPOINT: Searching Confluence space: ${CONFLUENCE_SPACE_KEY}`);
    
    let orgContext;
    try {
      console.log('[handleComplaint] CHECKPOINT: Calling loadOrganizationContext()');
      orgContext = await loadOrganizationContext(CONFLUENCE_SPACE_KEY);
      console.log('[handleComplaint] CHECKPOINT: loadOrganizationContext() returned');
      console.log('[handleComplaint] CHECKPOINT: Loaded confluence details about pages');
      console.log('[handleComplaint] CHECKPOINT: Organization context sections:', {
        identityLoaded: orgContext.identity ? `✓ (${orgContext.identity.pageCount} pages)` : '✗',
        rulesLoaded: orgContext.rules ? `✓ (${orgContext.rules.pageCount} pages)` : '✗',
        workflowsLoaded: orgContext.workflows ? `✓ (${orgContext.workflows.pageCount} pages)` : '✗',
        dataLoaded: orgContext.data ? `✓ (${orgContext.data.pageCount} pages)` : '✗',
        knowledgeLoaded: orgContext.knowledge ? `✓ (${orgContext.knowledge.pageCount} pages)` : '✗',
        databasesLoaded: orgContext.databases ? '✓' : '✗',
        isValid: orgContext.isValid
      });
      
      // Add event to session history
      await addSessionEvent(external_user_id, 'org_context_loaded', {
        isValid: orgContext.isValid,
        errors: orgContext.errors,
        identity: orgContext.identity ? { pageCount: orgContext.identity.pageCount } : null,
        rules: orgContext.rules ? { pageCount: orgContext.rules.pageCount } : null,
        workflows: orgContext.workflows ? { pageCount: orgContext.workflows.pageCount } : null,
        data: orgContext.data ? { pageCount: orgContext.data.pageCount } : null
      });
      
      if (!orgContext.isValid) {
        console.warn('[handleComplaint] CHECKPOINT: Organization context is incomplete:', orgContext.errors);
        // Continue anyway - we'll handle missing context gracefully
      }
      
      // Update session with org context and advance stage
      console.log('[handleComplaint] CHECKPOINT: Updating session with org context');
      session = await updateSession(external_user_id, {
        current_stage: STAGES.ORG_CONTEXT_LOADED,
        org_context: {
          loadedAt: orgContext.loadedAt,
          isValid: orgContext.isValid,
          errors: orgContext.errors,
          // Store summary info, not full content (to save storage space)
          identity: orgContext.identity ? {
            pageCount: orgContext.identity.pageCount,
            combinedText: orgContext.identity.combinedText
          } : null,
          rules: orgContext.rules ? {
            pageCount: orgContext.rules.pageCount,
            combinedText: orgContext.rules.combinedText,
            tableData: orgContext.rules.tableData
          } : null,
          workflows: orgContext.workflows ? {
            pageCount: orgContext.workflows.pageCount,
            combinedText: orgContext.workflows.combinedText,
            tableData: orgContext.workflows.tableData
          } : null,
          data: orgContext.data ? {
            pageCount: orgContext.data.pageCount,
            tableData: orgContext.data.tableData
          } : null
        }
      });
      
      console.log('[handleComplaint] CHECKPOINT: Organization context loaded and stored in session');
      
    } catch (error) {
      console.error('[handleComplaint] CHECKPOINT: ERROR during org context load:', error.message);
      console.error('[handleComplaint] CHECKPOINT: Stack trace:', error.stack);
      
      await addSessionEvent(external_user_id, 'org_context_error', {
        error: error.message,
        stack: error.stack
      });
      
      // Don't fail the request - just note that context failed to load
      orgContext = { isValid: false, errors: [error.message] };
    }
    
    // ========================================
    // STEP 3: ROVO COGNITIVE DECISION
    // ========================================
    // This is where THINKING happens via Rovo.
    // Rovo analyzes the complaint against org context and recommends a workflow.
    // Forge then VALIDATES and ENFORCES the decision.
    console.log('[handleComplaint] ========================================');
    console.log('[handleComplaint] CHECKPOINT: Starting ROVO cognitive decision');
    console.log('[handleComplaint] ========================================');
    
    let selectedWorkflow;
    let severity;
    let humanRequired;
    let rovoDecision;
    let validationResult;
    
    try {
      // Parse workflow definitions from Confluence (for validation)
      const workflows = parseWorkflowDefinitions(orgContext);
      console.log(`[handleComplaint] CHECKPOINT: Found ${workflows.length} workflow definitions`);
      
      // ========================================
      // ROVO THINKS - Ask for decision
      // ========================================
      console.log('[handleComplaint] CHECKPOINT: Invoking Rovo for cognitive analysis...');
      
      const rovoResult = await askRovoForDecision({
        complaintText: message,
        orgContext: {
          identity: orgContext.identity?.combinedText || '',
          rules: orgContext.rules?.combinedText || '',
          workflows: workflows,
          data: orgContext.data?.tableData || ''
        }
      });
      
      rovoDecision = rovoResult.decision;
      console.log('[handleComplaint] CHECKPOINT: Rovo decision received');
      console.log('[handleComplaint] CHECKPOINT: Rovo workflow:', rovoDecision.workflow_name);
      console.log('[handleComplaint] CHECKPOINT: Rovo confidence:', rovoDecision.confidence);
      console.log('[handleComplaint] CHECKPOINT: Rovo human_required:', rovoDecision.human_required);
      
      await addSessionEvent(external_user_id, 'rovo_decision_received', {
        workflow: rovoDecision.workflow_name,
        confidence: rovoDecision.confidence,
        human_required: rovoDecision.human_required,
        reasoning: rovoDecision.reasoning?.substring(0, 200)
      });
      
      // ========================================
      // FORGE ENFORCES - Validate and override if needed
      // ========================================
      console.log('[handleComplaint] CHECKPOINT: Validating and enforcing decision...');
      
      validationResult = validateAndEnforceDecision(rovoDecision, {
        complaintText: message,
        orgContext: orgContext,
        availableWorkflows: workflows
      });
      
      const finalDecision = validationResult.final_decision;
      
      console.log('[handleComplaint] CHECKPOINT: Final workflow:', finalDecision.workflow_name);
      console.log('[handleComplaint] CHECKPOINT: Overrides applied:', validationResult.overrides.length);
      
      if (validationResult.overrides.length > 0) {
        console.log('[handleComplaint] CHECKPOINT: Override reasons:', validationResult.overrides.join(', '));
        
        await addSessionEvent(external_user_id, 'decision_overridden', {
          original_workflow: rovoDecision.workflow_name,
          final_workflow: finalDecision.workflow_name,
          overrides: validationResult.overrides,
          audit_log: validationResult.audit_log
        });
      }
      
      // Generate audit record for compliance
      const auditRecord = generateAuditRecord(validationResult, {
        complaintText: message,
        orgContext: orgContext
      });
      
      await addSessionEvent(external_user_id, 'decision_audit', auditRecord);
      
      // Map Rovo decision to selectedWorkflow format (for backward compatibility)
      const matchedWorkflow = workflows.find(wf => 
        wf.name?.toLowerCase() === finalDecision.workflow_name?.toLowerCase()
      );
      
      selectedWorkflow = {
        name: finalDecision.workflow_name,
        jiraProject: matchedWorkflow?.project || matchedWorkflow?.jiraProject || null,
        jiraIssueType: matchedWorkflow?.issue_type || matchedWorkflow?.jiraIssueType || 'Task',
        confidence: finalDecision.confidence,
        matchedKeywords: [],
        rovoReasoning: finalDecision.reasoning,
        suggestedTeam: finalDecision.suggested_team
      };
      
      // Determine severity (still use deterministic logic as backup)
      severity = determineSeverity(message, orgContext);
      console.log(`[handleComplaint] CHECKPOINT: Severity: ${severity}`);
      
      // Human required from Rovo (already validated by Forge)
      humanRequired = {
        required: finalDecision.human_required,
        reasons: finalDecision.human_required 
          ? [finalDecision.reasoning || 'Rovo determined human intervention needed']
          : []
      };
      
      // Update session with Rovo decision
      session = await updateSession(external_user_id, {
        current_stage: STAGES.WORKFLOW_SELECTED,
        selected_workflow: selectedWorkflow.name,
        severity: severity,
        human_required: humanRequired.required,
        workflow_details: {
          jiraProject: selectedWorkflow.jiraProject,
          jiraIssueType: selectedWorkflow.jiraIssueType,
          confidence: selectedWorkflow.confidence,
          matchedKeywords: selectedWorkflow.matchedKeywords,
          humanReasons: humanRequired.reasons,
          // Rovo-specific data
          rovoReasoning: selectedWorkflow.rovoReasoning,
          suggestedTeam: selectedWorkflow.suggestedTeam,
          decisionSource: 'rovo',
          overridesApplied: validationResult.overrides
        }
      });
      
      await addSessionEvent(external_user_id, 'workflow_selected', {
        workflow: selectedWorkflow.name,
        confidence: selectedWorkflow.confidence,
        severity: severity,
        humanRequired: humanRequired.required,
        decisionSource: 'rovo'
      });
      
      console.log('[handleComplaint] CHECKPOINT: Rovo decision applied and stored');
      
    } catch (error) {
      console.error('[handleComplaint] CHECKPOINT: ERROR during Rovo decision:', error.message);
      console.error('[handleComplaint] CHECKPOINT: Stack trace:', error.stack);
      
      await addSessionEvent(external_user_id, 'rovo_decision_error', {
        error: error.message,
        stack: error.stack
      });
      
      // FALLBACK: Use deterministic workflow selection
      console.log('[handleComplaint] CHECKPOINT: Falling back to deterministic selection');
      
      try {
        const workflows = parseWorkflowDefinitions(orgContext);
        selectedWorkflow = matchWorkflow(message, workflows, orgContext);
        severity = determineSeverity(message, orgContext);
        humanRequired = checkHumanRequired(message, selectedWorkflow, orgContext);
        humanRequired.required = true; // Force human review on Rovo failure
        humanRequired.reasons.push('Rovo cognitive analysis failed');
        
        await addSessionEvent(external_user_id, 'fallback_selection_used', {
          workflow: selectedWorkflow.name,
          reason: 'Rovo failed, using deterministic fallback'
        });
        
      } catch (fallbackError) {
        // Ultimate fallback
        selectedWorkflow = { name: 'general-inquiry', jiraProject: null, jiraIssueType: 'Task' };
        severity = 'MEDIUM';
        humanRequired = { required: true, reasons: ['Both Rovo and fallback selection failed'] };
      }
    }
    
    // ========================================
    // STEP 4: Create Jira Issue
    // ========================================
    console.log('[handleComplaint] ========================================');
    console.log('[handleComplaint] CHECKPOINT: Starting Jira issue creation');
    console.log('[handleComplaint] ========================================');
    
    let jiraIssue = null;
    
    // Only create issue if we have a valid project
    if (selectedWorkflow.jiraProject) {
      try {
        // Build issue summary and description
        const issueSummary = `[${selectedWorkflow.name.toUpperCase()}] Complaint from ${external_username || external_user_id}`;
        const issueDescription = `
**Source:** ${source}
**User ID:** ${external_user_id}
**Username:** ${external_username || 'Unknown'}
**Severity:** ${severity}
**Timestamp:** ${timestamp}

---

**Original Complaint:**
${message}

---

**Workflow:** ${selectedWorkflow.name}
**Confidence:** ${selectedWorkflow.confidence}
**Matched Keywords:** ${selectedWorkflow.matchedKeywords?.join(', ') || 'none'}
**Human Required:** ${humanRequired.required ? 'Yes - ' + humanRequired.reasons.join(', ') : 'No'}

---
*This issue was created automatically by SuperFlow Agent*
        `.trim();
        
        // Create the Jira issue
        jiraIssue = await createJiraIssue({
          projectKey: selectedWorkflow.jiraProject,
          issueType: selectedWorkflow.jiraIssueType,
          summary: issueSummary,
          description: issueDescription,
          labels: ['superflow', `severity-${severity.toLowerCase()}`, `source-${source}`]
        });
        
        console.log(`[handleComplaint] CHECKPOINT: Jira issue created: ${jiraIssue.key}`);
        
        // Update session with issue key
        session = await updateSession(external_user_id, {
          current_stage: humanRequired.required ? STAGES.AWAITING_HUMAN : STAGES.IN_PROGRESS,
          jira_issue_key: jiraIssue.key
        });
        
        // Map issue key to session for event lookups
        await mapIssueToSession(jiraIssue.key, external_user_id);
        
        await addSessionEvent(external_user_id, 'jira_issue_created', {
          issueKey: jiraIssue.key,
          project: selectedWorkflow.jiraProject,
          issueType: selectedWorkflow.jiraIssueType
        });
        
        console.log('[handleComplaint] CHECKPOINT: Jira issue creation complete');
        
      } catch (error) {
        console.error('[handleComplaint] CHECKPOINT: ERROR during Jira issue creation:', error.message);
        
        await addSessionEvent(external_user_id, 'jira_issue_error', {
          error: error.message
        });
        
        // Don't fail - note the error and continue
      }
    } else {
      console.log('[handleComplaint] CHECKPOINT: No Jira project configured, skipping issue creation');
      
      await addSessionEvent(external_user_id, 'jira_issue_skipped', {
        reason: 'No Jira project configured in workflow'
      });
    }
    
    // ========================================
    // STEP 5: Return Response
    // ========================================
    console.log('[handleComplaint] ========================================');
    console.log('[handleComplaint] CHECKPOINT: Processing complete!');
    console.log('[handleComplaint] ========================================');
    
    // Return success response
    return {
      statusCode: 200,
      body: JSON.stringify({
        status: 'received',
        session_id: external_user_id,
        is_new_session: isNewSession,
        current_stage: session.current_stage,
        org_context_valid: orgContext.isValid,
        workflow: {
          name: selectedWorkflow.name,
          confidence: selectedWorkflow.confidence
        },
        severity: severity,
        human_required: humanRequired.required,
        jira_issue: jiraIssue ? jiraIssue.key : null,
        message: jiraIssue 
          ? `Complaint processed. Jira issue ${jiraIssue.key} created.`
          : 'Complaint processed. No Jira issue created (no project configured).'
      })
    };
    
  } catch (error) {
    console.error('[handleComplaint] Unexpected error:', error);
    return {
      statusCode: 500,
      body: JSON.stringify({
        error: 'Internal server error',
        message: error.message
      })
    };
  }
}

/**
 * handleJiraEvent - Jira event listener handler
 * 
 * Called when Jira issues are updated or commented on.
 * This is how the agent "watches" progress without polling.
 * 
 * Events handled:
 * - avi:jira:updated:issue - Issue was modified
 * - avi:jira:created:comment - Comment was added
 * 
 * @param {Object} event - The Jira event payload
 * @param {Object} context - Forge context (contains app info)
 */
export async function handleJiraEvent(event, context) {
  console.log('[handleJiraEvent] ========================================');
  console.log('[handleJiraEvent] Jira event received');
  console.log('[handleJiraEvent] ========================================');
  
  try {
    const eventType = event.eventType;
    console.log(`[handleJiraEvent] Event type: ${eventType}`);
    
    // Extract issue key from the event
    let issueKey = null;
    let issueStatus = null;
    let issueLabels = [];
    
    if (eventType === 'avi:jira:updated:issue') {
      // Issue updated event
      issueKey = event.issue?.key;
      issueStatus = event.issue?.fields?.status?.name;
      issueLabels = event.issue?.fields?.labels || [];
      
      console.log(`[handleJiraEvent] Issue updated: ${issueKey}`);
      console.log(`[handleJiraEvent] New status: ${issueStatus}`);
      console.log(`[handleJiraEvent] Labels: ${issueLabels.join(', ')}`);
      
    } else if (eventType === 'avi:jira:created:comment') {
      // Comment added event
      issueKey = event.issue?.key;
      issueStatus = event.issue?.fields?.status?.name;
      issueLabels = event.issue?.fields?.labels || [];
      
      const commentBody = event.comment?.body;
      console.log(`[handleJiraEvent] Comment added to: ${issueKey}`);
      console.log(`[handleJiraEvent] Comment preview: ${JSON.stringify(commentBody).substring(0, 100)}...`);
      
    } else {
      console.log(`[handleJiraEvent] Unhandled event type: ${eventType}`);
      return;
    }
    
    if (!issueKey) {
      console.log('[handleJiraEvent] No issue key found in event, ignoring');
      return;
    }
    
    // Check if this is a SuperFlow-created issue by looking for our label
    if (!issueLabels.includes('superflow')) {
      console.log(`[handleJiraEvent] Issue ${issueKey} does not have 'superflow' label, ignoring`);
      return;
    }
    
    console.log(`[handleJiraEvent] ✓ Issue ${issueKey} is a SuperFlow issue`);
    
    // Find the session associated with this issue
    const session = await findSessionByIssueKey(issueKey);
    
    if (!session) {
      console.log(`[handleJiraEvent] No session found for issue ${issueKey}`);
      return;
    }
    
    console.log(`[handleJiraEvent] Found session for user: ${session.external_user_id}`);
    console.log(`[handleJiraEvent] Current session stage: ${session.current_stage}`);
    
    // Map Jira status to session stage
    const newStage = mapJiraStatusToSessionStage(issueStatus, session.current_stage);
    console.log(`[handleJiraEvent] Jira status "${issueStatus}" maps to stage: ${newStage}`);
    
    // Only update if stage changed
    if (newStage !== session.current_stage) {
      console.log(`[handleJiraEvent] Updating session stage: ${session.current_stage} -> ${newStage}`);
      
      await updateSession(session.external_user_id, {
        current_stage: newStage
      });
      
      await addSessionEvent(session.external_user_id, 'jira_status_changed', {
        issueKey: issueKey,
        oldStage: session.current_stage,
        newStage: newStage,
        jiraStatus: issueStatus,
        eventType: eventType
      });
      
      console.log(`[handleJiraEvent] ✓ Session updated to stage: ${newStage}`);
      
      // If issue is now RESOLVED, create a summary page in Confluence
      // ROVO generates the narrative, FORGE publishes it
      if (newStage === STAGES.RESOLVED) {
        console.log('[handleJiraEvent] Issue resolved! Starting summary generation...');
        console.log('[handleJiraEvent] STEP 1: Reload full session data');
        
        // Reload the full session to get all data for the summary
        const fullSession = await loadSession(session.external_user_id);
        
        if (fullSession) {
          // ========================================
          // ROVO GENERATES NARRATIVE
          // ========================================
          console.log('[handleJiraEvent] STEP 2: Asking Rovo to generate summary narrative...');
          
          // Load org context for Rovo
          let orgContext = {};
          try {
            orgContext = await loadOrganizationContext();
          } catch (contextError) {
            console.warn('[handleJiraEvent] Could not load org context for summary:', contextError.message);
          }
          
          const rovoSummaryResult = await askRovoForResolutionSummary({
            session: fullSession,
            orgContext: {
              identity: orgContext.identity?.combinedText || '',
              rules: orgContext.rules?.combinedText || '',
              workflows: [],
              data: ''
            }
          });
          
          let summaryContent = null;
          
          if (rovoSummaryResult.success) {
            console.log('[handleJiraEvent] ✓ Rovo generated summary narrative');
            summaryContent = rovoSummaryResult.summary;
            
            await addSessionEvent(session.external_user_id, 'rovo_summary_generated', {
              contentLength: summaryContent?.length || 0
            });
          } else {
            console.warn('[handleJiraEvent] Rovo summary failed, using fallback');
            await addSessionEvent(session.external_user_id, 'rovo_summary_failed', {
              error: rovoSummaryResult.error
            });
          }
          
          // ========================================
          // FORGE PUBLISHES TO CONFLUENCE
          // ========================================
          console.log('[handleJiraEvent] STEP 3: Publishing summary to Confluence...');
          
          const summaryResult = await createResolutionSummary(fullSession, {
            rovoGeneratedContent: summaryContent // Pass Rovo's narrative if available
          });
          
          if (summaryResult.success) {
            console.log(`[handleJiraEvent] ✓ Summary page created: ${summaryResult.pageId}`);
            
            await addSessionEvent(session.external_user_id, 'summary_created', {
              pageId: summaryResult.pageId,
              pageTitle: summaryResult.pageTitle
            });
            
            // Update session to COMPLETED (final stage)
            await updateSession(session.external_user_id, {
              current_stage: STAGES.COMPLETED,
              confluence_summary_page_id: summaryResult.pageId
            });
            
            console.log('[handleJiraEvent] ✓ Session marked as COMPLETED');
            
          } else {
            console.error(`[handleJiraEvent] Failed to create summary: ${summaryResult.error}`);
            await addSessionEvent(session.external_user_id, 'summary_failed', {
              error: summaryResult.error
            });
          }
        }
      }
      
    } else {
      console.log(`[handleJiraEvent] Stage unchanged, adding event to history`);
      
      await addSessionEvent(session.external_user_id, 'jira_event_received', {
        issueKey: issueKey,
        eventType: eventType,
        jiraStatus: issueStatus
      });
    }
    
    console.log('[handleJiraEvent] ========================================');
    console.log('[handleJiraEvent] Event processing complete');
    console.log('[handleJiraEvent] ========================================');
    
  } catch (error) {
    console.error('[handleJiraEvent] Error processing event:', error.message);
    console.error('[handleJiraEvent] Stack:', error.stack);
  }
}

/**
 * Map Jira issue status to SuperFlow session stage
 * 
 * This mapping is based on common Jira workflow statuses.
 * Organizations can customize their Jira workflows, so we handle common patterns.
 * 
 * @param {string} jiraStatus - The Jira issue status name
 * @param {string} currentStage - Current session stage
 * @returns {string} - The corresponding session stage
 */
function mapJiraStatusToSessionStage(jiraStatus, currentStage) {
  if (!jiraStatus) {
    return currentStage;
  }
  
  const statusLower = jiraStatus.toLowerCase();
  
  // Terminal states - issue is done
  if (statusLower === 'done' || 
      statusLower === 'closed' || 
      statusLower === 'resolved' ||
      statusLower === 'complete' ||
      statusLower === 'completed') {
    return STAGES.RESOLVED;
  }
  
  // In progress states
  if (statusLower === 'in progress' || 
      statusLower === 'in-progress' ||
      statusLower === 'working' ||
      statusLower === 'development' ||
      statusLower === 'in development') {
    return STAGES.IN_PROGRESS;
  }
  
  // Waiting/blocked states - human intervention needed
  if (statusLower === 'waiting' ||
      statusLower === 'blocked' ||
      statusLower === 'on hold' ||
      statusLower === 'pending' ||
      statusLower === 'awaiting response' ||
      statusLower === 'waiting for customer' ||
      statusLower === 'waiting for support') {
    return STAGES.AWAITING_HUMAN;
  }
  
  // Open/New states - issue just created
  if (statusLower === 'open' ||
      statusLower === 'new' ||
      statusLower === 'to do' ||
      statusLower === 'todo' ||
      statusLower === 'backlog') {
    return STAGES.ISSUE_CREATED;
  }
  
  // If we don't recognize the status, keep current stage
  console.log(`[mapJiraStatusToSessionStage] Unknown status "${jiraStatus}", keeping current stage`);
  return currentStage;
}
