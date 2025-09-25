import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Grid,
  Card,
  CardContent,
  CardActions,
  Typography,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Box,
  Fab,
  Chip,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import GroupIcon from '@mui/icons-material/Group';
import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

export function RoomsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [projectBrief, setProjectBrief] = useState('');

  const { data: rooms, isLoading } = useQuery({
    queryKey: ['rooms'],
    queryFn: async () => {
      const response = await axios.get(`${API_URL}/api/rooms`);
      return response.data.rooms;
    },
  });

  const createRoom = useMutation({
    mutationFn: async (data: { name: string; projectBrief?: string }) => {
      const response = await axios.post(`${API_URL}/api/rooms`, data);
      return response.data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['rooms'] });
      setCreateOpen(false);
      setRoomName('');
      setProjectBrief('');
      navigate(`/rooms/${data.roomId}`);
    },
  });

  const handleCreateRoom = () => {
    if (roomName.trim()) {
      createRoom.mutate({
        name: roomName,
        projectBrief: projectBrief || undefined,
      });
    }
  };

  if (isLoading) {
    return <Typography>Loading rooms...</Typography>;
  }

  return (
    <Box>
      <Typography variant="h4" gutterBottom>
        Your Rooms
      </Typography>

      <Grid container spacing={3}>
        {rooms?.map((room: any) => (
          <Grid item xs={12} sm={6} md={4} key={room.id}>
            <Card>
              <CardContent>
                <Typography variant="h6" gutterBottom>
                  {room.name}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', mb: 1 }}>
                  <GroupIcon fontSize="small" sx={{ mr: 1 }} />
                  <Typography variant="body2" color="text.secondary">
                    {room.member_role === 'admin' ? 'Admin' : 'Member'}
                  </Typography>
                </Box>
                {room.member_role === 'admin' && (
                  <Chip label="Admin" size="small" color="primary" />
                )}
              </CardContent>
              <CardActions>
                <Button
                  size="small"
                  onClick={() => navigate(`/rooms/${room.id}`)}
                >
                  Enter Room
                </Button>
              </CardActions>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Fab
        color="primary"
        aria-label="add"
        sx={{ position: 'fixed', bottom: 24, right: 24 }}
        onClick={() => setCreateOpen(true)}
      >
        <AddIcon />
      </Fab>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>Create New Room</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            margin="dense"
            label="Room Name"
            fullWidth
            value={roomName}
            onChange={(e) => setRoomName(e.target.value)}
            sx={{ mb: 2 }}
          />
          <TextField
            margin="dense"
            label="Project Brief (optional)"
            fullWidth
            multiline
            rows={4}
            value={projectBrief}
            onChange={(e) => setProjectBrief(e.target.value)}
            helperText="Describe the project goals and context"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button
            onClick={handleCreateRoom}
            variant="contained"
            disabled={!roomName.trim() || createRoom.isPending}
          >
            Create
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}