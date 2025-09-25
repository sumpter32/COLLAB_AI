-- Create database
CREATE DATABASE IF NOT EXISTS collab;
\c collab;

-- Enable extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "vector";

-- Users table
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT CHECK (role IN ('member', 'admin')) DEFAULT 'member',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Rooms table
CREATE TABLE rooms (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL,
    owner_id UUID REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Room members table
CREATE TABLE room_members (
    room_id UUID REFERENCES rooms(id) ON DELETE CASCADE,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    role TEXT CHECK (role IN ('member', 'admin')) DEFAULT 'member',
    joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(room_id, user_id)
);

-- Messages table
CREATE TABLE messages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    room_id UUID REFERENCES rooms(id) ON DELETE CASCADE,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT CHECK (kind IN ('human', 'ai', 'system')) NOT NULL,
    text TEXT NOT NULL,
    ai_mode TEXT CHECK (ai_mode IN ('default', 'reasoning', 'research')),
    model_used TEXT,
    meta_json JSONB DEFAULT '{}',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    embedding vector(1536)
);

-- AI models table
CREATE TABLE ai_models (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    kind TEXT CHECK (kind IN ('default', 'reasoning', 'research')) NOT NULL,
    base_url TEXT NOT NULL,
    enabled BOOLEAN DEFAULT true,
    extra_json JSONB DEFAULT '{}'
);

-- Room model policies table
CREATE TABLE room_model_policies (
    room_id UUID REFERENCES rooms(id) ON DELETE CASCADE,
    default_model_id TEXT REFERENCES ai_models(id) ON DELETE SET NULL,
    reasoning_model_id TEXT REFERENCES ai_models(id) ON DELETE SET NULL,
    research_model_id TEXT REFERENCES ai_models(id) ON DELETE SET NULL,
    allowed_model_ids TEXT[] DEFAULT '{}',
    PRIMARY KEY(room_id)
);

-- Room state table
CREATE TABLE room_state (
    room_id UUID REFERENCES rooms(id) ON DELETE CASCADE PRIMARY KEY,
    project_brief TEXT,
    decision_log_md TEXT,
    short_summary_md TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for performance
CREATE INDEX idx_messages_room_id ON messages(room_id);
CREATE INDEX idx_messages_created_at ON messages(created_at DESC);
CREATE INDEX idx_messages_room_created ON messages(room_id, created_at DESC);
CREATE INDEX idx_room_members_user_id ON room_members(user_id);
CREATE INDEX idx_ai_models_kind_enabled ON ai_models(kind, enabled);

-- Insert default AI models
INSERT INTO ai_models (id, display_name, kind, base_url, enabled) VALUES
('chatgpt-nano', 'ChatGPT Nano', 'default', 'http://openwebui:8080/v1', true),
('llama-3.2-8b', 'Llama 3.2 8B', 'default', 'http://openwebui:8080/v1', true),
('o3-mini-reasoning', 'O3 Mini Reasoning', 'reasoning', 'http://openwebui:8080/v1', true),
('deepseek-r1', 'DeepSeek R1', 'reasoning', 'http://openwebui:8080/v1', true),
('claude-3-opus', 'Claude 3 Opus', 'research', 'http://openwebui:8080/v1', true),
('gpt-4-turbo', 'GPT-4 Turbo', 'research', 'http://openwebui:8080/v1', true);