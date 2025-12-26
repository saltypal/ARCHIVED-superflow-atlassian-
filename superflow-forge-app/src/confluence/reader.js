/**
 * Confluence Reader Module
 * 
 * This module reads organization knowledge from Confluence.
 * 
 * CRITICAL: Confluence is the source of truth.
 * The agent learns ONLY from Confluence - never assumes anything.
 * 
 * Space: SuperCabs (key: supercabs)
 * 
 * Page Structure:
 * - ORGANIZATION IDENTITY (org-identity) - Company info, employees, agent purpose
 * - RULES & POLICIES (org-rules) - Escalation rules, safety constraints, agent rules
 * - WORKFLOW DEFINITIONS (org-workflows) - Jira workflows, human handoff points
 * - DATA & CONFIGURATION (org-data) - Config tables, with subpages:
 *   - ride-logs - Customer, driver, ride details
 *   - driver-profiles - Driver info and ratings
 *   - booking-logs - Booking records
 * - Knowledge (org-knowledge) - Past incidents, fixes, summaries
 * 
 * Labels used:
 * - org-identity - What the company does, agent's purpose
 * - org-rules - Escalation rules, safety constraints
 * - org-workflows - Workflow definitions mapped to Jira
 * - org-data - Configuration tables (severity, SLA, etc.)
 * - org-knowledge - Past incidents, fixes, summaries
 */

import api, { route } from '@forge/api';

// Configuration: Default space for SuperCabs
const DEFAULT_SPACE_KEY = 'supercabs';

// Configuration: Label prefixes (Confluence labels don't support ":")
const LABELS = {
  IDENTITY: 'org-identity',
  RULES: 'org-rules',
  WORKFLOWS: 'org-workflows',
  DATA: 'org-data',
  KNOWLEDGE: 'org-knowledge'
};

// Database page titles (subpages under DATA & CONFIGURATION)
const DATABASE_PAGES = {
  RIDE_LOGS: 'ride-logs',
  DRIVER_PROFILES: 'driver-profiles',
  BOOKING_LOGS: 'booking-logs'
};

/**
 * Search for Confluence pages with a specific label in a specific space
 * 
 * @param {string} label - The label to search for (e.g., "org-identity")
 * @param {string} spaceKey - Optional space key to limit search (e.g., "SETUP")
 * @returns {Array} - Array of page objects with id, title, spaceKey
 */
async function getPagesByLabel(label, spaceKey = null) {
  console.log(`[getPagesByLabel] ========================================`);
  console.log(`[getPagesByLabel] CHECKPOINT: Starting search for label: ${label}${spaceKey ? ` in space: ${spaceKey}` : ''}`);
  console.log(`[getPagesByLabel] ========================================`);
  
  try {
    // Use CQL (Confluence Query Language) to find pages by label
    let cql = `label = "${label}" AND type = page`;
    if (spaceKey) {
      cql += ` AND space = "${spaceKey}"`;
    }
    
    console.log(`[getPagesByLabel] CHECKPOINT: CQL query: ${cql}`);
    console.log(`[getPagesByLabel] CHECKPOINT: Making Confluence API request...`);
    
    const response = await api.asApp().requestConfluence(
      route`/wiki/rest/api/content/search?cql=${cql}&expand=space,body.storage&limit=50`,
      {
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        }
      }
    );
    
    console.log(`[getPagesByLabel] CHECKPOINT: API response status: ${response.status}`);
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[getPagesByLabel] CHECKPOINT: Confluence API error: ${response.status} ${errorText}`);
      return [];
    }
    
    const data = await response.json();
    const pages = data.results || [];
    
    console.log(`[getPagesByLabel] CHECKPOINT: Found ${pages.length} pages with label: ${label}`);
    
    if (pages.length > 0) {
      pages.forEach((p, idx) => {
        console.log(`[getPagesByLabel] CHECKPOINT: Page ${idx + 1}: "${p.title}" (ID: ${p.id})`);
      });
    }
    
    return pages.map(page => ({
      id: page.id,
      title: page.title,
      spaceKey: page.space?.key || null,
      spaceName: page.space?.name || null
    }));
    
  } catch (error) {
    console.error(`[getPagesByLabel] CHECKPOINT: ERROR searching for label ${label}:`, error.message);
    console.error(`[getPagesByLabel] CHECKPOINT: Error stack:`, error.stack);
    return [];
  }
}

/**
 * Search for a Confluence page by title in a specific space
 * 
 * @param {string} title - The page title to search for
 * @param {string} spaceKey - The space key to search in
 * @returns {Object|null} - Page object with id, title, spaceKey or null
 */
async function getPageByTitle(title, spaceKey = DEFAULT_SPACE_KEY) {
  console.log(`[getPageByTitle] Searching for page: "${title}" in space: ${spaceKey}`);
  
  try {
    const cql = `title = "${title}" AND type = page AND space = "${spaceKey}"`;
    
    const response = await api.asApp().requestConfluence(
      route`/wiki/rest/api/content/search?cql=${cql}&expand=space&limit=1`,
      {
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        }
      }
    );
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[getPageByTitle] Confluence API error: ${response.status} ${errorText}`);
      return null;
    }
    
    const data = await response.json();
    const page = data.results?.[0];
    
    if (!page) {
      console.log(`[getPageByTitle] Page not found: "${title}"`);
      return null;
    }
    
    console.log(`[getPageByTitle] Found page: "${page.title}" (ID: ${page.id})`);
    
    return {
      id: page.id,
      title: page.title,
      spaceKey: page.space?.key || null
    };
    
  } catch (error) {
    console.error(`[getPageByTitle] Error searching for page "${title}":`, error.message);
    return null;
  }
}

