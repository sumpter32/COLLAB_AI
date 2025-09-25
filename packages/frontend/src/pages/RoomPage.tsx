import { useState, useEffect, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useMutation } from '@tanstack/react-query';
import {
  Box,
  Paper,
  TextField,
  IconButton,
  Typography,
  List,
  ListItem,
  ListItemText,
  Divider,
  ToggleButtonGroup,
  ToggleButton,
  Tooltip,
  Chip,
  CircularProgress,
} from '@mui/material';
import SendIcon from '@mui/icons-material/Send';
import BoltIcon from '@mui/icons-material/Bolt';
import PsychologyIcon from '@mui/icons-material/Psychology';
import SearchIcon from '@mui/icons-material/Search';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import ReactMarkdown from 'react-markdown';
import axios from 'axios';
import io, { Socket } from 'socket.io-client';
import { useAuthStore } from '../stores/authStore';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';
const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:3000';

interface Message {
  id: string;
  room_id: string;
  user_id: string | null;
  kind: 'human' | 'ai' | 'system';
  text: string;
  ai_mode?: 'default' | 'reasoning' | 'research';
  model_used?: string;
  user_name?: string;
  created_at: string;
}

export function RoomPage() {
  const { roomId } = useParams<{ roomId: string }>();
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [aiMode, setAiMode] = useState<'default' | 'reasoning' | 'research'>('default');
  const [isTyping, setIsTyping] = useState<Record<string, boolean>>({});
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const { data: roomData, isLoading: roomLoading } = useQuery({
    queryKey: ['room', roomId],
    queryFn: async () => {
      const response = await axios.get(`${API_URL}/api/rooms/${roomId}`);
      return response.data;
    },
  });

  const { data: messagesData, isLoading: messagesLoading } = useQuery({
    queryKey: ['messages', roomId],
    queryFn: async () => {
      const response = await axios.get(`${API_URL}/api/messages/${roomId}`);
      return response.data.messages;
    },
  });

  const sendMessage = useMutation({
    mutationFn: async (data: { text: string; aiMode?: string; requestAI?: boolean }) => {
      const response = await axios.post(`${API_URL}/api/messages`, {
        roomId,
        text: data.text,
        aiMode: data.aiMode,
        requestAI: data.requestAI,
      });
      return response.data;
    },
  });

  useEffect(() => {
    if (!token || !roomId) return;

    const newSocket = io(WS_URL, {
      auth: { token },
    });

    newSocket.on('connect', () => {
      console.log('Connected to WebSocket');
      newSocket.emit('join-room', roomId);
    });

    newSocket.on('message', (message: Message) => {
      setMessages((prev) => [...prev, message]);
    });

    newSocket.on('user-typing', ({ userId, isTyping }: any) => {
      setIsTyping((prev) => ({ ...prev, [userId]: isTyping }));
    });

    newSocket.on('error', (error: any) => {
      console.error('WebSocket error:', error);
    });

    setSocket(newSocket);

    return () => {
      newSocket.emit('leave-room', roomId);
      newSocket.disconnect();
    };
  }, [token, roomId]);

  useEffect(() => {
    if (messagesData) {
      setMessages(messagesData);
    }
  }, [messagesData]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = () => {
    if (!inputText.trim()) return;

    const requestAI = inputText.includes('@ai') || inputText.startsWith('/ask');

    sendMessage.mutate({
      text: inputText,
      aiMode,
      requestAI,
    });

    setInputText('');
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleTyping = (typing: boolean) => {
    if (socket) {
      socket.emit('typing', { roomId, isTyping: typing });
    }
  };

  if (roomLoading || messagesLoading) {
    return (
      <Box display="flex" justifyContent="center" alignItems="center" height="70vh">
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Paper sx={{ p: 2, mb: 2 }}>
        <Typography variant="h5">{roomData?.room?.name}</Typography>
        {roomData?.room?.project_brief && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {roomData.room.project_brief}
          </Typography>
        )}
      </Paper>

      <Paper sx={{ flexGrow: 1, overflow: 'auto', p: 2, mb: 2 }}>
        <List>
          {messages.map((message) => (
            <ListItem key={message.id} sx={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', mb: 1 }}>
                {message.kind === 'ai' ? (
                  <SmartToyIcon sx={{ mr: 1 }} color="primary" />
                ) : (
                  <Typography variant="subtitle2" sx={{ fontWeight: 'bold' }}>
                    {message.user_name || 'User'}
                  </Typography>
                )}
                {message.ai_mode && (
                  <Chip
                    size="small"
                    label={message.ai_mode}
                    sx={{ ml: 1 }}
                    color={
                      message.ai_mode === 'reasoning' ? 'secondary' :
                      message.ai_mode === 'research' ? 'info' : 'default'
                    }
                  />
                )}
                <Typography variant="caption" sx={{ ml: 'auto' }}>
                  {new Date(message.created_at).toLocaleTimeString()}
                </Typography>
              </Box>
              <Box sx={{ pl: message.kind === 'ai' ? 4 : 0 }}>
                {message.kind === 'ai' ? (
                  <ReactMarkdown>{message.text}</ReactMarkdown>
                ) : (
                  <Typography>{message.text}</Typography>
                )}
              </Box>
              <Divider sx={{ mt: 2 }} />
            </ListItem>
          ))}
          <div ref={messagesEndRef} />
        </List>
      </Paper>

      <Paper sx={{ p: 2 }}>
        <Box sx={{ display: 'flex', gap: 2, mb: 2 }}>
          <ToggleButtonGroup
            value={aiMode}
            exclusive
            onChange={(_, newMode) => newMode && setAiMode(newMode)}
            size="small"
          >
            <ToggleButton value="default">
              <Tooltip title="Default Mode">
                <BoltIcon />
              </Tooltip>
            </ToggleButton>
            <ToggleButton value="reasoning">
              <Tooltip title="Reasoning Mode">
                <PsychologyIcon />
              </Tooltip>
            </ToggleButton>
            <ToggleButton value="research">
              <Tooltip title="Research Mode">
                <SearchIcon />
              </Tooltip>
            </ToggleButton>
          </ToggleButtonGroup>

          <Typography variant="body2" sx={{ display: 'flex', alignItems: 'center' }}>
            Type @ai or /ask to trigger AI
          </Typography>
        </Box>

        <Box sx={{ display: 'flex', gap: 1 }}>
          <TextField
            fullWidth
            multiline
            maxRows={4}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyPress={handleKeyPress}
            onFocus={() => handleTyping(true)}
            onBlur={() => handleTyping(false)}
            placeholder="Type your message..."
            variant="outlined"
          />
          <IconButton
            color="primary"
            onClick={handleSend}
            disabled={!inputText.trim()}
          >
            <SendIcon />
          </IconButton>
        </Box>
      </Paper>
    </Box>
  );
}