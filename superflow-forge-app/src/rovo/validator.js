/**
 * Rovo Decision Validator
 * 
 * This module validates and enforces policies on Rovo's decisions.
 * 
 * FORGE IS THE ENFORCEMENT LAYER.
 * Even if Rovo says something is okay, Forge has final authority.
 * 
 * Validation includes:
 * 1. Schema validation - Does the decision match the required structure?
 * 2. Workflow validation - Is the workflow valid and exists?
 * 3. Policy enforcement - Does the decision comply with org rules?
 * 4. Confidence threshold - Is confidence above minimum?
 * 5. Override rules - Apply mandatory human intervention when required
 */

// Minimum confidence threshold for autonomous handling
const CONFIDENCE_THRESHOLD = 0.6;

// Keywords that ALWAYS require human intervention
const MANDATORY_HUMAN_KEYWORDS = [
  'legal', 'lawsuit', 'sue', 'lawyer', 'attorney',
  'harassment', 'discrimination', 'threat', 'violence',
  'emergency', 'urgent', 'critical', 'life-threatening',
  'data breach', 'security incident', 'hack', 'compromised',
  'fraud', 'scam', 'stolen', 'theft'
];

/**
 * Validate and potentially override a Rovo decision
 * 
 * This is where Forge enforces enterprise-grade safety.
 * 
 * @param {Object} decision - The decision from Rovo
 * @param {Object} context - Additional context for validation
 * @param {string} context.complaintText - Original complaint
 * @param {Object} context.orgContext - Organization context
 * @param {Array} context.availableWorkflows - List of valid workflows
 * @returns {Object} - Validated decision with any overrides applied
 */
export function validateAndEnforceDecision(decision, context) {
  console.log('[validateAndEnforceDecision] ========================================');
  console.log('[validateAndEnforceDecision] Validating Rovo decision');
  console.log('[validateAndEnforceDecision] ========================================');
  
  const validationResult = {
    original_decision: { ...decision },
    final_decision: { ...decision },
    overrides: [],
    is_valid: true,
    audit_log: []
  };
  
  // 1. Schema validation
  const schemaCheck = validateSchema(decision);
  if (!schemaCheck.valid) {
    validationResult.is_valid = false;
    validationResult.audit_log.push({
      type: 'schema_error',
      message: schemaCheck.error
    });
    // Apply fallback
    validationResult.final_decision = getFallbackDecision('Schema validation failed');
    validationResult.overrides.push('schema_fallback');
    return validationResult;
  }
  
  // 2. Workflow validation
  const workflowCheck = validateWorkflow(decision.workflow_name, context.availableWorkflows);
  if (!workflowCheck.valid) {
    validationResult.audit_log.push({
      type: 'workflow_override',
      message: `Workflow "${decision.workflow_name}" not found, using "general-inquiry"`
    });
    validationResult.final_decision.workflow_name = 'general-inquiry';
    validationResult.final_decision.human_required = true;
    validationResult.final_decision.confidence = 0.3;
    validationResult.overrides.push('workflow_fallback');
  }
  
  // 3. Confidence threshold check
  if (decision.confidence < CONFIDENCE_THRESHOLD) {
    validationResult.audit_log.push({
      type: 'low_confidence',
      message: `Confidence ${decision.confidence} below threshold ${CONFIDENCE_THRESHOLD}, requiring human`
    });
    validationResult.final_decision.human_required = true;
    validationResult.overrides.push('low_confidence_human_required');
  }
  
  // 4. Mandatory human intervention check
  const keywordCheck = checkMandatoryHumanKeywords(context.complaintText);
  if (keywordCheck.required) {
    validationResult.audit_log.push({
      type: 'mandatory_human',
      message: `Keywords detected: ${keywordCheck.keywords.join(', ')}`
    });
    validationResult.final_decision.human_required = true;
    validationResult.overrides.push('mandatory_keywords_human_required');
  }
  
  // 5. Organization rules check
  const rulesCheck = enforceOrgRules(decision, context.orgContext);
  if (rulesCheck.overridden) {
    validationResult.audit_log.push({
      type: 'org_rules_override',
      message: rulesCheck.message
    });
    if (rulesCheck.human_required !== undefined) {
      validationResult.final_decision.human_required = rulesCheck.human_required;
    }
    validationResult.overrides.push('org_rules_enforcement');
  }
  
  // Log summary
  console.log('[validateAndEnforceDecision] Validation complete');
  console.log('[validateAndEnforceDecision] Original workflow:', decision.workflow_name);
  console.log('[validateAndEnforceDecision] Final workflow:', validationResult.final_decision.workflow_name);
  console.log('[validateAndEnforceDecision] Overrides applied:', validationResult.overrides.length);
  
  if (validationResult.overrides.length > 0) {
    console.log('[validateAndEnforceDecision] Override reasons:', validationResult.overrides.join(', '));
  }
  
  return validationResult;
}