/**
 * Get child pages of a parent page
 * 
 * @param {string} parentPageId - The parent page ID
 * @returns {Array} - Array of child page objects
 */
async function getChildPages(parentPageId) {
  console.log(`[getChildPages] Fetching children of page: ${parentPageId}`);
  
  try {
    const response = await api.asApp().requestConfluence(
      route`/wiki/api/v2/pages/${parentPageId}/children?limit=50`,
      {
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        }
      }
    );
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[getChildPages] Confluence API error: ${response.status} ${errorText}`);
      return [];
    }
    
    const data = await response.json();
    const children = data.results || [];
    
    console.log(`[getChildPages] Found ${children.length} child pages`);
    
    return children.map(child => ({
      id: child.id,
      title: child.title,
      status: child.status
    }));
    
  } catch (error) {
    console.error(`[getChildPages] Error fetching children:`, error.message);
    return [];
  }
}

/**
 * Get the body content of a Confluence page
 * Uses Confluence API v2
 * 
 * @param {string} pageId - The Confluence page ID
 * @returns {Object} - Object with title, body (HTML), and bodyText (plain text)
 */
async function getPageContent(pageId) {
  console.log(`[getPageContent] Fetching content for page: ${pageId}`);
  
  try {
    // Use v2 API which is not deprecated
    const response = await api.asApp().requestConfluence(
      route`/wiki/api/v2/pages/${pageId}?body-format=storage`,
      {
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        }
      }
    );
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[getPageContent] Confluence API error: ${response.status} ${errorText}`);
      return null;
    }
    
    const page = await response.json();
    
    // V2 API has different structure
    const bodyHtml = page.body?.storage?.value || '';
    
    // Convert HTML to plain text (simple extraction)
    const bodyText = extractTextFromHtml(bodyHtml);
    
    console.log(`[getPageContent] Successfully fetched page: ${page.title}`);
    
    return {
      id: page.id,
      title: page.title,
      bodyHtml: bodyHtml,
      bodyText: bodyText
    };
    
  } catch (error) {
    console.error(`[getPageContent] Error fetching page ${pageId}:`, error.message);
    return null;
  }
}

/**
 * Simple HTML to text extraction
 * Removes HTML tags and decodes common entities
 * 
 * @param {string} html - HTML content
 * @returns {string} - Plain text
 */
function extractTextFromHtml(html) {
  if (!html) return '';
  
  return html
    // Remove CDATA sections
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    // Remove script and style tags with content
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    // Replace common block elements with newlines
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    // Remove all remaining HTML tags
    .replace(/<[^>]+>/g, '')
    // Decode common HTML entities
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    // Collapse multiple whitespace
    .replace(/\s+/g, ' ')
    // Collapse multiple newlines
    .replace(/\n\s*\n/g, '\n\n')
    .trim();
}

/**
 * Parse tables from Confluence page HTML
 * Returns array of table data (rows and cells)
 * Improved to handle Confluence's table structure better
 * 
 * @param {string} html - HTML content containing tables
 * @returns {Array} - Array of tables, each with headers and rows
 */
