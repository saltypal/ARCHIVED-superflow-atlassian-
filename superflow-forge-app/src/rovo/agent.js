/**
 * Cognitive Agent Module (Hybrid LLM Support)
 * 
 * This module is the THINKING layer of SuperFlow.
 * 
 * HYBRID ARCHITECTURE:
 * 1. If @forge/llm is available (EAP approved) → Use Rovo/Forge LLM
 * 2. Otherwise → Fall back to external Google Gemini API
 * 
 * CRITICAL SEPARATION:
 * - LLM THINKS: Analyzes complaints, recommends workflows, determines severity
 * - Forge ACTS: Creates issues, writes to Confluence, enforces policies
 * 
 * LLM receives:
 * - Complaint text
 * - Organization context (identity, rules, workflows, data)
 * 
 * LLM returns:
 * - Structured JSON decision (never free-form text)
 * - Reasoning for auditability
 * - Confidence score
 * 
 * LLM does NOT:
 * - Call APIs directly
 * - Modify state
 * - Execute side effects
 */

import { fetch } from '@forge/api';
import { buildDecisionPrompt, buildResolutionSummaryPrompt } from './prompts.js';

// ============================================================================
// HYBRID LLM DETECTION
// ============================================================================

let forgeLLM = null;
let usingForgeLLM = false;

// NOTE: @forge/llm requires EAP approval. Once approved, uncomment below:
// try {
//   forgeLLM = await import('@forge/llm');
//   usingForgeLLM = true;
//   console.log('[LLM] ✅ @forge/llm detected - using Rovo/Forge LLM');
// } catch (e) {
//   console.log('[LLM] ⚠️ @forge/llm not available - using external Gemini API');
//   usingForgeLLM = false;
// }

// Currently using external Google Gemini API (until EAP approved)
console.log('[LLM] Using external Google Gemini API (EAP pending)');

// Model configuration - Google Gemini
const GEMINI_MODEL = 'gemini-2.0-flash-exp';
const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Get Gemini API key from Forge environment variables (secure)
 * Set via: forge variables set --encrypt GEMINI_API_KEY <your-key>
 */
function getGeminiApiKey() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error('GEMINI_API_KEY not found. Run: forge variables set --encrypt GEMINI_API_KEY <your-key>');
  }
  return key;
}

// ============================================================================
// UNIFIED LLM INTERFACE
// ============================================================================

/**
 * Call LLM using the best available provider
 * 
 * If @forge/llm is available → use it (Rovo)
 * Otherwise → use external Google Gemini API
 * 
 * @param {Object} params - LLM call parameters
 * @param {Array} params.messages - Array of {role, content} messages
 * @param {number} params.temperature - Temperature (0.0-1.0)
 * @param {number} params.maxTokens - Max tokens to generate
 * @returns {string} - Response text content
 */
async function callLLM({ messages, temperature = 0.3, maxTokens = 1024 }) {
  if (usingForgeLLM && forgeLLM?.chat) {
    // Use Forge LLM (Rovo)
    console.log('[callLLM] Using @forge/llm (Rovo)');
    return await callForgeLLM({ messages, temperature, maxTokens });
  } else {
    // Use external Google Gemini API
    console.log('[callLLM] Using external Google Gemini API');
    return await callGeminiAPI({ messages, temperature, maxTokens });
  }
}

/**
 * Call Forge LLM (Rovo) - used when EAP is approved
 */
async function callForgeLLM({ messages, temperature, maxTokens }) {
  const response = await forgeLLM.chat({
    model: 'claude-3-5-haiku-20241022',
    messages: messages,
    temperature: temperature,
    max_completion_tokens: maxTokens
  });
  
  const choice = response.choices?.[0];
  if (!choice || !choice.message) {
    throw new Error('No response from Forge LLM');
  }
  
  return extractTextContent(choice.message.content);
}

/**
 * Call external Google Gemini API
 */
