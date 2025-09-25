import { Client } from 'pg';

export interface Context {
  projectBrief: string;
  decisionLog: string;
  rollingSummary: string;
  recentMessages: string[];
  semanticRecall: string[];
}

export class ContextBuilder {
  constructor(private pgClient: Client) {}

  async build(roomId: string, messageId: string): Promise<Context> {
    const stateResult = await this.pgClient.query(
      `SELECT project_brief, decision_log_md, short_summary_md
       FROM room_state
       WHERE room_id = $1`,
      [roomId]
    );

    const state = stateResult.rows[0] || {
      project_brief: '',
      decision_log_md: '',
      short_summary_md: '',
    };

    const recentResult = await this.pgClient.query(
      `SELECT m.text, u.name
       FROM messages m
       LEFT JOIN users u ON m.user_id = u.id
       WHERE m.room_id = $1 AND m.kind = 'human'
       ORDER BY m.created_at DESC
       LIMIT 16`,
      [roomId]
    );

    const recentMessages = recentResult.rows
      .reverse()
      .map(r => `${r.name}: ${r.text}`);

    const semanticRecall: string[] = [];

    const context: Context = {
      projectBrief: state.project_brief || 'No project brief set.',
      decisionLog: state.decision_log_md || 'No decisions recorded yet.',
      rollingSummary: state.short_summary_md || 'No summary available.',
      recentMessages,
      semanticRecall,
    };

    return this.trimContext(context);
  }

  private trimContext(context: Context, maxTokens: number = 3072): Context {
    const estimateTokens = (text: string) => Math.ceil(text.length / 4);

    let totalTokens = estimateTokens(context.projectBrief) +
                     estimateTokens(context.decisionLog) +
                     estimateTokens(context.rollingSummary);

    const recentTokens = context.recentMessages.reduce((sum, msg) => sum + estimateTokens(msg), 0);
    totalTokens += recentTokens;

    if (totalTokens <= maxTokens) {
      return context;
    }

    if (context.semanticRecall.length > 0) {
      context.semanticRecall = [];
      totalTokens -= context.semanticRecall.reduce((sum, msg) => sum + estimateTokens(msg), 0);
    }

    if (totalTokens <= maxTokens) {
      return context;
    }

    while (context.recentMessages.length > 8 && totalTokens > maxTokens) {
      const removed = context.recentMessages.shift();
      if (removed) {
        totalTokens -= estimateTokens(removed);
      }
    }

    return context;
  }

  async updateSummaries(roomId: string, aiResponse: string): Promise<void> {
    const messagesResult = await this.pgClient.query(
      `SELECT COUNT(*) as count FROM messages WHERE room_id = $1`,
      [roomId]
    );

    const messageCount = parseInt(messagesResult.rows[0].count);

    if (messageCount % 10 === 0) {
      const recentResult = await this.pgClient.query(
        `SELECT m.text, m.kind, u.name
         FROM messages m
         LEFT JOIN users u ON m.user_id = u.id
         WHERE m.room_id = $1
         ORDER BY m.created_at DESC
         LIMIT 20`,
        [roomId]
      );

      const recentText = recentResult.rows
        .reverse()
        .map(r => r.kind === 'ai' ? `AI: ${r.text}` : `${r.name}: ${r.text}`)
        .join('\n');

      const newSummary = `Recent discussion:\n${recentText.substring(0, 500)}...`;

      await this.pgClient.query(
        `INSERT INTO room_state (room_id, short_summary_md, updated_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (room_id) DO UPDATE
         SET short_summary_md = $2, updated_at = $3`,
        [roomId, newSummary, new Date()]
      );
    }

    if (aiResponse.toLowerCase().includes('decision:') ||
        aiResponse.toLowerCase().includes('agreed:') ||
        aiResponse.toLowerCase().includes('final:')) {

      const dateStr = new Date().toISOString().split('T')[0];
      const decisionEntry = `\n- [${dateStr}] ${aiResponse.substring(0, 200)}`;

      await this.pgClient.query(
        `UPDATE room_state
         SET decision_log_md = COALESCE(decision_log_md, '') || $2,
             updated_at = $3
         WHERE room_id = $1`,
        [roomId, decisionEntry, new Date()]
      );
    }
  }
}