function parseTablesFromHtml(html) {
  if (!html) return [];
  
  const tables = [];
  
  // Confluence wraps tables in various ways, handle multiple patterns
  const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/gi;
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  const headerCellRegex = /<th[^>]*>([\s\S]*?)<\/th>/gi;
  const dataCellRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
  
  let tableMatch;
  while ((tableMatch = tableRegex.exec(html)) !== null) {
    const tableHtml = tableMatch[1];
    const rows = [];
    let headers = [];
    
    let rowMatch;
    let rowIndex = 0;
    while ((rowMatch = rowRegex.exec(tableHtml)) !== null) {
      const rowHtml = rowMatch[1];
      const cells = [];
      
      // Try header cells first
      let headerMatch;
      let hasHeaders = false;
      while ((headerMatch = headerCellRegex.exec(rowHtml)) !== null) {
        const cellText = extractTextFromHtml(headerMatch[1]);
        cells.push(cellText);
        hasHeaders = true;
      }
      
      // If no header cells, try data cells
      if (!hasHeaders) {
        let cellMatch;
        while ((cellMatch = dataCellRegex.exec(rowHtml)) !== null) {
          const cellText = extractTextFromHtml(cellMatch[1]);
          cells.push(cellText);
        }
      }
      
      if (cells.length > 0) {
        // First row with cells becomes headers (or if it has <th> tags)
        if (rowIndex === 0 || hasHeaders) {
          headers = cells;
        } else {
          rows.push(cells);
        }
        rowIndex++;
      }
    }
    
    if (headers.length > 0 || rows.length > 0) {
      tables.push({ headers, rows });
    }
  }
  
  return tables;
}

/**
 * Convert table data to key-value objects
 * Assumes first column is key, second column is value
 * 
 * @param {Array} tables - Array of table objects from parseTablesFromHtml
 * @returns {Object} - Merged key-value pairs from all tables
 */
function tablesToKeyValue(tables) {
  const result = {};
  
  for (const table of tables) {
    for (const row of table.rows) {
      if (row.length >= 2) {
        const key = row[0].trim().toLowerCase().replace(/\s+/g, '_');
        const value = row[1].trim();
        if (key && value) {
          result[key] = value;
        }
      }
    }
  }
  
  return result;
}

/**
 * Load all pages for a specific label and combine their content
 * 
 * @param {string} label - The label to load (e.g., "org-identity")
 * @param {string} spaceKey - Optional space key to limit search
 * @returns {Object} - Combined content from all pages with that label
 */
async function loadPagesForLabel(label, spaceKey = null) {
  const pages = await getPagesByLabel(label, spaceKey);
  
  if (pages.length === 0) {
    console.log(`[loadPagesForLabel] No pages found for label: ${label}`);
    return null;
  }
  
  const contents = [];
  const allTables = [];
  
  for (const page of pages) {
    const content = await getPageContent(page.id);
    if (content) {
      contents.push({
        title: content.title,
        text: content.bodyText
      });
      
      const tables = parseTablesFromHtml(content.bodyHtml);
      allTables.push(...tables);
    }
  }
  
  return {
    label: label,
    spaceKey: spaceKey,
    pageCount: pages.length,
    pages: contents,
    tables: allTables,
    tableData: tablesToKeyValue(allTables),
    // Combined text from all pages (for easy searching)
    combinedText: contents.map(c => `# ${c.title}\n\n${c.text}`).join('\n\n---\n\n')
  };
}

/**
 * Load the complete organization context from Confluence
 * 
 * Reads all org-* labeled pages and builds a structured context object.
 * Defaults to SuperCabs space if not specified.
 * 
 * @param {string} spaceKey - Optional Confluence space key (defaults to "supercabs")
 * @returns {Object} - Organization context with identity, rules, workflows, data, knowledge, databases
 */
