# Deployment Guide for VPS

## Prerequisites

- VPS with Ubuntu 20.04+ or Debian 11+
- At least 2GB RAM (4GB recommended)
- 20GB disk space
- Root or sudo access
- Domain name (optional but recommended)

## Step 1: Initial VPS Setup

Connect to your VPS:
```bash
ssh root@your-vps-ip
```

Create a non-root user (if needed):
```bash
adduser deploy
usermod -aG sudo deploy
su - deploy
```

## Step 2: Clone Repository

```bash
# Install git
sudo apt update && sudo apt install -y git

# Clone your repository
git clone https://github.com/sumpter32/COLLAB_AI.git
cd COLLAB_AI
```

## Step 3: Run Automated Deployment

```bash
# Make deployment script executable
chmod +x deploy.sh

# Run deployment
./deploy.sh production
```

## Step 4: Manual Installation (Alternative)

If you prefer manual setup:

### Install Docker:
```bash
# Install Docker
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh
sudo usermod -aG docker $USER

# Install Docker Compose
sudo curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
sudo chmod +x /usr/local/bin/docker-compose

# Logout and login again for group changes
exit
# SSH back in
```

### Configure Environment:
```bash
# Copy and edit environment file
cp .env.example .env
nano .env
```

Update these critical values:
```env
# Security
JWT_SECRET=generate-a-random-64-char-string-here
POSTGRES_PASSWORD=use-a-strong-password-here

# Domain (use your VPS IP if no domain)
DOMAIN=your-domain.com
VITE_API_URL=http://your-domain.com:3000
VITE_WS_URL=ws://your-domain.com:3000

# If using external OpenAI API
# OPENAI_API_BASE_URL=https://api.openai.com/v1
# OPENAI_API_KEY=sk-your-api-key
```

### Build and Start:
```bash
# Build containers
docker-compose build

# Start services
docker-compose up -d

# Check status
docker-compose ps

# View logs
docker-compose logs -f
```

## Step 5: Setup Firewall

```bash
# Install ufw if not present
sudo apt install -y ufw

# Allow SSH
sudo ufw allow 22/tcp

# Allow HTTP and HTTPS
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp

# Allow application ports (if not using reverse proxy)
sudo ufw allow 3000/tcp  # API
sudo ufw allow 5173/tcp  # Frontend
sudo ufw allow 3008/tcp  # Open WebUI

# Enable firewall
sudo ufw enable
```

## Step 6: Setup Domain and SSL (Optional)

### Option A: Using Cloudflare (Recommended)
1. Point your domain to VPS IP in Cloudflare DNS
2. Enable "Proxied" status for HTTPS
3. Set SSL/TLS to "Full" in Cloudflare

### Option B: Using Let's Encrypt with Traefik
Update `.env`:
```env
DOMAIN=your-domain.com
ACME_EMAIL=your-email@example.com
```

Update `docker-compose.yml` to enable Traefik SSL:
```yaml
traefik:
  command:
    - --certificatesresolvers.cf.acme.email=${ACME_EMAIL}
    - --certificatesresolvers.cf.acme.storage=/letsencrypt/acme.json
    - --certificatesresolvers.cf.acme.httpchallenge=true
```

## Step 7: Setup Nginx Reverse Proxy (Optional)

If you prefer Nginx instead of Traefik:

```bash
# Install Nginx
sudo apt install -y nginx

# Create site configuration
sudo nano /etc/nginx/sites-available/collab-ai
```

Add configuration:
```nginx
server {
    listen 80;
    server_name your-domain.com;

    location / {
        proxy_pass http://localhost:5173;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }

    location /api {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }

    location /socket.io {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

Enable site:
```bash
sudo ln -s /etc/nginx/sites-available/collab-ai /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl restart nginx
```

## Step 8: Setup Monitoring (Optional)

```bash
# Install monitoring tools
docker run -d \
  --name portainer \
  -p 9000:9000 \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v portainer_data:/data \
  portainer/portainer-ce

# Access at http://your-vps:9000
```

## Step 9: Setup Backups

Create backup script:
```bash
nano backup.sh
```

```bash
#!/bin/bash
BACKUP_DIR="/home/deploy/backups"
DATE=$(date +%Y%m%d_%H%M%S)

mkdir -p $BACKUP_DIR

# Backup database
docker-compose exec -T postgres pg_dump -U collab collab > $BACKUP_DIR/db_$DATE.sql

# Backup environment
cp .env $BACKUP_DIR/env_$DATE

# Keep only last 7 days of backups
find $BACKUP_DIR -name "*.sql" -mtime +7 -delete
find $BACKUP_DIR -name "env_*" -mtime +7 -delete
```

Setup cron job:
```bash
chmod +x backup.sh
crontab -e
# Add: 0 2 * * * /home/deploy/collab-ai/backup.sh
```

## Step 10: Post-Deployment

### Initial Admin Setup:
1. Access frontend at `http://your-vps-ip:5173`
2. Register first user
3. Access database to make admin:
```bash
docker-compose exec postgres psql -U collab -d collab
UPDATE users SET role = 'admin' WHERE email = 'your-email@example.com';
\q
```

### Configure Open WebUI:
1. Access at `http://your-vps-ip:3008`
2. Set up models
3. Sync models in Collab AI:
```bash
curl -X POST http://localhost:3000/api/models/sync-openwebui \
  -H "Authorization: Bearer YOUR_JWT_TOKEN"
```

## Maintenance Commands

```bash
# View logs
docker-compose logs -f [service-name]

# Restart services
docker-compose restart

# Update deployment
git pull
docker-compose down
docker-compose up -d --build

# Database access
docker-compose exec postgres psql -U collab -d collab

# Redis CLI
docker-compose exec redis redis-cli

# Clean up Docker
docker system prune -a

# Check resource usage
docker stats
```

## Troubleshooting

### Services not starting:
```bash
# Check logs
docker-compose logs api
docker-compose logs worker
docker-compose logs postgres

# Check port conflicts
sudo netstat -tulpn | grep -E '3000|5173|5432|6379'
```

### Database connection issues:
```bash
# Test connection
docker-compose exec postgres pg_isready -U collab

# Reset database
docker-compose down -v
docker-compose up -d
```

### Memory issues:
```bash
# Add swap if needed
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## Security Checklist

- [ ] Change all default passwords in `.env`
- [ ] Generate strong JWT_SECRET
- [ ] Configure firewall rules
- [ ] Setup SSL/TLS
- [ ] Disable root SSH login
- [ ] Setup SSH key authentication
- [ ] Regular security updates
- [ ] Setup backup strategy
- [ ] Monitor logs regularly
- [ ] Configure rate limiting

## Support

For issues, check:
1. Docker logs: `docker-compose logs -f`
2. System logs: `journalctl -xe`
3. Network connectivity: `curl http://localhost:3000/health`