/**
 * Discord Bot - Dumb Message Pipe
 * 
 * CRITICAL CONSTRAINTS:
 * - Contains NO logic
 * - Contains NO workflows
 * - Contains NO memory
 * - Only extracts and forwards messages
 * 
 * Purpose:
 * Listen to #complaints channel → Extract user data → POST to Forge web trigger
 */

import { Client, GatewayIntentBits } from 'discord.js';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const DISCORD_CHANNEL_ID = process.env.DISCORD_CHANNEL_ID;
const FORGE_WEBHOOK_URL = process.env.FORGE_WEBHOOK_URL;

// Validate configuration
if (!DISCORD_BOT_TOKEN) {
  console.error('ERROR: DISCORD_BOT_TOKEN is not set in .env file');
  process.exit(1);
}

if (!DISCORD_CHANNEL_ID) {
  console.error('ERROR: DISCORD_CHANNEL_ID is not set in .env file');
  process.exit(1);
}

if (!FORGE_WEBHOOK_URL) {
  console.error('ERROR: FORGE_WEBHOOK_URL is not set in .env file');
  process.exit(1);
}

// Create Discord client
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

/**
 * Forward message to Forge web trigger
 * @param {string} userId - Discord user ID
 * @param {string} username - Discord username
 * @param {string} message - Message content
 * @param {string} channelName - Channel name (for metadata)
 */
async function forwardToForge(userId, username, message, channelName) {
  const payload = {
    source: 'discord',
    external_user_id: userId,
    external_username: username,
    message: message,
    metadata: {
      channel: channelName
    },
    timestamp: new Date().toISOString()
  };
  
  console.log('[forwardToForge] Sending to Forge:', JSON.stringify(payload, null, 2));
  
  try {
    const response = await fetch(FORGE_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error('[forwardToForge] Forge returned error:', response.status, errorText);
      return false;
    }
    
    const result = await response.json();
    console.log('[forwardToForge] Forge response:', result);
    return true;
    
  } catch (error) {
    console.error('[forwardToForge] Failed to send to Forge:', error.message);
    return false;
  }
}

// Bot ready event
client.once('ready', () => {
  console.log('='.repeat(60));
  console.log('Discord Bot Connected');
  console.log('='.repeat(60));
  console.log(`Logged in as: ${client.user.tag}`);
  console.log(`Bot ID: ${client.user.id}`);
  console.log(`Listening to channel: ${DISCORD_CHANNEL_ID}`);
  console.log(`Forwarding to: ${FORGE_WEBHOOK_URL}`);
  console.log('='.repeat(60));
});

// Message event listener
client.on('messageCreate', async (message) => {
  // Ignore messages not in the target channel
  if (message.channel.id !== DISCORD_CHANNEL_ID) {
    return;
  }
  
  // Ignore bot messages (prevent loops)
  if (message.author.bot) {
    return;
  }
  
  // Ignore empty messages
  if (!message.content || message.content.trim().length === 0) {
    return;
  }
  
  console.log('\n[messageCreate] New complaint detected');
  console.log(`  User: ${message.author.username} (${message.author.id})`);
  console.log(`  Channel: ${message.channel.name}`);
  console.log(`  Message: ${message.content.substring(0, 100)}${message.content.length > 100 ? '...' : ''}`);
  
  // Extract data
  const userId = message.author.id;
  const username = message.author.username;
  const content = message.content;
  const channelName = message.channel.name;
  
  // Forward to Forge
  const success = await forwardToForge(userId, username, content, channelName);
  
  if (success) {
    // React to message to show it was received
    try {
      await message.react('✅');
    } catch (error) {
      console.error('[messageCreate] Failed to react to message:', error.message);
    }
  } else {
    // React with error emoji
    try {
      await message.react('❌');
    } catch (error) {
      console.error('[messageCreate] Failed to react to message:', error.message);
    }
  }
});

// Error handling
client.on('error', (error) => {
  console.error('[Discord Client Error]:', error);
});

process.on('unhandledRejection', (error) => {
  console.error('[Unhandled Rejection]:', error);
});

// Login to Discord
console.log('Starting Discord bot...');
client.login(DISCORD_BOT_TOKEN);