export async function loadOrganizationContext(spaceKey = DEFAULT_SPACE_KEY) {
  console.log(`[loadOrganizationContext] Loading organization context from Confluence (space: ${spaceKey})...`);
  
  const context = {
    spaceKey: spaceKey,
    identity: null,
    rules: null,
    workflows: null,
    data: null,
    knowledge: null,
    databases: {
      rideLogs: null,
      driverProfiles: null,
      bookingLogs: null
    },
    loadedAt: new Date().toISOString(),
    errors: []
  };
  
  // Load each section
  try {
    context.identity = await loadPagesForLabel(LABELS.IDENTITY, spaceKey);
    if (!context.identity) {
      context.errors.push(`No pages found with label ${LABELS.IDENTITY}`);
    }
  } catch (error) {
    console.error('[loadOrganizationContext] Error loading identity:', error.message);
    context.errors.push(`Failed to load ${LABELS.IDENTITY}: ${error.message}`);
  }
  
  try {
    context.rules = await loadPagesForLabel(LABELS.RULES, spaceKey);
    if (!context.rules) {
      context.errors.push(`No pages found with label ${LABELS.RULES}`);
    }
  } catch (error) {
    console.error('[loadOrganizationContext] Error loading rules:', error.message);
    context.errors.push(`Failed to load ${LABELS.RULES}: ${error.message}`);
  }
  
  try {
    context.workflows = await loadPagesForLabel(LABELS.WORKFLOWS, spaceKey);
    if (!context.workflows) {
      context.errors.push(`No pages found with label ${LABELS.WORKFLOWS}`);
    }
  } catch (error) {
    console.error('[loadOrganizationContext] Error loading workflows:', error.message);
    context.errors.push(`Failed to load ${LABELS.WORKFLOWS}: ${error.message}`);
  }
  
  try {
    context.data = await loadPagesForLabel(LABELS.DATA, spaceKey);
    if (!context.data) {
      context.errors.push(`No pages found with label ${LABELS.DATA}`);
    }
  } catch (error) {
    console.error('[loadOrganizationContext] Error loading data:', error.message);
    context.errors.push(`Failed to load ${LABELS.DATA}: ${error.message}`);
  }
  
  // Load knowledge/history section
  try {
    context.knowledge = await loadPagesForLabel(LABELS.KNOWLEDGE, spaceKey);
    console.log(`[loadOrganizationContext] Knowledge pages loaded: ${context.knowledge?.pageCount || 0}`);
  } catch (error) {
    console.error('[loadOrganizationContext] Error loading knowledge:', error.message);
    context.errors.push(`Failed to load ${LABELS.KNOWLEDGE}: ${error.message}`);
  }
  
  // Load database pages (subpages under DATA & CONFIGURATION)
  try {
    context.databases = await loadDatabasePages(spaceKey);
    console.log(`[loadOrganizationContext] Database pages loaded`);
  } catch (error) {
    console.error('[loadOrganizationContext] Error loading databases:', error.message);
    context.errors.push(`Failed to load database pages: ${error.message}`);
  }
  
  // Determine if we have minimum required context
  context.isValid = context.identity !== null && context.workflows !== null;
  
  console.log(`[loadOrganizationContext] Context loaded. Valid: ${context.isValid}, Errors: ${context.errors.length}`);
  
  return context;
}

/**
 * Check if organization context exists (quick check without loading content)
 * 
 * @param {string} spaceKey - Optional space key to limit search
 * @returns {Object} - Object with exists flags for each label
 */
export async function checkOrganizationContextExists(spaceKey = null) {
  console.log(`[checkOrganizationContextExists] Checking for organization pages${spaceKey ? ` in space: ${spaceKey}` : ''}...`);
  
  const labels = Object.values(LABELS);
  const result = {};
  
  for (const label of labels) {
    const pages = await getPagesByLabel(label, spaceKey);
    result[label] = {
      exists: pages.length > 0,
      count: pages.length
    };
  }
  
  return result;
}

/**
 * Extract workflow definitions from workflow pages
 * Parses tables to find workflow configurations
 * 
 * @param {Object} workflowsData - The workflows object from loadOrganizationContext
 * @returns {Array} - Array of workflow definitions
 */
export function extractWorkflowDefinitions(workflowsData) {
  if (!workflowsData || !workflowsData.tables) {
    return [];
  }
  
  const workflows = [];
  
  // Each table might represent a workflow
  for (const table of workflowsData.tables) {
    const workflow = {};
    
    // Convert table rows to key-value pairs
    for (const row of table.rows) {
      if (row.length >= 2) {
        const key = row[0].trim().toLowerCase().replace(/\s+/g, '_');
        const value = row[1].trim();
        workflow[key] = value;
      }
    }
    
    // Only add if it has required fields
    if (workflow.workflow_name) {
      workflows.push(workflow);
    }
  }
  
  console.log(`[extractWorkflowDefinitions] Extracted ${workflows.length} workflow definitions`);
  return workflows;
}

