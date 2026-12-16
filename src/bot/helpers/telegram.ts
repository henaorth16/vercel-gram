import { BotContext } from '../types.js';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Edits a callback message while ignoring Telegram's "message is not modified"
 * error when refreshed content matches the existing message.
 */
export async function safeEditMessageText(
  ctx: BotContext,
  text: string,
  other?: Parameters<BotContext['editMessageText']>[1]
): Promise<boolean> {
  try {
    await ctx.editMessageText(text, other);
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const description =
      typeof err === 'object' && err !== null && 'description' in err
        ? String((err as { description?: unknown }).description ?? '')
        : '';

    if (
      message.toLowerCase().includes('message is not modified') ||
      description.toLowerCase().includes('message is not modified')
    ) {
      return false;
    }

    throw err;
  }
}