/**
 * Validate decision schema
 */
function validateSchema(decision) {
  if (!decision || typeof decision !== 'object') {
    return { valid: false, error: 'Decision is not an object' };
  }
  
  if (typeof decision.workflow_name !== 'string' || !decision.workflow_name) {
    return { valid: false, error: 'Missing or invalid workflow_name' };
  }
  
  if (typeof decision.confidence !== 'number') {
    return { valid: false, error: 'Missing or invalid confidence' };
  }
  
  if (typeof decision.human_required !== 'boolean') {
    return { valid: false, error: 'Missing or invalid human_required' };
  }
  
  if (typeof decision.reasoning !== 'string') {
    return { valid: false, error: 'Missing or invalid reasoning' };
  }
  
  return { valid: true };
}

/**
 * Validate workflow exists
 */
function validateWorkflow(workflowName, availableWorkflows) {
  if (!availableWorkflows || !Array.isArray(availableWorkflows)) {
    // If no workflows defined, always accept
    return { valid: true, warning: 'No workflows to validate against' };
  }
  
  const found = availableWorkflows.some(wf => 
    wf.name?.toLowerCase() === workflowName?.toLowerCase()
  );
  
  return { valid: found };
}

/**
 * Check for mandatory human intervention keywords
 */
function checkMandatoryHumanKeywords(complaintText) {
  if (!complaintText) {
    return { required: false, keywords: [] };
  }
  
  const lowerText = complaintText.toLowerCase();
  const foundKeywords = MANDATORY_HUMAN_KEYWORDS.filter(keyword => 
    lowerText.includes(keyword.toLowerCase())
  );
  
  return {
    required: foundKeywords.length > 0,
    keywords: foundKeywords
  };
}

/**
 * Enforce organization-specific rules
 * 
 * This reads rules from Confluence context and applies them.
 */
function enforceOrgRules(decision, orgContext) {
  if (!orgContext || !orgContext.rules) {
    return { overridden: false };
  }
  
  // Check if rules explicitly disable autonomy
  const rules = orgContext.rules;
  
  // Example rule checks (these would be parsed from Confluence)
  if (typeof rules === 'string') {
    const lowerRules = rules.toLowerCase();
    
    // If rules say "no autonomous" or "always human", enforce it
    if (lowerRules.includes('no autonomous') || 
        lowerRules.includes('always require human') ||
        lowerRules.includes('human review required')) {
      return {
        overridden: true,
        human_required: true,
        message: 'Organization rules require human review for all decisions'
      };
    }
  }
  
  return { overridden: false };
}

/**
 * Get fallback decision for invalid inputs
 */
function getFallbackDecision(reason) {
  return {
    workflow_name: 'general-inquiry',
    confidence: 0.0,
    human_required: true,
    suggested_team: null,
    reasoning: `Fallback decision: ${reason}`
  };
}

/**
 * Generate audit record for a decision
 * 
 * This creates a complete audit trail for compliance.
 * 
 * @param {Object} validationResult - Result from validateAndEnforceDecision
 * @param {Object} context - Additional context
 * @returns {Object} - Audit record
 */
export function generateAuditRecord(validationResult, context) {
  return {
    timestamp: new Date().toISOString(),
    decision_source: 'rovo',
    original_decision: validationResult.original_decision,
    final_decision: validationResult.final_decision,
    overrides_applied: validationResult.overrides,
    audit_log: validationResult.audit_log,
    context: {
      complaint_preview: context.complaintText?.substring(0, 100),
      org_identity: context.orgContext?.identity?.name || 'unknown'
    }
  };
}