/**
 * Search for a specific configuration value in data tables
 * 
 * @param {Object} dataContext - The data object from loadOrganizationContext
 * @param {string} key - The key to search for
 * @returns {string|null} - The value if found, null otherwise
 */
export function getConfigValue(dataContext, key) {
  if (!dataContext || !dataContext.tableData) {
    return null;
  }
  
  const normalizedKey = key.toLowerCase().replace(/\s+/g, '_');
  return dataContext.tableData[normalizedKey] || null;
}
// ============================================================================
// DATABASE PAGE FUNCTIONS
// ============================================================================

/**
 * Load all database pages (ride-logs, driver-profiles, booking-logs)
 * These are subpages under DATA & CONFIGURATION
 * 
 * @param {string} spaceKey - The space key
 * @returns {Object} - Object containing all database page data
 */
async function loadDatabasePages(spaceKey = DEFAULT_SPACE_KEY) {
  console.log(`[loadDatabasePages] Loading database pages from space: ${spaceKey}`);
  
  const databases = {
    rideLogs: null,
    driverProfiles: null,
    bookingLogs: null
  };
  
  // Load ride-logs
  try {
    const ridePage = await getPageByTitle(DATABASE_PAGES.RIDE_LOGS, spaceKey);
    if (ridePage) {
      const content = await getPageContent(ridePage.id);
      if (content) {
        const tables = parseTablesFromHtml(content.bodyHtml);
        databases.rideLogs = {
          pageId: ridePage.id,
          title: content.title,
          tables: tables,
          records: parseTableToRecords(tables[0]) // First table as records
        };
        console.log(`[loadDatabasePages] Loaded ${databases.rideLogs.records?.length || 0} ride log records`);
      }
    }
  } catch (error) {
    console.error('[loadDatabasePages] Error loading ride-logs:', error.message);
  }
  
  // Load driver-profiles
  try {
    const driverPage = await getPageByTitle(DATABASE_PAGES.DRIVER_PROFILES, spaceKey);
    if (driverPage) {
      const content = await getPageContent(driverPage.id);
      if (content) {
        const tables = parseTablesFromHtml(content.bodyHtml);
        databases.driverProfiles = {
          pageId: driverPage.id,
          title: content.title,
          tables: tables,
          records: parseTableToRecords(tables[0])
        };
        console.log(`[loadDatabasePages] Loaded ${databases.driverProfiles.records?.length || 0} driver profiles`);
      }
    }
  } catch (error) {
    console.error('[loadDatabasePages] Error loading driver-profiles:', error.message);
  }
  
  // Load booking-logs
  try {
    const bookingPage = await getPageByTitle(DATABASE_PAGES.BOOKING_LOGS, spaceKey);
    if (bookingPage) {
      const content = await getPageContent(bookingPage.id);
      if (content) {
        const tables = parseTablesFromHtml(content.bodyHtml);
        databases.bookingLogs = {
          pageId: bookingPage.id,
          title: content.title,
          tables: tables,
          records: parseTableToRecords(tables[0])
        };
        console.log(`[loadDatabasePages] Loaded ${databases.bookingLogs.records?.length || 0} booking records`);
      }
    }
  } catch (error) {
    console.error('[loadDatabasePages] Error loading booking-logs:', error.message);
  }
  
  return databases;
}

/**
 * Parse a table into an array of record objects
 * Uses the header row as keys for each record
 * 
 * @param {Object} table - Table object from parseTablesFromHtml
 * @returns {Array} - Array of record objects
 */
function parseTableToRecords(table) {
  if (!table || !table.headers || !table.rows) {
    return [];
  }
  
  const records = [];
  
  for (const row of table.rows) {
    const record = {};
    table.headers.forEach((header, index) => {
      const key = header.trim().toLowerCase().replace(/\s+/g, '_');
      record[key] = row[index] || '';
    });
    records.push(record);
  }
  
  return records;
}

/**
 * Search ride logs by various criteria
 * 
 * @param {Object} databases - The databases object from context
 * @param {Object} criteria - Search criteria (customer, driver, date, etc.)
 * @returns {Array} - Matching ride log records
 */