async function callGeminiAPI({ messages, temperature, maxTokens }) {
  const apiKey = getGeminiApiKey();
  
  // Convert messages format to Gemini format
  // Gemini expects: { contents: [{ role: 'user'|'model', parts: [{ text: '...' }] }] }
  // System message goes into systemInstruction
  const systemMessage = messages.find(m => m.role === 'system')?.content || '';
  const conversationMessages = messages
    .filter(m => m.role !== 'system')
    .map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    }));
  
  const url = `${GEMINI_API_URL}/${GEMINI_MODEL}:generateContent?key=${apiKey}`;
  
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      systemInstruction: systemMessage ? { parts: [{ text: systemMessage }] } : undefined,
      contents: conversationMessages,
      generationConfig: {
        temperature: temperature,
        maxOutputTokens: maxTokens,
        responseMimeType: 'text/plain'
      }
    })
  });
  
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Gemini API error (${response.status}): ${errorText}`);
  }
  
  const data = await response.json();
  
  // Gemini response format: { candidates: [{ content: { parts: [{ text: '...' }] } }] }
  const candidate = data.candidates?.[0];
  if (!candidate || !candidate.content || !candidate.content.parts) {
    throw new Error('No content in Gemini response');
  }
  
  return candidate.content.parts
    .filter(p => p.text)
    .map(p => p.text)
    .join('\n');
}

/**
 * Check which LLM provider is currently active
 * @returns {string} - 'forge' or 'gemini'
 */
export function getLLMProvider() {
  return usingForgeLLM ? 'forge' : 'gemini';
}

/**
 * Decision Contract Schema
 * 
 * This is the MANDATORY structure that Rovo must return.
 * Forge will validate against this schema.
 */
export const DECISION_SCHEMA = {
  workflow_name: 'string',      // Name of the recommended workflow
  confidence: 'number',         // 0.0 to 1.0
  human_required: 'boolean',    // Whether human intervention is needed
  suggested_team: 'string|null', // Team/role to handle (if known)
  reasoning: 'string'           // Explanation of the decision
};

/**
 * Ask LLM to analyze a complaint and recommend a decision
 * 
 * This is the core cognitive function.
 * It provides the LLM with all organization context and asks for a structured decision.
 * 
 * @param {Object} params - Input parameters
 * @param {string} params.complaintText - The raw complaint text
 * @param {Object} params.orgContext - Organization context from Confluence
 * @param {string} params.orgContext.identity - Who the organization is
 * @param {string} params.orgContext.rules - Operational rules and constraints
 * @param {Array} params.orgContext.workflows - Available workflow definitions
 * @param {string} params.orgContext.data - Additional organizational data
 * @returns {Object} - Decision object matching DECISION_SCHEMA
 */
export async function askRovoForDecision(params) {
  const { complaintText, orgContext } = params;
  
  console.log('[askRovoForDecision] ========================================');
  console.log('[askRovoForDecision] Invoking LLM for complaint analysis');
  console.log('[askRovoForDecision] Provider:', getLLMProvider());
  console.log('[askRovoForDecision] Complaint preview:', complaintText?.substring(0, 100));
  console.log('[askRovoForDecision] ========================================');
  
  try {
    // Build the structured prompt
    const messages = buildDecisionPrompt({
      complaintText,
      orgContext
    });
    
    console.log('[askRovoForDecision] Prompt built, calling LLM...');
    
    // Call LLM (auto-selects Forge or Anthropic)
    const responseText = await callLLM({
      messages: messages,
      temperature: 0.3, // Low temperature for consistent, deterministic decisions
      maxTokens: 1024
    });
    
    console.log('[askRovoForDecision] LLM responded');
    console.log('[askRovoForDecision] Raw response:', responseText?.substring(0, 200));
    
    // Parse and validate the decision
    const decision = parseRovoDecision(responseText);
    
    console.log('[askRovoForDecision] Decision parsed successfully');
    console.log('[askRovoForDecision] Workflow:', decision.workflow_name);
    console.log('[askRovoForDecision] Confidence:', decision.confidence);
    console.log('[askRovoForDecision] Human required:', decision.human_required);
    
    return {
      success: true,
      decision: decision,
      raw_response: responseText,
      provider: getLLMProvider()
    };
    
  } catch (error) {
    console.error('[askRovoForDecision] Error:', error.message);
    console.error('[askRovoForDecision] Stack:', error.stack);
    
    // Return a safe fallback decision
    return {
      success: false,
      error: error.message,
      decision: getFallbackDecision(error.message),
      provider: getLLMProvider()
    };
  }
}

/**
 * Ask LLM to generate a resolution summary narrative
 * 
 * Called after an issue is resolved to create a professional summary.
 * LLM generates the narrative, Forge publishes to Confluence.
 * 
 * @param {Object} params - Input parameters
 * @param {Object} params.session - The complete session object
 * @param {Object} params.orgContext - Organization context
 * @returns {Object} - Summary text and metadata
 */
export async function askRovoForResolutionSummary(params) {
  const { session, orgContext } = params;
  
  console.log('[askRovoForResolutionSummary] ========================================');
  console.log('[askRovoForResolutionSummary] Invoking LLM for summary generation');
  console.log('[askRovoForResolutionSummary] Provider:', getLLMProvider());
  console.log('[askRovoForResolutionSummary] ========================================');
  
  try {
    // Build the summary prompt
    const messages = buildResolutionSummaryPrompt({
      session,
      orgContext
    });
    
    // Call LLM (auto-selects Forge or Anthropic)
    const summaryText = await callLLM({
      messages: messages,
      temperature: 0.5, // Slightly higher for more natural writing
      maxTokens: 2048
    });
    
    console.log('[askRovoForResolutionSummary] Summary generated');
    console.log('[askRovoForResolutionSummary] Length:', summaryText?.length);
    
    return {
      success: true,
      summary: summaryText,
      provider: getLLMProvider()
    };
    
  } catch (error) {
    console.error('[askRovoForResolutionSummary] Error:', error.message);
    
    return {
      success: false,
      error: error.message,
      summary: null,
      provider: getLLMProvider()
    };
  }
}

/**
 * Extract text content from Rovo response
 * 
 * The response content can be a string or an array of content parts.
 * 
 * @param {string|Array} content - Response content
 * @returns {string} - Extracted text
 */
function extractTextContent(content) {
  if (typeof content === 'string') {
    return content;
  }
  
  if (Array.isArray(content)) {
    // Find text content parts and concatenate
    return content
      .filter(part => part.type === 'text')
      .map(part => part.text)
      .join('\n');
  }
  
  return String(content);
}

/**
 * Parse Rovo's response into a validated decision object
 * 
 * Rovo is instructed to return JSON only, but we need to handle edge cases.
 * 
 * @param {string} responseText - Raw response text
 * @returns {Object} - Validated decision object
 */
function parseRovoDecision(responseText) {
  // Try to find JSON in the response
  let jsonStr = responseText.trim();
  
  // If wrapped in code blocks, extract the JSON
  const jsonMatch = jsonStr.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (jsonMatch) {
    jsonStr = jsonMatch[1];
  }
  
  // Try to find JSON object
  const objectMatch = jsonStr.match(/\{[\s\S]*\}/);
  if (objectMatch) {
    jsonStr = objectMatch[0];
  }
  
  // Parse the JSON
  let decision;
  try {
    decision = JSON.parse(jsonStr);
  } catch (e) {
    throw new Error(`Failed to parse Rovo response as JSON: ${e.message}`);
  }
  
  // Validate required fields
  if (typeof decision.workflow_name !== 'string') {
    throw new Error('Missing or invalid workflow_name in Rovo decision');
  }
  
  if (typeof decision.confidence !== 'number' || decision.confidence < 0 || decision.confidence > 1) {
    // Try to normalize
    if (typeof decision.confidence === 'number') {
      decision.confidence = Math.max(0, Math.min(1, decision.confidence));
    } else {
      decision.confidence = 0.5;
    }
  }
  
  if (typeof decision.human_required !== 'boolean') {
    decision.human_required = true; // Safe default
  }
  
  if (typeof decision.reasoning !== 'string') {
    decision.reasoning = 'No reasoning provided';
  }
  
  // suggested_team can be null or string
  if (decision.suggested_team !== null && typeof decision.suggested_team !== 'string') {
    decision.suggested_team = null;
  }
  
  return decision;
}

/**
 * Get a safe fallback decision when Rovo fails
 * 
 * This ensures the system continues to function even if Rovo is unavailable.
 * Human intervention is ALWAYS required in fallback mode.
 * 
 * @param {string} errorMessage - The error that triggered fallback
 * @returns {Object} - Safe fallback decision
 */
function getFallbackDecision(errorMessage) {
  return {
    workflow_name: 'general-inquiry',
    confidence: 0.0,
    human_required: true,
    suggested_team: null,
    reasoning: `Rovo analysis failed: ${errorMessage}. Falling back to human review.`
  };
}
