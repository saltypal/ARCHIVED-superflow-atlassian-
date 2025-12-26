/**
 * Jira Issue Manager Module
 * 
 * Handles Jira issue creation and management.
 * 
 * CRITICAL: The agent does NOT assume workflows.
 * Jira project and issue type come from Confluence org-workflows pages.
 * Jira workflow steps are enforced by Jira, not the agent.
 */

import api, { route } from '@forge/api';

/**
 * Create a Jira issue
 * 
 * @param {Object} params - Issue creation parameters
 * @param {string} params.projectKey - Jira project key (e.g., "SUP")
 * @param {string} params.issueType - Issue type name (e.g., "Task", "Bug")
 * @param {string} params.summary - Issue summary/title
 * @param {string} params.description - Issue description
 * @param {string} params.priority - Priority name (optional)
 * @param {Array} params.labels - Labels to add (optional)
 * @returns {Object} - Created issue with key and id
 */
export async function createJiraIssue({
  projectKey,
  issueType,
  summary,
  description,
  priority = null,
  labels = []
}) {
  console.log(`[createJiraIssue] Creating issue in project: ${projectKey}`);
  console.log(`[createJiraIssue] Issue type: ${issueType}`);
  console.log(`[createJiraIssue] Summary: ${summary}`);
  
  try {
    // First, get the project to find the correct issue type ID
    const projectResponse = await api.asApp().requestJira(
      route`/rest/api/3/project/${projectKey}`,
      {
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        }
      }
    );
    
    if (!projectResponse.ok) {
      const errorText = await projectResponse.text();
      console.error(`[createJiraIssue] Failed to get project: ${projectResponse.status} ${errorText}`);
      throw new Error(`Project ${projectKey} not found or not accessible`);
    }
    
    const project = await projectResponse.json();
    console.log(`[createJiraIssue] Found project: ${project.name} (${project.key})`);
    
    // Get issue types for this project
    const issueTypesResponse = await api.asApp().requestJira(
      route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`,
      {
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        }
      }
    );
    
    if (!issueTypesResponse.ok) {
      const errorText = await issueTypesResponse.text();
      console.error(`[createJiraIssue] Failed to get issue types: ${issueTypesResponse.status} ${errorText}`);
      throw new Error(`Could not get issue types for project ${projectKey}`);
    }
    
    const issueTypesData = await issueTypesResponse.json();
    const issueTypes = issueTypesData.issueTypes || issueTypesData.values || [];
    
    // Find the matching issue type
    const matchedIssueType = issueTypes.find(
      it => it.name.toLowerCase() === issueType.toLowerCase()
    );
    
    if (!matchedIssueType) {
      console.error(`[createJiraIssue] Issue type "${issueType}" not found. Available types:`, 
        issueTypes.map(it => it.name));
      throw new Error(`Issue type "${issueType}" not found in project ${projectKey}`);
    }
    
    console.log(`[createJiraIssue] Using issue type: ${matchedIssueType.name} (ID: ${matchedIssueType.id})`);
    
    // Build the issue payload
    const issuePayload = {
      fields: {
        project: {
          key: projectKey
        },
        issuetype: {
          id: matchedIssueType.id
        },
        summary: summary,
        description: {
          type: 'doc',
          version: 1,
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: description
                }
              ]
            }
          ]
        }
      }
    };
    
    // Add labels if provided
    if (labels && labels.length > 0) {
      issuePayload.fields.labels = labels;
    }
    
    // Add priority if provided (need to look up priority ID)
    if (priority) {
      const priorityId = await getPriorityId(priority);
      if (priorityId) {
        issuePayload.fields.priority = { id: priorityId };
      }
    }
    
    console.log(`[createJiraIssue] Creating issue with payload:`, JSON.stringify(issuePayload, null, 2));
    
    // Create the issue
    const createResponse = await api.asApp().requestJira(
      route`/rest/api/3/issue`,
      {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(issuePayload)
      }
    );
    
    if (!createResponse.ok) {
      const errorText = await createResponse.text();
      console.error(`[createJiraIssue] Failed to create issue: ${createResponse.status} ${errorText}`);
      throw new Error(`Failed to create Jira issue: ${errorText}`);
    }
    
    const createdIssue = await createResponse.json();
    console.log(`[createJiraIssue] ✓ Issue created successfully: ${createdIssue.key}`);
    
    return {
      key: createdIssue.key,
      id: createdIssue.id,
      self: createdIssue.self
    };
    
  } catch (error) {
    console.error(`[createJiraIssue] Error:`, error.message);
    throw error;
  }
}

/**
 * Get priority ID by name
 * 
 * @param {string} priorityName - Priority name (e.g., "High", "Medium", "Low")
 * @returns {string|null} - Priority ID or null if not found
 */
async function getPriorityId(priorityName) {
  try {
    const response = await api.asApp().requestJira(
      route`/rest/api/3/priority`,
      {
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        }
      }
    );
    
    if (!response.ok) {
      console.error(`[getPriorityId] Failed to get priorities`);
      return null;
    }
    
    const priorities = await response.json();
    const matched = priorities.find(
      p => p.name.toLowerCase() === priorityName.toLowerCase()
    );
    
    return matched ? matched.id : null;
    
  } catch (error) {
    console.error(`[getPriorityId] Error:`, error.message);
    return null;
  }
}

/**
 * Add a comment to a Jira issue
 * 
 * @param {string} issueKey - Issue key (e.g., "SUP-123")
 * @param {string} commentBody - Comment text
 * @returns {boolean} - Success status
 */
export async function addJiraComment(issueKey, commentBody) {
  console.log(`[addJiraComment] Adding comment to issue: ${issueKey}`);
  
  try {
    const response = await api.asApp().requestJira(
      route`/rest/api/3/issue/${issueKey}/comment`,
      {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          body: {
            type: 'doc',
            version: 1,
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: commentBody
                  }
                ]
              }
            ]
          }
        })
      }
    );
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[addJiraComment] Failed: ${response.status} ${errorText}`);
      return false;
    }
    
    console.log(`[addJiraComment] ✓ Comment added successfully`);
    return true;
    
  } catch (error) {
    console.error(`[addJiraComment] Error:`, error.message);
    return false;
  }
}

/**
 * Get issue details
 * 
 * @param {string} issueKey - Issue key (e.g., "SUP-123")
 * @returns {Object|null} - Issue details or null
 */
export async function getJiraIssue(issueKey) {
  console.log(`[getJiraIssue] Fetching issue: ${issueKey}`);
  
  try {
    const response = await api.asApp().requestJira(
      route`/rest/api/3/issue/${issueKey}`,
      {
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        }
      }
    );
    
    if (!response.ok) {
      console.error(`[getJiraIssue] Failed to get issue: ${response.status}`);
      return null;
    }
    
    const issue = await response.json();
    return {
      key: issue.key,
      id: issue.id,
      summary: issue.fields?.summary,
      status: issue.fields?.status?.name,
      priority: issue.fields?.priority?.name,
      assignee: issue.fields?.assignee?.displayName,
      created: issue.fields?.created,
      updated: issue.fields?.updated
    };
    
  } catch (error) {
    console.error(`[getJiraIssue] Error:`, error.message);
    return null;
  }
}