export function searchRideLogs(databases, criteria = {}) {
  if (!databases?.rideLogs?.records) {
    return [];
  }
  
  let results = databases.rideLogs.records;
  
  if (criteria.customer) {
    results = results.filter(r => 
      r.customer?.toLowerCase().includes(criteria.customer.toLowerCase())
    );
  }
  
  if (criteria.driver) {
    results = results.filter(r => 
      r.driver?.toLowerCase().includes(criteria.driver.toLowerCase())
    );
  }
  
  if (criteria.status) {
    results = results.filter(r => 
      r.ride_status?.toLowerCase() === criteria.status.toLowerCase()
    );
  }
  
  return results;
}

/**
 * Get driver profile by name
 * 
 * @param {Object} databases - The databases object from context
 * @param {string} driverName - Driver name to search for
 * @returns {Object|null} - Driver profile or null
 */
export function getDriverProfile(databases, driverName) {
  if (!databases?.driverProfiles?.records) {
    return null;
  }
  
  return databases.driverProfiles.records.find(d => 
    d.name?.toLowerCase().includes(driverName.toLowerCase())
  ) || null;
}

/**
 * Get all driver profiles
 * 
 * @param {Object} databases - The databases object from context
 * @returns {Array} - Array of driver profiles
 */
export function getAllDriverProfiles(databases) {
  return databases?.driverProfiles?.records || [];
}

/**
 * Search booking logs
 * 
 * @param {Object} databases - The databases object from context
 * @param {Object} criteria - Search criteria
 * @returns {Array} - Matching booking records
 */
export function searchBookingLogs(databases, criteria = {}) {
  if (!databases?.bookingLogs?.records) {
    return [];
  }
  
  let results = databases.bookingLogs.records;
  
  if (criteria.name) {
    results = results.filter(r => 
      r.name?.toLowerCase().includes(criteria.name.toLowerCase())
    );
  }
  
  if (criteria.authorizedBy) {
    results = results.filter(r => 
      r.who_authorized_this_booking?.toLowerCase().includes(criteria.authorizedBy.toLowerCase())
    );
  }
  
  return results;
}

// ============================================================================
// KNOWLEDGE BASE FUNCTIONS
// ============================================================================

/**
 * Load past incidents and knowledge from the Knowledge section
 * 
 * @param {string} spaceKey - The space key
 * @returns {Object} - Knowledge base data including past incidents and summaries
 */
export async function loadKnowledgeBase(spaceKey = DEFAULT_SPACE_KEY) {
  console.log(`[loadKnowledgeBase] Loading knowledge base from space: ${spaceKey}`);
  
  const knowledge = await loadPagesForLabel(LABELS.KNOWLEDGE, spaceKey);
  
  if (!knowledge) {
    console.log('[loadKnowledgeBase] No knowledge pages found');
    return { incidents: [], summaries: [] };
  }
  
  // Parse incidents from knowledge pages
  const incidents = [];
  const summaries = [];
  
  for (const page of knowledge.pages) {
    // Check if it's an incident page (starts with INC-)
    if (page.title.startsWith('INC-')) {
      incidents.push({
        id: page.title.split(' ')[0], // e.g., "INC-001"
        title: page.title,
        content: page.text
      });
    } else {
      summaries.push({
        title: page.title,
        content: page.text
      });
    }
  }
  
  console.log(`[loadKnowledgeBase] Loaded ${incidents.length} incidents, ${summaries.length} summaries`);
  
  return {
    incidents,
    summaries,
    combinedText: knowledge.combinedText
  };
}

/**
 * Search knowledge base for relevant past incidents
 * 
 * @param {Object} knowledgeBase - Knowledge base object
 * @param {string} searchTerms - Terms to search for
 * @returns {Array} - Matching incidents
 */
export function searchIncidents(knowledgeBase, searchTerms) {
  if (!knowledgeBase?.incidents) {
    return [];
  }
  
  const terms = searchTerms.toLowerCase().split(/\s+/);
  
  return knowledgeBase.incidents.filter(incident => {
    const content = (incident.title + ' ' + incident.content).toLowerCase();
    return terms.some(term => content.includes(term));
  });
}

/**
 * Export the default space key for use in other modules
 */
export { DEFAULT_SPACE_KEY, LABELS, DATABASE_PAGES };