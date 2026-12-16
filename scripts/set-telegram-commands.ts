import axios from 'axios';
import dotenv from 'dotenv';
import { BOT_COMMANDS } from '../src/bot/commands.js';

dotenv.config();

async function main() {
  const botToken = process.env.BOT_TOKEN;

  if (!botToken || botToken.includes('placeholder')) {
    console.error('❌ Error: BOT_TOKEN is missing or invalid in .env.');
    process.exit(1);
  }

  console.log(`Registering ${BOT_COMMANDS.length} Telegram bot commands...`);

  const response = await axios.post(
    `https://api.telegram.org/bot${botToken}/setMyCommands`,
    { commands: BOT_COMMANDS }
  );

  console.log('✅ Telegram Commands Response:', response.data);
}

main().catch((err) => {
  console.error('Failed to set Telegram commands:', err.response?.data || err.message);
  process.exit(1);
});
