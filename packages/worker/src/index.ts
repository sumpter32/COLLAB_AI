import Redis from 'ioredis';
import { Client } from 'pg';
import OpenAI from 'openai';
import dotenv from 'dotenv';
import { v4 as uuidv4 } from 'uuid';
import { ContextBuilder } from './context-builder.js';
import { getPromptWrapper } from './prompts.js';

dotenv.config();

const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');
const pubClient = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');

const pgClient = new Client({
  connectionString: process.env.DATABASE_URL || 'postgresql://collab:password@localhost:5432/collab',
});

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY || 'local',
  baseURL: process.env.OPENAI_BASE_URL || 'http://localhost:3008/v1',
});

interface AIJob {
  roomId: string;
  messageId: string;
  aiMode: 'default' | 'reasoning' | 'research';
  userId: string;
}

async function processAIJob(job: AIJob) {
  try {
    console.log(`Processing AI job for room ${job.roomId}, mode: ${job.aiMode}`);

    const modelResult = await pgClient.query(
      `SELECT default_model_id, reasoning_model_id, research_model_id
       FROM room_model_policies
       WHERE room_id = $1`,
      [job.roomId]
    );

    let modelId: string;
    if (modelResult.rows.length > 0) {
      const policy = modelResult.rows[0];
      modelId = job.aiMode === 'reasoning' ? policy.reasoning_model_id :
                job.aiMode === 'research' ? policy.research_model_id :
                policy.default_model_id;
    }

    if (!modelId) {
      const defaultModelResult = await pgClient.query(
        `SELECT id FROM ai_models WHERE kind = $1 AND enabled = true LIMIT 1`,
        [job.aiMode]
      );

      if (defaultModelResult.rows.length === 0) {
        throw new Error(`No ${job.aiMode} model available`);
      }

      modelId = defaultModelResult.rows[0].id;
    }

    const contextBuilder = new ContextBuilder(pgClient);
    const context = await contextBuilder.build(job.roomId, job.messageId);

    const promptWrapper = getPromptWrapper(job.aiMode);
    const systemPrompt = promptWrapper(context);

    const recentMessagesResult = await pgClient.query(
      `SELECT text FROM messages
       WHERE room_id = $1 AND kind = 'human'
       ORDER BY created_at DESC
       LIMIT 1`,
      [job.roomId]
    );

    const userMessage = recentMessagesResult.rows[0]?.text || '';

    const completion = await openai.chat.completions.create({
      model: modelId,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userMessage }
      ],
      temperature: job.aiMode === 'reasoning' ? 0.3 : 0.7,
      max_tokens: job.aiMode === 'research' ? 4096 : 2048,
    });

    const aiResponse = completion.choices[0]?.message?.content || 'I apologize, but I was unable to generate a response.';

    const aiMessageId = uuidv4();
    await pgClient.query(
      `INSERT INTO messages (id, room_id, user_id, kind, text, ai_mode, model_used, created_at)
       VALUES ($1, $2, NULL, $3, $4, $5, $6, $7)`,
      [aiMessageId, job.roomId, 'ai', aiResponse, job.aiMode, modelId, new Date()]
    );

    const message = {
      id: aiMessageId,
      room_id: job.roomId,
      user_id: null,
      kind: 'ai',
      text: aiResponse,
      ai_mode: job.aiMode,
      model_used: modelId,
      created_at: new Date().toISOString(),
    };

    await pubClient.publish(`room:${job.roomId}:message`, JSON.stringify(message));

    await contextBuilder.updateSummaries(job.roomId, aiResponse);

    console.log(`AI response generated for room ${job.roomId}`);
  } catch (error) {
    console.error(`Error processing AI job:`, error);
    throw error;
  }
}

async function worker() {
  await pgClient.connect();
  console.log('Worker connected to database');

  while (true) {
    try {
      const result = await redis.brpop('ai-queue', 0);

      if (result) {
        const [, jobData] = result;
        const job: AIJob = JSON.parse(jobData);

        await processAIJob(job);
      }
    } catch (error) {
      console.error('Worker error:', error);
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }
}

process.on('SIGTERM', async () => {
  console.log('Worker shutting down...');
  await redis.quit();
  await pubClient.quit();
  await pgClient.end();
  process.exit(0);
});

worker().catch(console.error);